(function () {
  "use strict";

  const STORAGE_KEY = "hexin-xiaohe-memory:v1";
  // Separate storage allowances so a large tool output cannot evict a preference.
  const LIMITS = { preferences: 6000, goals: 6000, facts: 24000, recentTasks: 12000 };
  const tokens = (value) => window.XiaoHeContext?.estimateTokens?.(value) ?? String(value).length;
  const secret = /(?:sk-|ark-|AIza|Bearer\s+|gh[pousr]_|xox[baprs]-)[A-Za-z0-9._-]{10,}|密码|口令|验证码|身份证|银行卡|password|api[_ -]?key|access[_ -]?token|private key/i;
  const safe = value => typeof value === "string" && Boolean(clean(value)) && !secret.test(value);
  const lifetime = { facts: 180, recentTasks: 30 }; // Stop automatic recall, keep editable originals.
  const expired = (kind, row) => !row.pinned && lifetime[kind] > 0 &&
    Date.now() - row.updatedAt > lifetime[kind] * 86400000;

  function topic(kind, text) {
    if (kind === "preferences") {
      if (/英式|美式|英音|美音|(?:british|american) (?:accent|pronunciation)/i.test(text)) return "accent";
      if (/^(?:用)?(?:中|英)文(?:来)?(?:回答|讲解|解释)/.test(text)) return "language";
    }
    if (kind === "goals" && /雅思|ielts/i.test(text) && /\d/.test(text)) {
      const skill = ["听力","口语","写作","阅读","listening","speaking","writing","reading"].findIndex(s => text.toLowerCase().includes(s));
      return "ielts-" + (skill % 4);
    }
    if (kind === "facts") {
      const subject = text.match(/^(?:我的?)?((?:练习|学习|上课|复习|考试)(?:日期|时间)|目标分数|称呼)(?:是|为|改为|改成|换成|调整为|[:：])/);
      if (subject) return subject[1];
    }
    return "";
  }

  function clean(value) {
    return String(value || "").trim().replace(/\s+/g, " ");
  }

  function normalizeList(value, limit) {
    const seen = new Set();
    return (Array.isArray(value) ? value : []).flatMap((entry) => {
      const text = clean(entry?.text || (typeof entry === "string" ? entry : ""));
      const key = text.toLocaleLowerCase();
      if (!safe(text) || seen.has(key)) return [];
      seen.add(key);
      const stamp = Number(entry?.updatedAt);
      return [{ text, updatedAt: Number.isFinite(stamp) && stamp > 0 ? Math.min(Date.now(), stamp) : Date.now(),
        ...(entry?.pinned === true ? { pinned: true } : {}) }];
    }).sort((left, right) => Number(!!right.pinned) - Number(!!left.pinned) || right.updatedAt - left.updatedAt).filter(({ text }) => {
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

  function active() {
    const data = read();
    for (const kind of Object.keys(data)) data[kind] = data[kind].filter(row => !expired(kind, row));
    return data;
  }

  function write(value) {
    const next = normalize(value);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent("hexin:data-changed", { detail: { key: STORAGE_KEY } }));
    } catch (_error) {
      return read();
    }
    return next;
  }

  function remember(kind, value, { pinned = false, replace = "" } = {}) {
    if (!Object.hasOwn(LIMITS, kind) || kind === "recentTasks") return read();
    const text = clean(value);
    if (!safe(text) || tokens(text) + 12 > LIMITS[kind]) return read();
    const memory = read();
    const slot = topic(kind, text);
    const wasPinned = memory[kind].some(item => item.pinned && (item.text === replace || item.text === text));
    memory[kind] = [{ text, updatedAt: Date.now(), pinned: pinned || wasPinned }, ...memory[kind].filter((item) => {
      if (replace === item.text || (slot && topic(kind, item.text) === slot)) return false;
      return item.text.toLocaleLowerCase() !== text.toLocaleLowerCase();
    })];
    if (!normalize(memory)[kind].some(row => row.text === text)) return read();
    return write(memory);
  }

  // A button addresses one row, unlike a text search such as "忘记面试".
  function change(kind, text, action) {
    const data = read();
    if (!Object.hasOwn(LIMITS, kind)) return false;
    const row = data[kind].find(item => item.text === text);
    if (!row) return false;
    if (action === "delete") data[kind] = data[kind].filter(item => item !== row);
    else if (action === "pin") row.pinned = !row.pinned;
    else return false;
    const saved = write(data)[kind].find(item => item.text === text);
    return action === "delete" ? !saved : !!saved?.pinned === !!row.pinned;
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
    if (!safe(message) || /[?？]$|(?:吗|么)[。！!]*$|(?:怎么|如何|翻译|举例|假如|如果)/.test(message)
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
    const explicit = message.match(/^(?:(?:请)?(?:帮我)?记住|(?:please )?remember\b)[,，:：]?\s*(.+)/i);
    if (explicit) {
      const value = clean(explicit[1]);
      const kind = /^(?:我的?)?(?:英语)?学习目标|^my (?:english )?goal/i.test(value) ? "goals" :
        /^(?:我偏好|我更喜欢|以后请一直|I prefer\b)/i.test(value) ? "preferences" : "facts";
      return { changed: remember(kind, value)[kind].some(item => item.text === value), action: "remembered", kind, text: value };
    }
    const goal = message.match(/^(?:我的(?:英语)?学习目标(?:是|改为|改成)|我想重点练习|my (?:english )?goal is\b)[:：]?\s*(.+)/i);
    if (goal) {
      if (/^我的(?:英语)?学习目标改/.test(message)) {
        const memory = read();
        const slot = topic("goals", goal[1]);
        const prior = memory.goals.filter(item => topic("goals", item.text) === slot)
          .sort((a, b) => b.updatedAt - a.updatedAt)[0];
        remember("goals", goal[1], { replace: prior?.text });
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
    if (!safe(request) || !safe(outcome)) return;
    const memory = read();
    const summarize = (value) => window.XiaoHeContext?.compactText?.(value, request, 300, tokens) ?? clean(value);
    const text = clean(`${succeeded ? "已完成" : "未完成"} ${summarize(request)}。结果 ${summarize(outcome)}`);
    memory.recentTasks = [{ text, updatedAt: Date.now() }, ...memory.recentTasks];
    write(memory);
  }

  function context() {
    const memory = active();
    return Object.fromEntries(Object.entries(memory).map(([key, entries]) => [key, entries.map((entry) => entry.text)]));
  }

  window.XiaoHeMemory = Object.freeze({ context, read, active, expired, safe, change, observeUserMessage, recordTask, remember, forget });
})();
