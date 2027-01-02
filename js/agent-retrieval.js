(function () {
  "use strict";

  const { compactText, estimateTokens, relevance, selectHistory, tokenBudget } = window.XiaoHeContext;
  const ranking = window.XiaoHeRanking;
  const endpoint = String(window.APP_CONFIG?.agentApiBase || "").replace(/\/$/, "");
  const local = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(endpoint);
  const owner = () => window.AccountWorkspace?.currentOwner?.() || "guest";
  const correction = /改为|改成|更正|换成|改用|改到|改回|纠正|取消原|\b(?:actually|instead|correction|is now|changed to)\b/i;
  const important = /记住|目标|偏好|必须|以后|每天|不要|决定|计划|约定|截止|\b(?:remember|prefer|always|never|must|deadline|goal)\b/i;
  // The document index accepts authorized course and IELTS passages only.
  // Personal memory has its own opt-in store. Never embed chat history.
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

  // Only join previously indexed vectors to records visible to the current account.
  async function embed(query, documents, options = {}) {
    const report = { scores: new Map(), available: false, saved: 0, total: 0 };
    if (!isEnabled() || options.signal?.aborted || sensitive.test(query)) return report;
    const index = window.XiaoHeKnowledge?.open();
    const automatic = window.XiaoHeKnowledge?.automatic?.();
    // In automatic cloud mode only the background job writes documents.
    // A question never triggers a second indexing job or uploads old chats.
    const readOnly = automatic && !options.indexOnly;
    if (!index || !documents.some(group => group.length)) {
      if (readOnly && !index) return report;
      if (!options.indexOnly) await batchEmbed(query, readOnly ? [] : documents, options);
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
      await batchEmbed(query, readOnly ? [] : groups, { ...options, ...params });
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
      return { ...entry, semantic };
    };
  }

  function courses(query, allowed) {
    const docs = [];
    for (const lesson of window.XiaoHeTools.lessons()) {
      if ((allowed && !allowed(lesson)) || sensitive.test(lesson.title)) continue;
      const add = (kind, value, item) => {
        if (sensitive.test(value) || sensitive.test(item?.ipa)) return;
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

  function ranked(query, entries, scores, scoped = false) {
    const candidates = entries.map(ranker(query, scores));
    return ranking.rank(query, candidates, { threshold: model.includes("bge-m3") ? 0.60 : 0.35, scoped });
  }

  function relatedLessons(matches) {
    const results = new Map();
    for (const { lesson, kind, item, semantic, score } of matches.slice(0, 12)) {
      const id = String(lesson.id);
      const record = results.get(id) || { ...window.XiaoHeTools.lessonSummary(lesson), words: [], sentences: [] };
      record.relevanceScore = Math.max(record.relevanceScore || 0, +score.toFixed(3));
      if (semantic) record.similarity = Math.max(record.similarity || 0, +semantic.toFixed(3));
      if (item) {
        const items = record[kind] ||= [];
        if (!items.some(value => kind === "notes" ? value.title === item.title && value.description === item.description :
          value.english === item.english)) items.push(item);
      }
      results.set(id, record);
    }
    return [...results.values()];
  }

  function memoryDocs(query, recall = []) {
    const weights = { preferences: 5, goals: 4, facts: 3, recentTasks: 0 };
    const matches = new Map();
    for (const hit of recall) {
      if (!hit || !Number.isFinite(hit.score) || hit.score <= 0) continue;
      matches.set(hit.kind + "\0" + hit.text, Math.min(1, hit.score));
    }
    // Rejoin to the current, unexpired records after asynchronous retrieval.
    // A stale match can never reintroduce a deleted or edited memory.
    const active = window.XiaoHeMemory?.active?.() || window.XiaoHeMemory?.read?.() || {};
    return Object.entries(active).flatMap(([kind, items]) => items.map((item) => {
      const text = snippet(item.text, query);
      const ageDays = Math.max(0, Date.now() - (Number(item.updatedAt) || 0)) / 86400000;
      const similarity = matches.get(kind + "\0" + item.text) || 0;
      const priority = (weights[kind] || 0) + 2 / (1 + ageDays / 14) + Math.min(12, relevance(text, query) * 2)
        + (item.pinned ? 9 : 0) + 16 * similarity;
      return { kind, text, priority };
    }).filter((item) => item.text && !sensitive.test(item.text)));
  }

  function localOrder(query, entries, rerank) {
    const hits = rerank ? ranking.rank(query, entries) : [];
    const scores = new Map(hits.map(item => [item.text, item.score]));
    return entries.map(item => ({ ...item, score: item.priority + 4 * (scores.get(item.text) || 0) }))
      .sort((a, b) => b.score - a.score || (b.index || 0) - (a.index || 0));
  }

  function selectMemory(query, limit, obsolete, recall, rerank) {
    const memory = {};
    const generalRecall = /记得|记忆|之前|以前|前面|哪[些个]|上次|remember|earlier|last time/i.test(query);
    const ranked = localOrder(query, memoryDocs(query, recall), rerank && !recall.length);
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

  // Extract complete statements. Preserve the speaker and chronology, and
  // avoid spending multiple slots on repetitions of the same decision.
  function summarize(docs, query, memory, limit, rerank) {
    const known = new Set(Object.values(memory).flat());
    const ranked = localOrder(query, docs, rerank).filter(({ text, score }) => score > 1 && !known.has(text));
    const selected = [];
    for (const doc of ranked) {
      const cost = estimateTokens(doc.text) + 20;
      if (cost > limit || selected.some((item) => item.role === doc.role && !correction.test(doc.text)
        && !correction.test(item.text) && item.text.toLowerCase() === doc.text.toLowerCase())) continue;
      selected.push(doc);
      limit -= cost;
    }
    return selected.sort((a, b) => a.index - b.index).map(({ role, text, index }) => ({ role, text, order: index + 1 }));
  }

  function plan(query) {
    const scope = ranking.scope(query);
    const visible = window.XiaoHeTools.commandText(query);
    const blocked = window.XiaoHeTools.exclusions(query);
    const knowledge = !blocked.tools && !scope.noKnowledge && (!blocked.lessons || scope.alternative) && !sensitive.test(query);
    const exams = knowledge && !scope.noExams && !blocked.memory && !blocked.lessons && (!scope.restricted || scope.exam);
    const lessons = knowledge
      && (!scope.exam || scope.restricted) && (!scope.excluded.size || scope.alternative);
    const wrong = !blocked.review && /错题|做错|答错|mistakes?|incorrect/i.test(visible);
    return { ...scope, blocked, exams, lessons, wrong, requested: Boolean(scope.request && (exams || lessons)) };
  }

  function ielts(query, scope, all = false) {
    if (!scope.exams || (!all && !scope.exam && !/知识库|knowledge base/i.test(query))) return [];
    const { codes, skills, wrong, blocked } = scope;
    // Use the redacted knowledge view exclusively, even for a precise paper ID.
    return (window.IELTSKnowledge?.documents() || []).filter(doc =>
      (!codes.size || codes.has(doc.setId)) && (!blocked.review || !doc.wrong)
      && (!skills.length || skills.some(label => doc.source.includes(label)))
      && (!wrong || doc.wrong) && !sensitive.test(doc.text) && !sensitive.test(doc.source)).map(doc => {
        const text = snippet(doc.text, "");
        return { source: doc.source, text, priority: relevance(text, query) + (wrong || codes.size ? 5 : 0) };
      });
  }

  const lessonSource = lesson => "第" + lesson.number + "课 · " + lesson.title;

  function top(ranked, limit) {
    const hits = [];
    for (const item of ranked) {
      const source = item.source || lessonSource(item.lesson);
      const hit = { source, text: item.text };
      const cost = estimateTokens(hit);
      if (cost > limit || hits.some(hit => hit.text === item.text && hit.source === source)) continue;
      hits.push(hit);
      limit -= cost;
      if (hits.length === 8) break;
    }
    return hits;
  }

  async function build(options) {
    return embed("", [ielts("", plan(""), true), courses("")], { ...options, indexOnly: true });
  }

  // Re-read permitted records after asynchronous lookups. A deleted course,
  // a retracted note or a paper opened in the meantime must not reappear.
  async function lookup(query, options, mode, memoryBudget = 0) {
    const startOwner = owner();
    const scope = plan(query);
    const materials = () => mode === "search" ? [] : ielts(query, scope, mode === "find");
    const allowed = lesson => scope.allowsLesson(lesson) && (!options.lessonFilter || options.lessonFilter(lesson));
    const lessons = () => mode === "references" || !scope.lessons ? [] : courses(query, allowed);
    const enabled = isEnabled();
    const current = generation;
    const valid = () => current === generation && !options.signal?.aborted && startOwner === owner();
    const memory = memoryBudget > 8 && !scope.blocked.memory && !scope.blocked.tools && !sensitive.test(query);
    let available = false, scores, recall = [];
    if (enabled && valid() && !scope.blocked.tools) {
      const docs = [materials(), lessons()];
      if (docs.some(group => group.length) || (memory && window.XiaoHeMemorySearch?.enabled?.())) {
        ({ scores, available } = await embed(query, docs, options));
      }
      if (memory && valid() && isEnabled() && window.XiaoHeMemorySearch?.recall) {
        try {
          const hits = await window.XiaoHeMemorySearch.recall(query, {
            signal: options.signal, scope: options.scope, vector: vectors.get(snippet(query, query)), model
          });
          if (Array.isArray(hits)) recall = hits;
        } catch { /* The local memory and lexical scores are still usable. */ }
      }
    }
    if (owner() !== startOwner) throw new Error("TASK_OWNER_CHANGED");
    if (!valid()) return { scope, lessons: [], materials: [], recall: [], available: false, semantic: false };
    const semantic = enabled && isEnabled() && vectors.has(snippet(query, query));
    return { scope, available, semantic, recall,
      lessons: ranked(query, lessons(), scores, scope.restricted),
      materials: ranked(query, materials(), scores, scope.exam || scope.wrong) };
  }

  async function find(query, options = {}) {
    const { lessons, materials, available, semantic } = await lookup(query, options, "find");
    const matches = [...lessons, ...materials].sort((a, b) => b.score - a.score);
    const hits = top(matches, 1400);
    return { hits, available, semantic, confidence: hits.length ? matches[0].confidence : "low" };
  }

  async function references(query, options = {}) {
    return top((await lookup(query, options, "references")).materials, 520);
  }

  async function prepare(query, history, options = {}) {
    const { available } = tokenBudget(query, options);
    const blocked = window.XiaoHeTools.exclusions(query);
    const resolved = resolveRevisions(blocked.memory ? [] : history.filter((m) => !sensitive.test(m.content)), query);
    const selected = selectHistory(resolved.history, query, Math.floor(available * 0.48), (item) => estimateTokens(item) + 5);
    const docs = episodes(resolved.history, selected, query);
    const memoryBudget = Math.min(900, Math.floor(available * 0.16));
    const { scope, lessons, materials, recall } = await lookup(query, options, "prepare", memoryBudget);
    const rerank = !blocked.tools && !blocked.memory && isEnabled() && !options.signal?.aborted;
    const context = window.XiaoHeTools.context(query);
    if (!blocked.memory && window.XiaoHeMemory?.read) {
      context.memory = selectMemory(query, memoryBudget, resolved.obsolete, recall, rerank);
    }
    context.relevantLessons = relatedLessons(lessons);
    if (!scope.lessons || scope.restricted) context.overview = {};
    const catalog = scope.lessons && scope.restricted ? window.XiaoHeTools.lessons().map(window.XiaoHeTools.lessonSummary) : context.lessonIndex;
    context.lessonIndex = !scope.lessons ? [] : catalog.filter(item =>
      !sensitive.test(item.title) && scope.allowsLesson(item)).slice(0, 60);
    const hits = top(materials, Math.min(660, Math.floor(available * 0.16)));
    if (hits.length) context.ieltsKnowledge = hits;
    const sources = [...new Set([...context.relevantLessons.map(lessonSource), ...hits.map(item => item.source)])];
    const confidence = !sources.length ? "low" :
      lessons[0]?.confidence === "high" || (hits.length && materials[0].confidence === "high") ? "high" : "medium";
    const evidence = { sources, confidence, requested: scope.requested };
    if (scope.requested && !sources.length) context.retrievalNotice = "没有找到支持这个问题的资料。只在用户允许的范围内补查。仍查不到就明确说明，不要猜测题目、答案或来源。";
    const limit = Math.min(1100, Math.floor(available * 0.18));
    const focus = window.XiaoHeContext.selectWithinBudget(resolved.focus, limit, (item) => relevance(item.text, query), estimateTokens);
    const summary = summarize(docs, query, context.memory || {}, limit - estimateTokens(focus), rerank);
    summary.push(...focus);
    if (summary.length) context.historySummary = summary.sort((a, b) => a.order - b.order);
    return { history: selected, context, evidence };
  }

  async function search(query, options = {}) {
    return relatedLessons((await lookup(query, options, "search")).lessons);
  }

  window.XiaoHeRetrieval = Object.freeze({
    prepare, search, references, find, build, reset, isEnabled, setEnabled, local, fallback: () => enabled && retryAt > Date.now()
  });
})();
