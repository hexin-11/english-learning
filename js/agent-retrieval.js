(function () {
  "use strict";

  const { compactText, estimateTokens, relevance, selectHistory, tokenBudget } = window.XiaoHeContext;
  const endpoint = String(window.APP_CONFIG?.agentApiBase || "").replace(/\/$/, "");
  const local = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(endpoint);
  const owner = () => window.AccountWorkspace?.currentOwner?.() || "guest";
  const correction = /改为|改成|更正|换成|改用|改到|改回|纠正|取消原|\b(?:actually|instead|correction|is now|changed to)\b/i;
  const important = /记住|目标|偏好|必须|以后|每天|不要|决定|计划|约定|截止|\b(?:remember|prefer|always|never|must|deadline|goal)\b/i;
  // Queries, chat history and memory embeddings never leave this tab's cache for storage.
  // Only the account's authorized document index may persist across visits.
  const vectors = new Map();
  const budgets = new WeakMap();
  const sensitive = /\b(?:sk-|ark-|AIza|Bearer\s+|gh[pousr]_|xox[baprs]-)[A-Za-z0-9._-]{12,}|(?:密码|password|api[_ -]?key)\s*[:=：]/i;
  let activeOwner = owner();
  let enabled = local || Boolean(window.XiaoHeKnowledge?.mode());
  let generation = 0;
  let retryAt = 0;
  let model = "";
  const controllers = new Set();

  function reset({ restoreMode = false } = {}) {
    generation++;
    controllers.forEach((controller) => controller.abort());
    vectors.clear();
    retryAt = 0;
    model = "";
    if (restoreMode || activeOwner !== owner()) enabled = local || Boolean(window.XiaoHeKnowledge?.mode());
    activeOwner = owner();
  }

  function isEnabled() {
    if (activeOwner !== owner()) reset();
    if (window.XiaoHeKnowledge?.sessionLost?.()) return false;
    return enabled;
  }

  function setEnabled(value) {
    reset();
    enabled = Boolean(value);
    if (!enabled) window.XiaoHeKnowledge?.disable();
  }

  function normalize(row) {
    if (!Array.isArray(row) || !row.length || !row.every(Number.isFinite)) throw new Error("INVALID_VECTOR");
    const length = Math.sqrt(row.reduce((sum, x) => sum + x * x, 0));
    if (!length || !Number.isFinite(length)) throw new Error("INVALID_VECTOR");
    return Float32Array.from(row, (x) => x / length);
  }

  function cosine(left, right) {
    if (!left || !right || left.length !== right.length) return 0;
    let score = 0;
    for (let i = 0; i < left.length; i++) score += left[i] * right[i];
    return score;
  }

  function snippet(value, query) {
    const text = String(value || "").trim().replace(/\s+/g, " ");
    return text.length <= 512 && estimateTokens(text) <= 200 ? text :
      compactText(text, query, 200, (s) => Math.max(estimateTokens(s), Math.ceil(s.length / 2.5)));
  }

  // Interleave sources, including unseen documents with zero lexical overlap.
  // A repeated query on later tool rounds reuses its vectors, without another batch.
  async function batchEmbed(query, groups, { signal, continued = false, scope = {}, indexOnly = false, background } = {}) {
    if (!isEnabled() || !endpoint || retryAt > Date.now() || signal?.aborted) return;
    const key = snippet(query, query);
    if ((!key && !indexOnly) || sensitive.test(query) || (continued && vectors.has(key))) return;
    const budget = budgets.get(scope) || { tokens: 6400, calls: local ? 14 : 5 };
    budgets.set(scope, budget);
    const batchSize = local ? 16 : 64;
    const count = Math.min(background ? 1 : local ? 12 : 3, budget.calls);
    if (!count) return;
    const pending = new Set();
    if (key && !vectors.has(key)) pending.add(key);
    const queues = groups.map((group) => group.filter((item) => item.text && !sensitive.test(item.text) && !vectors.has(item.text))
      .sort((a, b) => b.priority - a.priority));
    for (let i = 0; pending.size < count * batchSize && queues.some((q) => i < q.length); i++) {
      for (const queue of queues) if (queue[i] && pending.size < count * batchSize) pending.add(queue[i].text);
    }
    if (!pending.size) return;
    const current = generation;
    const controller = new AbortController();
    controllers.add(controller);
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    const timer = window.setTimeout(abort, indexOnly ? 45000 : local ? 16000 : 4500);
    try {
      const input = [...pending];
      let cursor = 0;
      for (let i = 0; i < count && budget.calls && cursor < input.length; i++) {
        if (controller.signal.aborted || activeOwner !== owner() || current !== generation) return;
        const texts = [];
        let cost = 2;
        while (texts.length < batchSize && cursor < input.length) {
          const next = estimateTokens(JSON.stringify(input[cursor])) + 1;
          if (cost + next > Math.min(budget.tokens, 4096)) break;
          texts.push(input[cursor++]);
          cost += next;
        }
        if (!texts.length) break;
        if (background && !local && !background.reserve()) return;
        budget.tokens -= cost;
        budget.calls--;
        const response = await fetch(`${endpoint}/api/embeddings`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ texts }), signal: controller.signal
        });
        if (!response.ok) {
          if (background && response.status === 429) background.limited = true;
          throw new Error("EMBEDDING_UNAVAILABLE");
        }
        const result = await response.json();
        if (controller.signal.aborted || activeOwner !== owner() || current !== generation) return;
        if (!result.model || !Array.isArray(result.data) || result.data.length !== texts.length) throw new Error("INVALID_BATCH");
        const batch = result.data.map(normalize);
        if (!batch.every((v) => v.length === batch[0].length)) throw new Error("DIMENSION_MISMATCH");
        if (indexOnly && result.model !== window.XiaoHeKnowledge.model) throw new Error("INVALID_INDEX_MODEL");
        if (model !== result.model) vectors.clear();
        model = result.model;
        texts.forEach((text, index) => vectors.set(text, batch[index]));
        while (vectors.size > 2048) vectors.delete(vectors.keys().next().value);
      }
    } catch {
      if (!background && generation === current && !signal?.aborted) retryAt = Date.now() + 60000;
    } finally {
      window.clearTimeout(timer);
      controllers.delete(controller);
      signal?.removeEventListener("abort", abort);
    }
  }

  // Only join previously indexed vectors to records visible to the current
  // account right now. Never persist the transient groups (history and memory).
  async function embed(query, documents, options = {}, transient = []) {
    const report = { scores: new Map(), available: false, saved: 0, total: 0 };
    if (!isEnabled() || options.signal?.aborted || sensitive.test(query)) return report;
    const index = window.XiaoHeKnowledge?.open();
    const automatic = window.XiaoHeKnowledge?.automatic?.();
    // In automatic cloud mode only the background job writes documents.
    // A question never triggers a second indexing job or uploads old chats.
    const readOnly = automatic && !options.indexOnly;
    if (!index || !documents.some(group => group.length)) {
      if (readOnly && !index) return report;
      if (!options.indexOnly) await batchEmbed(query, readOnly ? [] : [...transient, ...documents], options);
      else report.available = Boolean(index);
      return report;
    }
    const current = generation;
    const signal = options.signal;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    controllers.add(controller);
    signal?.addEventListener("abort", cancel, { once: true });
    const valid = () => !controller.signal.aborted && current === generation && activeOwner === owner();
    const candidates = [...new Set(documents.flat().map(doc => doc.text)
      .filter(text => text && !sensitive.test(text)))];
    const texts = candidates.slice(0, 4096);
    report.capped = candidates.length > texts.length;
    report.total = texts.length;
    const params = { signal: controller.signal };
    // A slow or unavailable vector database must not block the tutor.
    const timer = window.setTimeout(cancel, options.indexOnly ? 60000 : local ? 18000 : 8000);
    let known = new Set();
    try {
      try {
        known = await index.known(texts, params);
        if (index.automatic === false) {
          window.XiaoHeKnowledge?.remotePaused?.();
          return report;
        }
        report.available = true;
        report.saved = known.size;
      } catch {
        if (options.indexOnly || readOnly) return report;
      }
      if (!valid()) return report;
      const missing = new Set(texts.filter(text => !known.has(text)));
      const groups = documents.map(group => group.filter(doc => missing.has(doc.text)));
      await batchEmbed(query, readOnly ? [] : [...transient, ...groups], { ...options, ...params });
      if (!valid() || !report.available) return report;
      const target = vectors.get(snippet(query, query));
      if (model === window.XiaoHeKnowledge.model) {
        if (known.size && target) report.scores = await index.match(target, [...known], params);
        if (!readOnly && valid() && missing.size) {
          const entries = [...missing].filter(text => vectors.has(text))
            .slice(0, options.indexOnly ? 192 : 64).map(text => ({ text, vector: vectors.get(text) }));
          if (entries.length) {
            const saved = await index.upsert(entries, params);
            // A second device may have inserted the same hashes while we were embedding.
            report.saved = saved === entries.length ? report.saved + saved : (await index.known(texts, params)).size;
            report.advanced = report.saved > known.size;
          }
        }
      }
    } catch {
      report.available = false;
    } finally {
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      controllers.delete(controller);
    }
    return report;
  }

  function ranker(query, scores) {
    const target = vectors.get(snippet(query, query));
    // Unrelated short bilingual prompts can still score over 0.5 with BGE-M3.
    const threshold = model.includes("bge-m3") ? 0.60 : 0.35;
    return (entry) => {
      const vector = vectors.get(entry.text);
      const score = Math.max(cosine(vector, target), scores?.get(entry.text) || 0);
      const semantic = score >= threshold ? score : 0;
      return { ...entry, vector, semantic, score: entry.priority + semantic * 20 };
    };
  }

  function courses(query) {
    const docs = [];
    for (const lesson of window.XiaoHeTools.lessons()) {
      const add = (kind, value, item) => {
        if (sensitive.test(value)) return;
        const text = snippet(value, "");
        if (text) docs.push({ lesson, kind, item, text, priority: relevance(text, query), position: position++ });
      };
      let position = 0;
      add("title", lesson.title);
      for (const kind of ["words", "sentences"]) {
        for (const { english, ipa, chinese } of lesson[kind] || []) {
          add(kind, [english, chinese].filter(Boolean).join(" "), { english, ipa, chinese });
        }
      }
      for (const { title, description, structures, examples } of lesson.studyNotes || []) {
        add("notes", [title, description].filter(Boolean).join(" "), { title, description });
        for (const structure of structures || []) {
          add("notes", [title, structure].filter(Boolean).join(" "), { title, description: structure });
        }
        for (const { english, ipa, chinese } of examples || []) {
          add("sentences", [english, chinese].filter(Boolean).join(" "), { english, ipa, chinese });
        }
      }
    }
    return docs.sort((a, b) => a.position - b.position);
  }

  function relatedLessons(query, exact = [], scores) {
    if (!isEnabled() || !vectors.size) return exact;
    const results = new Map(exact.map((item) => [item.id, item]));
    const matches = courses(query).map(ranker(query, scores)).filter((doc) => doc.semantic)
      .sort((a, b) => b.score - a.score);
    for (const { lesson, kind, item, semantic } of matches.slice(0, 12)) {
      const id = String(lesson.id);
      const record = results.get(id) || { ...window.XiaoHeTools.lessonSummary(lesson), words: [], sentences: [] };
      record.similarity = Math.max(record.similarity || 0, +semantic.toFixed(3));
      if (item) {
        const items = record[kind] ||= [];
        if (!items.some(value => kind === "notes" ? value.title === item.title && value.description === item.description :
          value.english === item.english)) items.push(item);
      }
      results.set(id, record);
    }
    return [...results.values()];
  }

  function memoryDocs(query) {
    const weights = { preferences: 5, goals: 4, facts: 3, recentTasks: 0 };
    return Object.entries(window.XiaoHeMemory?.read?.() || {}).flatMap(([kind, items]) => items.map((item) => {
      const text = snippet(item.text, query);
      const ageDays = Math.max(0, Date.now() - item.updatedAt) / 86400000;
      const priority = weights[kind] + 2 / (1 + ageDays / 14) + Math.min(12, relevance(text, query) * 2);
      return { kind, text, priority };
    }).filter((item) => item.text && !sensitive.test(item.text)));
  }

  function selectMemory(query, limit, obsolete) {
    const memory = {};
    const generalRecall = /记得|记忆|之前|以前|前面|哪[些个]|上次|remember|earlier|last time/i.test(query);
    const ranked = memoryDocs(query).map(ranker(query)).sort((a, b) => b.score - a.score);
    for (const { kind, text, score } of ranked) {
      if (obsolete(text)) continue;
      if (!generalRecall && ((kind === "recentTasks" && score <= 2)
        || (kind === "facts" && score <= 5 && !important.test(text)))) continue;
      const cost = estimateTokens(text) + 8;
      if (cost > limit) continue;
      (memory[kind] ||= []).push(text);
      limit -= cost;
    }
    return memory;
  }

  // Resolve explicit revisions before ranking. Remove only the older assertion
  // from the prompt, never from storage. Users may ask about the original later.
  function resolveRevisions(history, query) {
    const original = /原来|原定|原本|最初|最早|(?:更改|修改|调整|改动|改)前|改之前|original(?:ly)?|before (?:the |i |we )?change/i.test(query);
    const revisions = new Map();
    const clauses = (text) => text.replace(/([。！？!?；;]|\.(?=\s+[A-Z]))/gu, "$1\n").split(/[\n，,]/u).map((s) => s.trim()).filter(Boolean);
    const key = (value) => value.trim().replace(/^(?:(?:请记住|记住|我的|更正|纠正|现在|请把|把|将|(?:please\s+)?remember\b|my\b|the\b|correction\b)[:：\s]*)+/i, "").toLowerCase();
    const revision = /^(.{2,40}?)(?:从(.{1,25}?))?(?:改为|改成|改回到?|改到|换成|改用|\s+(?:is now|changed to|was changed to)\s+)(.+?)[.。!！]*$/i;
    const notAssertion = /[“”「」『』"？?]|(?:吗|么)[。！!]*$/;
    // Walk forwards so the last change wins even within one user message.
    for (let i = 0; i < history.length; i++) {
      const { content, role } = history[i];
      if (role !== "user" || !correction.test(content) || window.XiaoHeTools.isNonAction?.(content)) continue;
      for (const [position, statement] of clauses(content).entries()) {
        const match = statement.match(revision);
        if (!match || notAssertion.test(statement) || sensitive.test(statement)) continue;
        const topic = key(match[1]);
        if (topic.length < 2) continue;
        const first = revisions.get(topic)?.first || { index: i, position,
          text: match[2] ? topic + "是" + match[2] : "" };
        revisions.set(topic, { index: i, position, value: match[3], text: statement, first });
      }
    }
    if (!revisions.size) return { history, obsolete: () => false, focus: [] };
    function superseded(statement, index, position) {
      if (notAssertion.test(statement)) return null;
      const normalized = key(statement);
      const change = correction.test(statement) && statement.match(revision);
      const changedTopic = change && key(change[1]);
      for (const [topic, latest] of revisions) {
        if (index > latest.index || (index === latest.index && position >= latest.position)) continue;
        // A saved fact can still be current. In conversation, an earlier
        // occurrence of the same value is evidence of the original agreement.
        if (index === -1 && statement.includes(latest.value)) continue;
        if (changedTopic === topic || (normalized.startsWith(topic)
          && /^(?:是|为|定在|在|[:：]|\s+(?:is|was)\b)/i.test(normalized.slice(topic.length)))) return topic;
      }
      return null;
    }
    const earliest = new Map();
    let skipAnswer = false;
    const resolved = history.map((message, index) => ({ ...message, order: index + 1 })).flatMap((message, index) => {
      if (message.role !== "user") return skipAnswer ? [] : [message];
      skipAnswer = false;
      const parts = clauses(message.content);
      const keep = parts.filter((part, position) => {
        const topic = superseded(part, index, position);
        if (!topic || window.XiaoHeTools.isNonAction?.(message.content)) return true;
        const { first } = revisions.get(topic);
        if (original && !earliest.has(topic) && (index < first.index || (index === first.index && position < first.position))) {
          earliest.set(topic, { index, text: part });
        }
        return false;
      });
      if (keep.length === parts.length) return [message];
      skipAnswer = true;
      const content = keep.filter((part) => !/^(?:请记住|记住|更正)$/.test(part)).join("，");
      return content ? [{ ...message, content }] : [];
    });
    // An exact subject outranks other subjects sharing words such as "时间".
    const topics = [...revisions.keys()];
    let remaining = query.toLowerCase();
    const named = topics.sort((a, b) => b.length - a.length).filter((topic) => {
      if (!remaining.includes(topic)) return false;
      remaining = remaining.replaceAll(topic, " ");
      return true;
    });
    const relevant = named.length ? named : topics.filter((topic) => relevance(topic, query));
    const focus = relevant.flatMap((topic) => {
      const latest = revisions.get(topic);
      // An explicit "from X to Y" supplies X. Otherwise a change alone
      // cannot tell us what the learner agreed to before the first change.
      const item = original ? (earliest.get(topic) || latest.first) : latest;
      return item.text ? [{ role: "user", order: item.index + 1, text: item.text, status: original ? "original" : "latest" }] : [];
    });
    return { history: resolved, obsolete: (text) => clauses(text).some((part) => superseded(part, -1)), focus };
  }

  function episodes(history, selected, query) {
    const retained = new Set(selected.map(({ role, content }) => role + content));
    const seen = new Set();
    const docs = [];
    for (let i = history.length - 1; i >= 0; i--) {
      const { role, content } = history[i];
      if (!["user", "assistant"].includes(role) || !content || retained.has(role + content)) continue;
      const text = snippet(content, query);
      if (!text || sensitive.test(content) || seen.has(role + text)) continue;
      seen.add(role + text);
      const priority = Math.min(12, relevance(text, query) * 2)
        + (role === "user" ? (correction.test(text) ? 11 : important.test(text) ? 8 : 1) : 0);
      docs.push({ role, text, priority, index: (history[i].order || i + 1) - 1 });
    }
    // On a cold index, cover both ends of the timeline even with no shared words.
    const spread = [];
    for (let first = 0, last = docs.length - 1; first <= last; first++, last--) {
      spread.push(docs[last]);
      if (last !== first) spread.push(docs[first]);
    }
    return spread;
  }

  // Extract complete statements. Preserve their speaker and chronology, and avoid
  // spending multiple slots on paraphrases of the same decision.
  function summarize(docs, query, memory, limit) {
    const known = new Set(Object.values(memory).flat());
    const ranked = docs.map(ranker(query)).filter(({ text, score }) => score > 1 && !known.has(text))
      .sort((a, b) => b.score - a.score || b.index - a.index);
    const selected = [];
    for (const doc of ranked) {
      const cost = estimateTokens(doc.text) + 20;
      if (cost > limit || selected.some((item) => item.role === doc.role && !correction.test(doc.text)
        && !correction.test(item.text) && cosine(item.vector, doc.vector) > 0.92)) continue;
      selected.push(doc);
      limit -= cost;
    }
    return selected.sort((a, b) => a.index - b.index).map(({ role, text, index }) => ({ role, text, order: index + 1 }));
  }

  function ielts(query, blocked, all = false) {
    if (blocked.tools || blocked.lessons || blocked.memory ||
      /(?:不要|不用|别|无需|禁止|不准|不必|不需要|先不|do not|don't|without|avoid).{0,14}(?:雅思|ielts|知识库|题库|knowledge base)/i.test(query)) return [];
    if (!all && !/雅思|ielts|听力|阅读题|口语练习|错题库|知识库|\b(?:[lags]|[ag]w)\d{2}\b/i.test(query)) return [];
    const onlyWrong = !blocked.review && /错题|做错|答错|mistakes?|incorrect/i.test(query);
    const code = query.match(/\b(?:[lags]|[ag]w)\d{2}\b/i)?.[0].toLowerCase();
    const skills = ["听力", "阅读", "写作", "口语"].filter(label => query.includes(label));
    const docs = window.IELTSKnowledge?.documents() || [];
    return docs.filter(doc => (!code || doc.setId === code) && (!blocked.review || !doc.wrong)
      && (code || !skills.length || skills.some(label => doc.source.includes(label)))
      && (!onlyWrong || doc.wrong) && !sensitive.test(doc.text)).map(doc => {
        const text = snippet(doc.text, "");
        return { ...doc, text, priority: relevance(text, query) + (onlyWrong || code ? 5 : 0) };
      });
  }

  function top(query, entries, scores, limit) {
    const ranked = entries.map(ranker(query, scores)).filter(entry => entry.score > 0 && !sensitive.test(entry.text))
      .sort((a, b) => b.score - a.score);
    const hits = [];
    for (const item of ranked) {
      const source = item.source || "第" + item.lesson.number + "课 · " + item.lesson.title;
      const hit = { source, text: item.text };
      const cost = estimateTokens(hit);
      if (cost > limit || hits.some(hit => hit.text === item.text)) continue;
      hits.push(hit);
      limit -= cost;
      if (hits.length === 8) break;
    }
    return hits;
  }

  async function build(options) {
    return embed("", [ielts("", {}, true), courses("")], { ...options, indexOnly: true });
  }

  async function find(query, options = {}) {
    const startOwner = owner();
    const blocked = window.XiaoHeTools.exclusions(query);
    const data = ielts(query, blocked, true);
    const lessons = blocked.lessons || blocked.tools || /(?:雅思|ielts).*?(?:错题|听力|阅读|写作|口语)|\b(?:[lags]|[ag]w)\d{2}\b/i.test(query) ? [] : courses(query);
    const { scores, available } = await embed(query, [data, lessons], options);
    if (owner() !== startOwner) throw new Error("TASK_OWNER_CHANGED");
    const hits = top(query, [...data, ...lessons], scores, 1400);
    return { hits, available, semantic: isEnabled() && vectors.has(snippet(query, query)) };
  }

  async function references(query, options = {}) {
    const startOwner = owner();
    const items = ielts(query, window.XiaoHeTools.exclusions(query));
    if (!items.length) return [];
    const { scores } = await embed(query, [items], options);
    if (owner() !== startOwner) throw new Error("TASK_OWNER_CHANGED");
    return top(query, items, scores, 520);
  }

  async function prepare(query, history, options = {}) {
    const startOwner = owner();
    const { available } = tokenBudget(query, options);
    const blocked = window.XiaoHeTools.exclusions(query);
    const resolved = resolveRevisions(blocked.memory ? [] : history.filter((m) => !sensitive.test(m.content)), query);
    const selected = selectHistory(resolved.history, query, Math.floor(available * 0.48), (item) => estimateTokens(item) + 5);
    const docs = episodes(resolved.history, selected, query);
    const materials = ielts(query, blocked);
    let scores;
    if (isEnabled() && !blocked.tools) {
      ({ scores } = await embed(query, [materials, blocked.lessons ? [] : courses(query)], options,
        [blocked.memory ? [] : memoryDocs(query), docs]));
    }
    if (startOwner !== owner()) throw new Error("TASK_OWNER_CHANGED");
    const context = window.XiaoHeTools.context(query);
    if (!blocked.memory && window.XiaoHeMemory?.read) context.memory = selectMemory(query, Math.min(900, Math.floor(available * 0.16)), resolved.obsolete);
    if (!blocked.lessons) context.relevantLessons = relatedLessons(query, context.relevantLessons, scores);
    const hits = top(query, materials, scores, Math.min(660, Math.floor(available * 0.16)));
    if (hits.length) context.ieltsKnowledge = hits;
    const limit = Math.min(1100, Math.floor(available * 0.18));
    const focus = window.XiaoHeContext.selectWithinBudget(resolved.focus, limit, (item) => relevance(item.text, query), estimateTokens);
    const summary = summarize(docs, query, context.memory || {}, limit - estimateTokens(focus));
    summary.push(...focus);
    if (summary.length) context.historySummary = summary.sort((a, b) => a.order - b.order);
    return { history: selected, context };
  }

  async function search(query, options) {
    if (!isEnabled()) return [];
    const startOwner = owner();
    const { scores } = await embed(query, [courses(query)], options);
    return startOwner === owner() ? relatedLessons(query, [], scores) : [];
  }

  window.XiaoHeRetrieval = Object.freeze({
    prepare, search, references, find, build, reset, isEnabled, setEnabled, local, fallback: () => enabled && retryAt > Date.now()
  });
})();
