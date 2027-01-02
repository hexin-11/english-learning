(function () {
  "use strict";

  const library = "hexin-ielts-knowledge:v1:";
  const records = "hexin-ielts-results:v1";
  const skills = { listening: "听力", reading: "阅读", writing: "写作", speaking: "口语" };
  const imported = id => id.startsWith("local-");
  const exercises = () => window.IELTSPracticeSets || [];
  const short = (text, length) => String(text || "").replace(/\s+/g, " ").trim().slice(0, length);
  let inProgress = "";
  let revision = 0;

  function owner() {
    const current = window.AccountWorkspace?.currentOwner?.() || "guest";
    const auth = window.CloudAuth?.getState?.();
    return auth && (auth.signedIn ? current !== auth.userId : current !== "guest") ? "" : current;
  }

  function read(user) {
    if (!user || user !== owner()) throw new Error("ACCOUNT_CHANGED");
    const data = JSON.parse(window.localStorage.getItem(library + user) || "[]");
    if (!Array.isArray(data)) throw new Error("INVALID_IELTS_NOTES");
    return data;
  }

  function notifyKnowledge() {
    window.dispatchEvent?.(new CustomEvent("xiaohe:knowledge-changed"));
  }

  function write(user, rows) {
    if (!user || user !== owner()) throw new Error("ACCOUNT_CHANGED");
    const serialized = rows.length ? JSON.stringify(rows) : null;
    if (window.localStorage.getItem(library + user) === serialized) {
      revision++; // A clear still invalidates an outstanding preview.
      return;
    }
    if (rows.length) window.localStorage.setItem(library + user, serialized);
    else window.localStorage.removeItem(library + user);
    revision++;
    notifyKnowledge();
  }

  window.addEventListener?.("hexin:snapshot-restored", event => {
    if (event.detail.keys.includes(records) && owner()) notifyKnowledge();
  });
  window.addEventListener?.("storage", event => {
    const user = owner();
    if (!user) return;
    if (event.key === library + user) {
      revision++;
      notifyKnowledge();
    } else if (event.key === (user === "guest" ? records + ":guest" : records) ||
               event.key === records + ":local:" + user) {
      notifyKnowledge();
    }
  });

  function tip(paper) {
    if (paper.skill === "listening") {
      if (/地图/.test(paper.title)) return "先找起点和朝向，再根据转弯和地标定位。";
      if (/选题|匹配/.test(paper.title)) return "听完转折和更正，区分提到的选项与最终决定。";
      return "先判断空格需要姓名、日期还是数量，听到改口时记下最后确认的信息。";
    }
    if (paper.skill === "reading") {
      if (/判断/.test(paper.title)) return "区分原文明确反驳的观点和原文没有提及的信息。";
      if (/标题/.test(paper.title)) return "先概括整段主旨，再排除只对应某个细节的标题。";
      if (/匹配/.test(paper.title)) return "先定位人名、术语和时间，再核对句子中的关系。";
      return "找出题干关键词在原文中的同义表达，并核对词数与语法。";
    }
    if (paper.skill === "writing") return /图表|流程/.test(paper.title)
      ? "先概括主要趋势或阶段，再选择关键数据和细节。" : "先明确任务要求，每段围绕一个要点展开。";
    return "先直接回答问题，再用理由和个人经历补充细节。";
  }

  function label(set, number) {
    return [skills[set.skill], short(set.topic || set.title, 64), number && "第 " + number + " 题"]
      .filter(Boolean).join(" · ");
  }

  function attempts(key) {
    try { return JSON.parse(window.localStorage.getItem(key) || "{}") || {}; }
    catch { return {}; }
  }

  // Use the current mistake numbers only. Never copy the learner's answer
  // fields, saved answer sheets, or the practice catalogue's answer keys.
  function documents() {
    const user = owner();
    if (!user) return [];
    const official = attempts(user === "guest" ? records + ":guest" : records);
    const personal = attempts(records + ":local:" + user);
    const papers = new Map(exercises().map(set => [set.id, set]));
    const wrong = id => {
      const list = (imported(id) ? personal : official)[id]?.wrong;
      return Array.isArray(list) ? list.map(String).filter(n => /^[1-9]\d{0,3}$/.test(n)) : [];
    };
    const docs = [];
    for (const set of papers.values()) {
      const missed = wrong(set.id).filter(n => set.questions.some(q => String(q.number) === n));
      const source = label(set);
      const detail = missed.length ? " 待重练错题 " + missed.join("、") + "。" : "";
      const text = "雅思" + source + "，" + set.title + "。" + detail + " 练习提示 " + tip(set);
      docs.push({ setId: set.id, text: short(text, 500), source, wrong: missed.length > 0 });
    }
    let saved = [];
    try { saved = read(user); } catch { /* Public exercise metadata is still available. */ }
    for (const row of saved) {
      if (!row || typeof row.setId !== "string" || row.setId === inProgress ||
          (!papers.has(row.setId) && !imported(row.setId)) || !row.source || !row.text) continue;
      const missed = wrong(row.setId).includes(row.number);
      const source = short(row.source, 88);
      const text = "雅思" + source + (missed ? " 待重练错题" : "") + " " + row.text;
      docs.push({ setId: row.setId, source, text: short(text, 500), wrong: missed });
    }
    return docs.sort((a, b) => Number(b.wrong) - Number(a.wrong));
  }

  // A passage or a model's explanation can repeat a key. Mask the known
  // alternatives before preview, storage, and any subsequent retrieval.
  function redactFor(paper) {
    const values = new Set(paper.questions.flatMap(q => q.answers)
      .map(value => short(String(value).normalize("NFKC"), 760).toLowerCase()).filter(Boolean));
    // Names and postcodes can appear spelled aloud in the transcript.
    for (const answer of [...values]) {
      const word = answer.replace(/[\s.-]/g, "");
      if (/^[a-z\d]{3,24}$/.test(word)) {
        values.add(word);
        for (const separator of ["-", " ", "."]) values.add([...word].join(separator));
      }
    }
    const patterns = [...values].sort((a, b) => b.length - a.length)
      .map(value => value.replace(/[.*+?^$()|[\]{}\\]/g, "\\$&"));
    const pattern = patterns.length ? new RegExp("(^|[^a-z0-9])(?:" + patterns.join("|") + ")(?![a-z0-9])", "gi") : null;
    return value => {
      const text = short(String(value || "").normalize("NFKC"), 1200);
      if (!text || /(?:sk-|ark-|AIza|Bearer\s+|gh[pousr]_|xox[baprs]-)[a-z0-9._-]{12,}|(?:密码|password|api[_ -]?key)\s*[:=]/i.test(text)) return "";
      return (pattern ? text.replace(pattern, "$1____") : text).slice(0, 380);
    };
  }

  // Prepare only on an explicit click in the results view. The preview
  // transaction is invalidated by an account change, new attempt or clear.
  async function preview(paper, rows, viewer, explanations, signal) {
    const user = owner();
    const initial = revision;
    const check = () => {
      if (!user || user !== owner() || signal?.aborted || initial !== revision ||
        inProgress === paper.id) throw new Error("IELTS_PREVIEW_EXPIRED");
    };
    check();
    const items = [];
    const redact = redactFor(paper);
    for (const row of rows) {
      check();
      const number = String(row.number || "");
      const source = label(paper, number);
      const parts = [];
      const add = (kind, raw) => {
        const value = redact(raw);
        if (value && /[a-z0-9\u3400-\u9fff]/i.test(value)) {
          parts.push({ setId: paper.id, source, number, kind, text: kind + " " + value });
        }
      };
      const text = await viewer?.excerpt(number, row.key?.[0]);
      check();
      if (text) {
        const pair = text.split(/(?:^|\n\n)(?:相关原文|Related passage|関連する原文|관련 지문)\n/);
        add("题干", pair[0].replace(/^(?:题目|Question|問題|문제)\n/, ""));
        add(paper.skill === "listening" ? "录音稿" : "原文", pair[1]);
      }
      add("小何讲解", explanations.get(number));
      if (parts.length) items.push({ source, parts });
    }
    return {
      items,
      save(selected) {
        check();
        const next = read(user);
        for (const index of selected) {
          for (const part of items[index].parts) {
            const old = next.findIndex(row => row.setId === paper.id && row.number === part.number && row.kind === part.kind);
            if (old < 0) next.push(part);
            else next[old] = part;
          }
        }
        write(user, next);
      }
    };
  }

  function has(setId) {
    try { return read(owner()).some(row => !setId || row.setId === setId); } catch { return false; }
  }

  function remove(setId) {
    const user = owner();
    const rows = read(user);
    if (rows.some(row => row.setId === setId)) write(user, rows.filter(row => row.setId !== setId));
  }

  function setInProgress(id) {
    if (id !== inProgress) revision++;
    inProgress = id || "";
  }

  window.IELTSKnowledge = Object.freeze({
    documents, preview, has, remove, setInProgress, clear: () => write(owner(), [])
  });
})();
