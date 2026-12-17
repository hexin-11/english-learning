(function () {
  "use strict";

  const STORAGE_KEY = "hexin-xiaohe-memory:v1";
  // Separate storage allowances so a large tool output cannot evict a preference.
  const LIMITS = { preferences: 6000, goals: 6000, facts: 24000, recentTasks: 12000 };
  const tokens = (value) => window.XiaoHeContext?.estimateTokens?.(value) ?? String(value).length;

  function clean(value) {
    return String(value || "").trim().replace(/\s+/g, " ");
  }

  function normalizeList(value, limit) {
    const seen = new Set();
    return (Array.isArray(value) ? value : []).flatMap((entry) => {
      const text = clean(entry?.text || entry);
      const key = text.toLocaleLowerCase();
      if (!text || seen.has(key)) return [];
      seen.add(key);
      return [{ text, updatedAt: Number(entry?.updatedAt) || Date.now() }];
    }).sort((left, right) => right.updatedAt - left.updatedAt).filter(({ text }) => {
      const cost = tokens(text) + 12;
      if (cost > limit) return false;
      limit -= cost;
      return true;
    });
  }

  function normalize(value) {
    const source = value && typeof value === "object" ? value : {};
    return {
      preferences: normalizeList(source.preferences, LIMITS.preferences),
      goals: normalizeList(source.goals, LIMITS.goals),
      facts: normalizeList(source.facts, LIMITS.facts),
      recentTasks: normalizeList(source.recentTasks, LIMITS.recentTasks)
    };
  }

  function read() {
    try { return normalize(JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "{}")); }
    catch (_error) { return normalize({}); }
  }

  function write(value) {
    const next = normalize(value);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent("hexin:data-changed", { detail: { key: STORAGE_KEY } }));
    } catch (_error) {
      // 存储不可用时不阻断对话。
    }
    return next;
  }

  function remember(kind, value) {
    if (!Object.hasOwn(LIMITS, kind) || kind === "recentTasks") return read();
    const text = clean(value);
    if (!text) return read();
    const memory = read();
    const accent = /(?:英式|美式|英音|美音|(?:british|american) (?:accent|pronunciation))/i;
    memory[kind] = [{ text, updatedAt: Date.now() }, ...memory[kind].filter((item) => {
      if (kind === "preferences" && accent.test(text) && accent.test(item.text)) return false;
      return item.text.toLocaleLowerCase() !== text.toLocaleLowerCase();
    })];
    return write(memory);
  }

  function forget(value) {
    const query = clean(value).toLocaleLowerCase();
    const memory = read();
    if (!query) return memory;
    window.XiaoHeRetrieval?.reset?.();
    if (/^(?:(?:全部|所有)(?:的)?(?:学习)?(?:记忆)?|everything|all(?: memories)?)$/.test(query)) return write({});
    for (const kind of Object.keys(LIMITS)) {
      memory[kind] = memory[kind].filter((item) => !item.text.toLocaleLowerCase().includes(query));
    }
    return write(memory);
  }

  function observeUserMessage(value) {
    const message = clean(value);
    if (!message || /[?？]$|(?:吗|么)[。！!]*$|(?:怎么|如何|翻译|举例|假如|如果)/.test(message)
      || /\b(?:sk-|ark-|AIza|Bearer\s+|gh[pousr]_|xox[baprs]-)[A-Za-z0-9._-]{12,}|(?:密码|password|api[_ -]?key)\s*[:=：]/i.test(message)
      || /^(?:请)?(?:别|不要|不用|不必|先别|暂不)(?:再)?(?:记住|忘记|删除)/.test(message)) return { changed: false };
    const forgetMatch = message.match(/^(?:请)?(?:忘记|不要再记得|删除记忆|forget\b)[:：]?\s*(.+?)[。.!！]*$/i);
    if (forgetMatch) {
      if (window.XiaoHeTools?.isNonAction?.(message.replace(/^不要再记得/, "忘记")) || /[，,。；;]|不要|不用|先别/.test(forgetMatch[1])) return { changed: false };
      const before = JSON.stringify(read());
      if (typeof window.confirm === "function" && !window.confirm(`从长期记忆中删除「${forgetMatch[1]}」？聊天记录会保留。`)) {
        return { changed: false, action: "cancelled" };
      }
      forget(forgetMatch[1]);
      return { changed: JSON.stringify(read()) !== before, action: "forgot", text: clean(forgetMatch[1]) };
    }
    const explicit = message.match(/^(?:(?:请)?(?:帮我)?记住|(?:please )?remember\b)[:：]?\s*(.+)/i);
    if (explicit) {
      remember("facts", explicit[1]);
      return { changed: true, action: "remembered", kind: "facts", text: clean(explicit[1]) };
    }
    const goal = message.match(/^(?:我的(?:英语)?学习目标(?:是|改为|改成)|我想重点练习|my (?:english )?goal is\b)[:：]?\s*(.+)/i);
    if (goal) {
      if (/^我的(?:英语)?学习目标改/.test(message)) {
        const memory = read();
        memory.goals.shift();
        memory.goals.unshift({ text: goal[1], updatedAt: Date.now() });
        write(memory);
        return { changed: true, action: "remembered", kind: "goals", text: goal[1] };
      }
      remember("goals", goal[1]);
      return { changed: true, action: "remembered", kind: "goals", text: clean(goal[1]) };
    }
    const preference = message.match(/^(?:我更喜欢|我偏好|以后请一直|以后改用|I prefer\b)[:：]?\s*(.*(?:发音|语速|英音|美音|英语|中文|例句|讲解|accent|pronunciation|examples?|explanations?).*)/i);
    if (preference) {
      remember("preferences", preference[1]);
      return { changed: true, action: "remembered", kind: "preferences", text: clean(preference[1]) };
    }
    return { changed: false };
  }

  function recordTask(request, outcome, succeeded) {
    const memory = read();
    const summarize = (value) => window.XiaoHeContext?.compactText?.(value, request, 300, tokens) ?? clean(value);
    const text = clean(`${succeeded ? "已完成" : "未完成"} ${summarize(request)}。结果 ${summarize(outcome)}`);
    memory.recentTasks = [{ text, updatedAt: Date.now() }, ...memory.recentTasks];
    write(memory);
  }

  function context() {
    const memory = read();
    return Object.fromEntries(Object.entries(memory).map(([key, entries]) => [key, entries.map((entry) => entry.text)]));
  }

  window.XiaoHeMemory = Object.freeze({ context, read, observeUserMessage, recordTask, remember, forget });
})();
