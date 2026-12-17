(function () {
  "use strict";

  const HISTORY_BUDGET_BYTES = 24000;
  const OMISSION_NOTE = "[部分内容已省略]";
  const STOP_WORDS = new Set(("a an and are as at be but by can do for from give how i in is it me my of on or our please so that the them then there these they this those to use was we what when where which who will with would you your 一下 这个 那个 这些 那些 我的 你的 可以 能够 怎么 什么 请问 然后 所以 的话 帮我 给我 です ます した する して これ それ 해줘 해주세요 그리고 이것 그것").split(" "));
  const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;
  const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
  const WORD_CHAR = /[\p{L}\p{N}]/u;
  const WORD = /^[\p{L}\p{N}]+$/u;
  const encoder = typeof TextEncoder === "function" ? new TextEncoder() : null;
  const REVISION = /改成|改为|改到|换成|更正|纠正|\b(?:instead|actually|correct(?:ion)?)\b|訂正|変更|정정|바꿔/i;
  const CONSTRAINT = /不要|必须|只要|保留|\b(?:must|only|don't|do not|keep)\b|だけ|하지 마/i;
  const PREFERENCE = /请记住|以后|今后|从现在起|每次|\b(?:remember|always|never|every time|from now on|going forward)\b|今後|いつも|기억해|앞으로/i;
  const REFERENCE = /刚才|前面|之前|上次|上一|上面|这[个些]|那[个些]|接着|继续|沿用|它|\b(?:continue|previous|earlier|same|last time|that one|as above)\b|\b(?:make|change|move|update|keep)\s+it\b|さっき|前の|続け|아까|이전|계속/i;
  const IMMEDIATE_REFERENCE = /刚才|上一[条个轮句步]|接着|继续|\b(?:continue|the previous one|last (?:reply|answer|message))\b|\b(?:make|change|move|update|keep)\s+it\b|さっき|続け|아까|계속/i;
  const sentenceSegmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "sentence" }) : null;

  function utf8Bytes(value) {
    const text = String(value ?? "");
    if (encoder) return encoder.encode(text).byteLength;
    let bytes = 0;
    for (const character of text) {
      const point = character.codePointAt(0);
      bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
    }
    return bytes;
  }

  function jsonBytes(value) {
    return utf8Bytes(JSON.stringify(value));
  }

  // Estimate model input locally. JSON punctuation, short words, CJK characters and
  // long Latin runs all have different costs. Providers meter their own tokenizers.
  function estimateTokens(value) {
    const text = typeof value === "string" ? value : JSON.stringify(value) || "";
    let tokens = 0;
    let runLength = 0;
    let groupSize = 0;
    for (const char of text) {
      const code = char.codePointAt(0);
      const digit = code >= 48 && code <= 57;
      const latin = (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
      const group = digit ? 3 : latin ? 4 : char === " " ? 8 : 0;
      if (group) {
        if (groupSize !== group) runLength = 0;
        if (runLength % group === 0) tokens += 1;
        runLength += 1;
      } else {
        tokens += code > 0xffff ? 2 : 1;
      }
      groupSize = group;
    }
    return tokens;
  }

  // These are application spending targets, not advertised model window sizes.
  function tokenBudget(task, options = {}) {
    const { provider, image, mode, systemPrompt, tools, outputTokens, maxTokens, hasTrace } = options;
    const complex = mode ? mode === "deep" : Boolean(image || hasTrace ||
      /计划|分析|总结|批量|整理|复习|练习|对比|解释.*原因|plan|compare|analy[sz]e|summari[sz]e/i.test(task));
    const workersAI = provider === "cloudflare-workers-ai";
    const ceiling = workersAI ? 12288 : provider === "gemini" || provider === "browser" ? 20480 : 16384;
    const limit = Math.min(ceiling, Number.isFinite(maxTokens) ? Math.max(0, Math.floor(maxTokens)) :
      complex ? ceiling : workersAI ? 9216 : 10240);
    const output = Number.isFinite(outputTokens) ? Math.max(0, Math.ceil(outputTokens)) :
      workersAI ? (complex ? 1400 : 850) : (complex ? 1500 : 900);
    const imageTokens = image ? 2048 : 0;
    // The browser does not load server-only instructions or function schemas.
    const systemTokens = systemPrompt == null ? 2200 : estimateTokens(systemPrompt);
    const toolTokens = tools == null ? 2400 : estimateTokens(tools) + 16 * (tools.length || 0);
    const fixed = systemTokens + toolTokens + imageTokens + estimateTokens(task) + 320;
    return {
      limit, output, fixed, imageTokens, systemTokens, toolTokens,
      available: Math.max(0, limit - output - fixed)
    };
  }

  function keywords(value) {
    const text = String(value ?? "").normalize("NFKC").toLowerCase();
    const terms = new Map();
    function add(term, weight) {
      if (!STOP_WORDS.has(term)) terms.set(term, Math.max(terms.get(term) || 0, weight));
    }
    const otherWords = text.replace(CJK, (phrase) => {
      const letters = Array.from(phrase);
      letters.forEach((letter, index) => {
        if (index + 1 < letters.length) add(letter + letters[index + 1], 1);
        if (index + 2 < letters.length) add(letter + letters[index + 1] + letters[index + 2], 2);
      });
      return " ";
    });
    for (const word of otherWords.match(/[\p{L}\p{N}]+/gu) || []) {
      if (word.length > 1 || /^\d$/.test(word)) add(word, /^\d+$/.test(word) ? 2 : 1);
    }
    for (const entity of text.matchAll(/[“「『《"]([^”」』》"\n]+)[”」』》"]/g)) add(entity[1], 4);
    for (const id of otherWords.matchAll(/\b[\w]+(?:[-.:/][\w]+)+\b/g)) add(id[0], 3);
    return terms;
  }

  function keywordOverlap(value, query) {
    if (!query.size) return 0;
    const text = String(value ?? "").normalize("NFKC").toLowerCase();
    let score = 0;
    for (const [key, weight] of query) {
      let index = text.indexOf(key);
      if (index < 0) continue;
      if (!WORD.test(key) || CJK_CHAR.test(key)) {
        score += weight;
        continue;
      }
      while (index >= 0) {
        const before = text[index - 1] || "";
        const after = text[index + key.length] || "";
        if ((!WORD_CHAR.test(before) || CJK_CHAR.test(before)) && (!WORD_CHAR.test(after) || CJK_CHAR.test(after))) {
          score += weight;
          break;
        }
        index = text.indexOf(key, index + key.length);
      }
    }
    return score;
  }

  function relevance(value, task) {
    return keywordOverlap(value, keywords(task));
  }

  function instructionPriority(text) {
    return (PREFERENCE.test(text) ? 3 : 0) + (REVISION.test(text) ? 2 : 0) + (CONSTRAINT.test(text) ? 1 : 0);
  }

  function choose(items, budget, score, measure, separator = 1, fit) {
    const ranked = items.map((item, index) => ({ item, index, score: score(item, index), size: measure(item) }));
    ranked.sort((left, right) => right.score - left.score || right.index - left.index);
    const relevant = fit ? ranked.filter((entry) => entry.score > 0) : [];
    let remainingWeight = relevant.reduce((sum, entry) => sum + Math.sqrt(entry.score), 0);
    let relevantSize = relevant.reduce((sum, entry) => sum + entry.size + separator, -separator);
    const selected = [];
    for (const entry of ranked) {
      const { item, index, size } = entry;
      const available = budget - (selected.length ? separator : 0);
      let allowance = available;
      if (fit && entry.score > 0) {
        const weight = Math.sqrt(entry.score);
        if (relevantSize > available && remainingWeight > weight) {
          allowance = Math.floor(available * weight / remainingWeight);
        }
        remainingWeight -= weight;
        relevantSize -= size + separator;
      }
      let candidate = size <= allowance ? item : fit?.(item, allowance);
      if (candidate == null && allowance < available) candidate = size <= available ? item : fit?.(item, available);
      if (candidate == null) continue;
      const cost = candidate === item ? size : measure(candidate);
      if (cost > available) continue;
      selected.push({ item: candidate, index });
      budget = available - cost;
    }
    return selected.sort((left, right) => left.index - right.index).map(({ item }) => item);
  }

  function selectWithinBudget(items, budget, score, measure = jsonBytes) {
    return choose(items, budget - 2, score, measure);
  }

  function sentenceParts(text) {
    if (sentenceSegmenter) return Array.from(sentenceSegmenter.segment(text), ({ segment }) => segment);
    return text.match(/[^。！？.!?]+[。！？.!?]*|[。！？.!?]+/gu) || [];
  }

  function compactText(value, task, budget, measure = utf8Bytes) {
    const text = String(value ?? "").trim();
    if (measure(text) <= budget) return text;
    const separator = measure("\n") - measure("");
    const available = budget - measure(OMISSION_NOTE) - separator;
    if (available <= 0) return "";

    const parts = text.split(/\r?\n/).flatMap(sentenceParts).flatMap((part) => (
      measure(part.trim()) <= available ? [part] : part.match(/[^，；、,;]+[，；、,;]*/gu) || []
    )).map((part) => part.trim()).filter((part) => part && part !== OMISSION_NOTE);
    const query = keywords(task);
    const selected = choose(parts, available, (part) => (
      keywordOverlap(part, query) * 3 + (REVISION.test(part) || CONSTRAINT.test(part) || PREFERENCE.test(part) ? 2 : 0)
    ), measure, separator);
    return selected.length ? [...selected, OMISSION_NOTE].join("\n") : "";
  }

  function conversationTurns(history) {
    const turns = [];
    for (const item of history) {
      if ((item?.role !== "user" && item?.role !== "assistant") || typeof item.content !== "string") continue;
      const content = item.content.trim();
      if (!content) continue;
      const last = turns.at(-1);
      if (!last || (item.role === "user" && last.at(-1).role === "assistant")) turns.push([]);
      turns.at(-1).push({ role: item.role, content });
    }
    return turns;
  }

  function sequenceSize(items, measure) {
    return items.reduce((size, item) => size + measure(item), Math.max(0, items.length - 1));
  }

  function fitTurn(turn, task, budget, measure) {
    const messages = turn.map((item, index) => ({ item, index, size: measure(item) }));
    messages.sort((left, right) => left.size - right.size);
    const result = [];
    for (const { item, index } of messages) {
      const overhead = measure({ ...item, content: "" });
      const remaining = messages.length - result.length;
      const allowance = Math.floor((budget - remaining + 1) / remaining);
      const content = compactText(item.content, task, allowance - overhead, (text) => measure({ ...item, content: text }) - overhead);
      if (!content) return null;
      const message = { ...item, content };
      result.push({ message, index });
      budget -= measure(message) + 1;
    }
    return result.sort((left, right) => left.index - right.index).map(({ message }) => message);
  }

  function selectHistory(history, task, budget = HISTORY_BUDGET_BYTES, measure = jsonBytes) {
    const turns = conversationTurns(Array.isArray(history) ? history : []);
    const size = (turn) => sequenceSize(turn, measure);
    if (sequenceSize(turns, size) + 2 <= budget) return turns.flat();

    const query = keywords(task);
    let previousOverlap = 0;
    const priorities = turns.map((turn) => {
      const user = turn.filter(({ role }) => role === "user").map(({ content }) => content).join("\n");
      const revision = REVISION.test(user);
      const inherited = revision ? previousOverlap : REFERENCE.test(user) ? previousOverlap * 0.75 : 0;
      const overlap = Math.max(inherited, keywordOverlap(turn.map(({ content }) => content).join("\n"), query));
      previousOverlap = overlap;
      return overlap * (revision ? 5 : CONSTRAINT.test(user) ? 4 : 3) + instructionPriority(user);
    });
    const immediate = IMMEDIATE_REFERENCE.test(task);
    if (priorities.length && (immediate || REFERENCE.test(task))) {
      const recentBoost = immediate ? priorities.reduce((best, score) => Math.max(best, score), 0) + 1 : 5;
      priorities[priorities.length - 1] += recentBoost;
    }
    return choose(turns, budget - 2, (_turn, index) => priorities[index], size, 1, (turn, available) => (
      fitTurn(turn, task, available, measure)
    )).flat();
  }

  const context = Object.freeze({
    HISTORY_BUDGET_BYTES, utf8Bytes, jsonBytes, estimateTokens, tokenBudget,
    relevance, instructionPriority, compactText, selectWithinBudget, selectHistory
  });
  if (typeof module === "object" && module.exports) module.exports = context;
  else if (typeof window === "object") window.XiaoHeContext = context;
})();
