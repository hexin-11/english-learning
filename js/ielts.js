(function () {
  "use strict";
  const $ = id => document.getElementById("ielts-" + id);
  const official = window.IELTSPracticeSets || [];
  const files = window.IELTSPracticeStore;
  const grading = window.IELTSGrading;
  const knowledge = window.IELTSKnowledge;
  const resultKey = "hexin-ielts-results:v1";
  const labels = { listening: "听力", reading: "阅读", writing: "写作", speaking: "口语", imported: "我的试卷", wrong: "错题库" };
  const modules = { academic: "学术类", general: "培训类", shared: "通用" };
  const local = set => set.id.startsWith("local-");
  let active = null;
  let category = "listening";
  let year = "";
  let generation = 0;
  let ownerId;
  const library = $("library");
  const session = $("session");
  const make = (tag, css, text) => {
    const node = document.createElement(tag);
    if (css) node.className = css;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  function button(text, click, css = "button button-secondary") {
    const node = make("button", css, text);
    node.type = "button";
    node.addEventListener("click", click);
    return node;
  }
  function link(name, url) {
    const anchor = make("a", "ielts-link", name);
    anchor.href = url;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    return anchor;
  }
  function owner() {
    const id = window.AccountWorkspace?.currentOwner() || "guest";
    const auth = window.CloudAuth?.getState();
    return auth && (auth.signedIn ? id !== auth.userId : id !== "guest") ? "" : id;
  }
  function warn(text = "") {
    $("error").hidden = !text;
    $("error").textContent = text;
  }
  function keyFor(set) {
    if (!ownerId || ownerId !== owner()) throw new Error("ACCOUNT_CHANGED");
    return local(set) ? resultKey + ":local:" + ownerId : ownerId === "guest" ? resultKey + ":guest" : resultKey;
  }
  function records(key) {
    const value = JSON.parse(localStorage.getItem(key) || "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("INVALID_RESULTS");
    return value;
  }
  function read(set) {
    try {
      const row = records(keyFor(set))[set.id];
      if (Array.isArray(row?.wrong) && Array.isArray(row?.history)) return row;
    } catch { warn("当前无法读取练习记录，请检查账号和浏览器存储。"); }
    return { wrong: [], history: [] };
  }
  function save(set, record) {
    try {
      const key = keyFor(set);
      const all = records(key);
      const previousWrong = all[set.id]?.wrong || [];
      if (record) all[set.id] = record;
      else delete all[set.id];
      localStorage.setItem(key, JSON.stringify(all));
      if (key === resultKey) window.dispatchEvent(new CustomEvent("hexin:data-changed", { detail: { key } }));
      else window.dispatchEvent(new CustomEvent("hexin:ielts-results"));
      // Only mistake numbers affect the knowledge base. No answers or attempt
      // history should be attached to this notification.
      if (JSON.stringify(previousWrong) !== JSON.stringify(record?.wrong || []) && (!local(set) || knowledge?.has(set.id))) {
        window.dispatchEvent(new CustomEvent("xiaohe:knowledge-changed"));
      }
    } catch { warn("练习记录未保存。请检查登录状态和浏览器空间。"); }
  }
  const name = set => [set.topic, set.title].filter(Boolean).join(" · ");
  const caption = set => [set.year || modules[set.module], labels[set.skill],
    set.questions.length ? set.questions.length + " 题" : "自评"].filter(Boolean).join(" · ");
  function cleanup() {
    knowledge?.setInProgress("");
    generation++;
    if (active) {
      active.controller.abort();
      active.viewer?.destroy();
      active.audio?.pause();
      active.urls.forEach(url => URL.revokeObjectURL(url));
      active = null;
    }
    session.replaceChildren();
    session.hidden = true;
    library.hidden = false;
    $("import").hidden = false;
  }

  async function catalogue() {
    cleanup();
    const revision = generation;
    $("list").replaceChildren();
    if (!ownerId) return;
    let mine = [];
    try { mine = await files.list(); }
    catch { warn("浏览器暂时无法读取导入的试卷，仍可练习官方样题。"); }
    if (revision !== generation || ownerId !== owner()) return;
    const sets = [...mine, ...official];
    const results = new Map(sets.map(set => [set.id, read(set)]));
    const totalWrong = sets.reduce((n, set) => n + results.get(set.id).wrong.length, 0);
    const tabs = $("tabs");
    tabs.replaceChildren();
    for (const [key, text] of Object.entries(labels)) {
      const tab = button(text + (key === "wrong" ? " " + totalWrong : ""), () => {
        category = key;
        year = "";
        catalogue();
      }, "ielts-tab");
      tab.setAttribute("aria-pressed", String(key === category));
      tab.dataset.category = key;
      tabs.append(tab);
    }
    const years = [...new Set(mine.map(paper => String(paper.year)).filter(Boolean))].sort().reverse();
    $("year").replaceChildren(new Option("全部年份", ""), ...years.map(value => new Option(value, value)));
    if (!years.includes(year)) year = "";
    $("year").value = year;
    $("year").hidden = category !== "imported" || !years.length;
    const wrong = category === "wrong";
    const imported = category === "imported";
    const intro = $("intro");
    intro.textContent = wrong ? "答错和漏答的题目会保留在这里。重练答对后自动移出，顺序不限的题会整组重练。" :
      imported ? "按年份管理你已有的试卷。导入的文件、答案和记录只保存在当前浏览器。 " :
      "雅思官方公开样题。听力和阅读按题核对，写作和口语可对照范例自评。 ";
    intro.append(imported ? link("剑桥官方真题资源", "https://shop.cambridge.org/english/product/2700250101") :
      wrong ? "" : link("雅思官网", "https://ielts.org/take-a-test/preparation-resources/sample-test-questions"));
    const shown = sets.filter(set => wrong ? results.get(set.id).wrong.length :
      imported ? local(set) && (!year || String(set.year) === year) : !local(set) && set.skill === category);
    if (!shown.length) {
      $("list").append(make("div", "panel ielts-empty", wrong ? "暂时没有错题。" : imported ?
        "导入试卷 PDF、标准答案和配套听力后，就可以在这里练习。" : "暂无练习。"));
    }
    for (const set of shown) {
      const rec = results.get(set.id);
      const last = rec.history.at(-1);
      const card = make("article", "panel ielts-card");
      const details = make("div");
      details.append(make("span", "ielts-meta", caption(set)), make("h2", "", name(set)));
      if (wrong) details.append(make("p", "ielts-sub", "待重练题号 " + rec.wrong.join("、")));
      else if (last) details.append(make("p", "ielts-sub", (last.retry ? "上次重练 " : "上次练习 ") +
        last.score + " / " + last.total + "　" + (rec.wrong.length ? rec.wrong.length + " 道待复习" : "已全部答对")));
      const actions = make("div", "ielts-actions");
      if (local(set) && !wrong) actions.append(button("删除", async () => {
        if (ownerId !== owner() || !window.confirm("删除这份试卷、音频和本机练习记录吗？")) return;
        try {
          knowledge?.remove(set.id);
          await files.remove(set.id);
          save(set, null);
          catalogue();
        }
        catch { warn("删除失败，请检查浏览器存储。"); }
      }, "ielts-link"));
      if (rec.last?.answers && !wrong) actions.append(button("上次答卷", () => start(set, false, rec.last)));
      actions.append(button(wrong ? "重练错题" : "开始练习", () => start(set, wrong), "button button-primary"));
      card.append(details, actions);
      $("list").append(card);
    }
  }

  function player(paper, run) {
    const wrap = make("div", "ielts-player");
    const audio = make("audio");
    run.audio = audio;
    audio.controls = true;
    audio.preload = "metadata";
    audio.src = paper.audio;
    audio.setAttribute("aria-label", name(paper));
    const speed = make("select");
    speed.setAttribute("aria-label", "播放速度");
    for (const rate of [0.75, 1, 1.25, 1.5]) speed.add(new Option(rate + "×", rate, false, rate === 1));
    speed.onchange = () => { audio.playbackRate = Number(speed.value); };
    const back = button("退 5 秒", () => { audio.currentTime = Math.max(0, audio.currentTime - 5); });
    const error = make("p", "ielts-sub", "音频加载失败。");
    error.hidden = true;
    if (!local(paper)) error.append(link("打开官方录音", paper.audio));
    audio.onerror = () => { error.hidden = false; };
    wrap.append(audio, back, speed, error);
    return wrap;
  }

  async function start(set, retry = false, previous = null) {
    if (ownerId !== owner()) return;
    warn();
    cleanup();
    const run = { urls: [], controller: new AbortController(), set };
    active = run;
    library.hidden = true;
    $("import").hidden = true;
    session.hidden = false;
    const bar = make("div", "ielts-session-bar");
    bar.append(button("返回题库", () => { catalogue(); window.scrollTo(0, 0); }), make("h2", "", name(set)));
    if (set.source) bar.append(link("官方来源", set.source));
    session.append(bar);
    window.scrollTo({ top: 0, behavior: "instant" });
    const paper = { ...set };
    if (local(set)) {
      try {
        const blobs = await files.files(set.id);
        if (run !== active || ownerId !== owner()) return;
        for (const part of ["pdf", "audio"]) if (blobs[part]) {
          paper[part] = URL.createObjectURL(blobs[part]);
          run.urls.push(paper[part]);
        }
      } catch { warn("未能打开本机试卷。请检查当前账号，或重新导入。"); return; }
    }
    if (paper.audio) session.append(player(paper, run));
    const layout = make("div", "ielts-layout");
    const preview = make("div", "panel ielts-preview");
    const work = make("div", "panel ielts-work");
    const jump = button(previous ? "看结果" : "去答题", () => {
      const hasAnswers = work.getBoundingClientRect().top < window.innerHeight / 2;
      (hasAnswers ? preview : work).scrollIntoView({ block: "start", behavior: "instant" });
    }, "button button-secondary ielts-jump");
    bar.append(jump);
    const setJumpText = () => {
      jump.textContent = work.getBoundingClientRect().top < window.innerHeight / 2 ? "看试卷" :
        work.querySelector("form") ? "去答题" : "看结果";
    };
    window.addEventListener("scroll", setJumpText, { passive: true, signal: run.controller.signal });
    layout.append(preview, work);
    session.append(layout);
    run.viewer = window.IELTSViewer?.open(preview, paper, { review: Boolean(previous) });
    if (!run.viewer) preview.append(link("打开试卷", paper.pdf));
    const record = read(set);
    const indexes = previous?.indexes || (retry ? grading.reviewIndexes(set.questions, record.wrong) :
      set.questions.map((_, index) => index));
    const questions = indexes.map(index => set.questions[index]);
    if (questions.some(question => !question)) { warn("试卷已更新，请重新开始练习。"); return; }
    if (previous) { report(run, paper, work, questions, previous.answers, previous.retry); return; }
    knowledge?.setInProgress(set.id);
    const form = make("form", "ielts-form");
    const head = make("h3", "", questions.length ? retry ? "错题重练" : "答题卡" : "我的作答");
    const count = make("span", "ielts-meta");
    head.append(count);
    form.append(head);
    const inputs = [];
    if (questions.length) {
      if (questions.some(q => q.group)) form.append(make("p", "ielts-sub", "同组答案每格填一个，顺序不限。"));
      const update = () => { count.textContent = inputs.filter(i => i.value.trim()).length + " / " + inputs.length; };
      for (const q of questions) {
        const label = make("label", "ielts-field");
        label.append(make("span", "", q.number));
        const input = make("input");
        input.type = "text";
        input.maxLength = 160;
        input.autocomplete = "off";
        input.spellcheck = false;
        input.setAttribute("autocapitalize", "off");
        input.placeholder = q.group ? "同组，填一个答案" : "填写答案";
        input.dataset.number = q.number;
        input.oninput = update;
        inputs.push(input);
        label.append(input);
        form.append(label);
      }
      update();
    } else {
      const input = make("textarea");
      input.rows = 10;
      input.placeholder = set.skill === "writing" ? "写下你的英文作文" : "说完后，可以在这里记下你的回答";
      input.setAttribute("aria-label", input.placeholder);
      input.oninput = () => { count.textContent = (input.value.match(/\S+/g) || []).length + " 词"; };
      inputs.push(input);
      form.append(input);
    }
    const submit = make("button", "button button-primary", questions.length ? "交卷并核对答案" : "对照范例自评");
    submit.type = "submit";
    form.append(submit);
    work.append(form);
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (active !== run || owner() !== ownerId) return;
      const values = inputs.map(input => input.value.trim());
      const missing = values.filter(value => !value).length;
      if (questions.length && missing && !window.confirm("还有 " + missing + " 题未填写。空题将计入错题库，确定交卷吗？")) return;
      if (questions.length) {
        const result = grading.grade(questions, values);
        const rec = read(set);
        const wrong = new Set(rec.wrong);
        for (const row of result.rows) {
          if (row.correct) wrong.delete(row.number);
          else wrong.add(row.number);
        }
        const entry = { score: result.score, total: result.total, retry, time: Date.now() };
        save(set, { wrong: [...wrong], history: [...rec.history, entry].slice(-30), last: { indexes, answers: values, retry } });
      }
      run.audio?.pause();
      run.viewer?.review();
      report(run, paper, work, questions, values, retry);
    });
  }

  function report(run, paper, work, questions, values, retry) {
    knowledge?.setInProgress("");
    run.explanations = new Map();
    const result = grading.grade(questions, values);
    work.replaceChildren();
    const header = make("h3", "", result.total ? retry ? "重练结果" : "练习结果" : "对照自评");
    work.append(header);
    if (result.total) {
      const score = make("div", "ielts-score", result.score + " / " + result.total);
      score.append(make("span", "", "正确率 " + result.percent + "%"));
      work.append(score, make("p", "ielts-sub", (result.total === result.score ? "全部答对。" : "错题已标出。") + "本次只统计答对题数。"));
    } else {
      work.append(make("p", "ielts-sub", "写作和口语不自动打分。"), make("p", "ielts-essay", values[0] || "未填写"));
    }
    if (paper.answerUrl) work.append(link(result.total ? "查看官方答案" : "查看参考材料", paper.answerUrl + "#page=" + (paper.answerPage || 1)));
    const rows = result.rows.length ? result.rows : [{ number: "", answer: values[0] }];
    if (knowledge) work.append(knowledgeControls(run, paper, rows));
    for (const row of rows) {
      const block = make("div", "ielts-row");
      if (result.total) {
        const line = make("div", "ielts-check " + (row.correct ? "is-right" : "is-wrong"));
        line.append(make("b", "", "第 " + row.number + " 题"), make("span", "", row.correct ? "正确" : "错误"));
        block.append(line, make("div", "", "我的答案　" + (row.answer || "未作答")),
          make("div", "", "参考答案　" + row.key.slice(0, 2).join(" / ")));
      }
      const ask = button("小何讲解", () => explain(run, paper, row, block, ask), "ielts-link");
      block.append(ask);
      work.append(block);
    }
    const actions = make("div", "ielts-actions");
    if (result.total > result.score) actions.append(button("重练错题", () => start(run.set, true), "button button-primary"));
    actions.append(button("再做一遍", () => start(run.set)));
    work.append(actions);
    work.scrollTop = 0;
    if (window.innerWidth < 800) work.scrollIntoView({ block: "start" });
  }

  function knowledgeControls(run, paper, rows) {
    const container = make("div", "ielts-knowledge");
    const status = make("p", "ielts-sub");
    status.setAttribute("role", "status");
    const valid = () => active === run && ownerId === owner();
    const remove = button("移除本组资料", () => {
      if (!valid() || !window.confirm("从当前浏览器的小何知识库中移除这组片段吗？练习记录会保留。")) return;
      try {
        knowledge.remove(paper.id);
        remove.hidden = true;
        status.textContent = "本组片段已移除。";
      } catch { status.textContent = "移除失败，请检查登录状态和浏览器存储。"; }
    }, "ielts-link");
    remove.hidden = !knowledge.has(paper.id);
    const collect = button("收录到小何知识库", async () => {
      if (!valid()) return;
      const dialog = make("dialog", "ielts-note-dialog");
      dialog.setAttribute("aria-labelledby", "ielts-note-heading");
      const heading = make("h3", "", "选择要收录的片段");
      heading.id = "ielts-note-heading";
      const privacy = make("p", "ielts-sub", "片段按账号保存在当前浏览器。问小何时，相关片段会发送给模型。开启语义检索后，候选片段也可能用于计算向量。请检查内容，取消勾选不想收录的题。");
      const list = make("div", "ielts-note-list", "正在查找题目和原文…");
      list.setAttribute("role", "status");
      const actions = make("div", "ielts-actions");
      const cancel = button("取消", () => dialog.close());
      const confirm = make("button", "button button-primary", "确认收录");
      confirm.type = "button";
      confirm.disabled = true;
      actions.append(cancel, confirm);
      dialog.append(heading, privacy, list, actions);
      session.append(dialog);
      dialog.onclose = () => dialog.remove();
      dialog.showModal();
      try {
        const preview = await knowledge.preview(paper, rows.map(row => ({ number: row.number, key: row.key })),
          run.viewer, run.explanations, run.controller.signal);
        if (!valid() || !dialog.open) return;
        list.replaceChildren();
        if (!preview.items.length) {
          list.textContent = "暂未找到可收录的文字。等试卷加载完成，或先请小何讲解再试。";
          return;
        }
        const selected = new Set();
        preview.items.forEach((item, index) => {
          const label = make("label");
          const choice = make("input");
          choice.type = "checkbox";
          choice.checked = true;
          selected.add(index);
          choice.onchange = () => {
            if (choice.checked) selected.add(index);
            else selected.delete(index);
            confirm.disabled = !selected.size;
          };
          const content = make("span");
          content.append(make("strong", "", item.source));
          for (const part of item.parts) content.append(make("span", "", part.text));
          label.append(choice, content);
          list.append(label);
        });
        confirm.disabled = false;
        confirm.onclick = () => {
          if (!valid() || !selected.size) return;
          try {
            preview.save(selected);
            status.textContent = "已收录 " + selected.size + " 道题的片段。";
            remove.hidden = false;
          } catch { status.textContent = "保存失败，请重新打开收录窗口或检查存储空间。"; }
          dialog.close();
        };
      } catch { list.textContent = "无法整理片段，请重新打开试卷后再试。"; }
    });
    container.append(collect, remove, status);
    return container;
  }

  async function explain(run, paper, row, block, trigger) {
    trigger.disabled = true;
    const box = make("div", "ielts-tutor");
    block.append(box);
    const excerpt = make("textarea");
    excerpt.rows = 3;
    excerpt.maxLength = 760;
    excerpt.placeholder = "可以补充本题的题干、选项或录音稿线索";
    excerpt.setAttribute("aria-label", "本题材料");
    box.append(make("p", "ielts-sub", "只把本题信息、你的作答和下方片段发给小何。可先修改片段。"), excerpt);
    const status = make("p", "ielts-sub", "正在查找相关片段…");
    status.setAttribute("role", "status");
    const ask = button("发送给小何", async () => {
      const answer = row.answer || "未作答";
      const material = [labels[paper.skill] + " " + name(paper) + (row.number ? " 第 " + row.number + " 题" : ""),
        row.key ? "参考答案 " + row.key.slice(0, 2).join(" / ") : "主观题", "我的作答 " + answer.slice(0, 820),
        "相关材料 " + excerpt.value.slice(0, 760)].join("\n");
      ask.disabled = true;
      status.textContent = "小何正在讲解…";
      try {
        const answer = await window.XiaoHeIELTS.explain(material, run.controller.signal);
        if (active === run && ownerId === owner()) {
          run.explanations.set(String(row.number || ""), answer);
          status.textContent = answer;
          ask.textContent = "重新讲解";
        }
      } catch { status.textContent = "小何暂时无法回答，请稍后再试。"; }
      finally { ask.disabled = false; }
    }, "button button-secondary");
    ask.disabled = true;
    box.append(ask, status);
    try {
      const text = await Promise.race([run.viewer?.excerpt(row.number, row.key?.[0]),
        new Promise(resolve => setTimeout(() => resolve(""), 5000))]);
      if (text && !excerpt.value) excerpt.value = text.slice(0, 760);
    } catch { /* Scanned PDFs may have no selectable text. */ }
    status.textContent = row.answer?.length > 820 ? "仅发送作答开头的 820 个字符。" : "";
    ask.disabled = false;
    trigger.hidden = true;
  }

  function route() {
    const next = owner();
    if (next !== ownerId) {
      cleanup();
      $("list").replaceChildren();
      $("tabs").replaceChildren();
      ownerId = next;
      year = "";
      category = "listening";
      warn();
    }
    if (window.location.hash === "#ielts") {
      if (!active) catalogue();
    } else active?.audio?.pause();
  }
  $("year").onchange = () => { year = $("year").value; catalogue(); };
  $("import").onclick = async () => {
    try {
      const set = await files.openImport();
      if (!set || owner() !== ownerId) return;
      category = "imported";
      year = "";
      catalogue();
    } catch { warn("试卷导入失败，请检查文件和浏览器存储权限。"); }
  };
  window.addEventListener("hexin:ielts-focus", event => {
    const next = event.detail?.category;
    // A plan shortcut must never discard a paper already in progress.
    if (active || !Object.hasOwn(labels, next)) return;
    category = next;
    year = "";
  });
  window.addEventListener("hashchange", route);
  window.addEventListener("hexin:auth-changed", route);
  window.addEventListener("storage", event => {
    if (!event.key || event.key === "hexin-active-workspace:v1" || event.key.startsWith(resultKey)) route();
  });
  route();
})();
