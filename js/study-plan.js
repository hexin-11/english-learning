(function () {
  "use strict";

  // FSRS-6, default parameters and equations from the maintainers.
  // https://github.com/open-spaced-repetition/awesome-fsrs/wiki/The-Algorithm#fsrs-6
  const w = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001,
    1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729,
    0.5425, 0.0912, 0.0658, 0.1542];
  const factor = 0.9 ** (-1 / w[20]) - 1;
  const initialD = g => w[4] - Math.exp(w[5] * (g - 1)) + 1;
  const recall = (s, days) => (1 + factor * days / s) ** -w[20];
  const array = value => Array.isArray(value) ? value : [];
  const day = time => {
    const date = new Date(time);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
  };
  const midnight = (now, days) => {
    const next = new Date(now);
    next.setHours(0, 0, 0, 0);
    return next.setDate(next.getDate() + days);
  };
  const skills = { listening: /听力|聽力|listening|リスニング|듣기/i, reading: /阅读|閱讀|reading|読解|읽기/i,
    speaking: /口语|口語|speaking|スピーキング|말하기/i, writing: /写作|寫作|writing|作文|쓰기/i };

  function schedule(prior, grade, now) {
    if (![1, 2, 3, 4].includes(grade)) throw new Error("INVALID_REVIEW_GRADE");
    let stability = w[grade - 1], difficulty = initialD(grade);
    if (prior) {
      const { stability: s, difficulty: d } = prior;
      const elapsed = Math.max(0, day(now) - day(prior.last));
      const r = recall(s, elapsed);
      difficulty = w[7] * initialD(4) + (1 - w[7]) * (d - w[6] * (grade - 3) * (10 - d) / 9);
      if (!elapsed) {
        const change = Math.exp(w[17] * (grade - 3 + w[18])) * s ** -w[19];
        stability = s * (grade === 1 ? change : Math.max(1, change));
      } else if (grade === 1) {
        stability = Math.min(s, w[11] * d ** -w[12] * ((s + 1) ** w[13] - 1) * Math.exp(w[14] * (1 - r)));
      } else {
        const bonus = grade === 2 ? w[15] : grade === 4 ? w[16] : 1;
        stability = s * (1 + Math.exp(w[8]) * (11 - d) * s ** -w[9] * Math.expm1(w[10] * (1 - r)) * bonus);
      }
    }
    difficulty = Math.min(10, Math.max(1, difficulty));
    stability = Math.min(36500, Math.max(0.001, stability));
    // Target retention 90% means the interval equals stability in days.
    // Our learning step for a forgotten answer is ten minutes.
    const due = grade === 1 ? now + 600000 : midnight(now, Math.max(1, Math.round(stability)));
    return { created: prior?.created ?? now, last: now, due, grade, stability, difficulty };
  }

  function weaknesses(sets, records) {
    const counts = new Map();
    for (const { id, skill, questions } of sets) {
      if (!Object.hasOwn(skills, skill)) continue;
      const ids = new Set(array(questions).map(item => String(item.number)));
      const wrong = new Set(array(records[id]?.wrong).map(String).filter(value => ids.has(value)));
      if (wrong.size) counts.set(skill, (counts.get(skill) || 0) + wrong.size);
    }
    return [...counts].map(([skill, wrong]) => ({ skill, wrong }));
  }

  function untilExam(events, today) {
    let nearest = Infinity;
    for (const event of events) {
      // Do not mistake a reminder about preparation or registration for the exam.
      if (!event.examKey && !/^(雅思|ielts)$|(?:雅思|ielts).*(?:考试|机考|笔试|口试|纸笔|test day|exam)/i.test(event.title.trim())) continue;
      const distance = Date.parse(event.date + "T00:00:00Z") / 86400000 - today;
      if (distance >= 0) nearest = Math.min(nearest, distance);
    }
    return Number.isFinite(nearest) ? nearest : null;
  }

  // A replaced word at the same lesson index must not inherit its predecessor's
  // schedule. No answers, translations, user goals or chat text are persisted.
  function revision(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    return (hash >>> 0).toString(36);
  }

  function buildPlan({ lessons, sentences, learning, mistakes, events, goal, ielts, cards, now }) {
    const today = day(now);
    const examDays = untilExam(events, today);
    const target = Object.keys(skills).find(key => skills[key].test(goal));
    const weight = row => row.wrong * (row.skill === target ? 1.5 : 1);
    const ranked = [...ielts].sort((a, b) => weight(b) - weight(a));
    const focus = ranked[0]?.skill || target || (examDays !== null || /雅思|ielts/i.test(goal) ? "listening" : "vocabulary");
    const mastered = new Set(array(learning.mastered)), review = new Set(array(learning.review));
    const favorites = new Set(array(learning.favorites)), recent = new Set(array(learning.recentLessons));
    const errors = new Set([...array(mistakes.word), ...array(mistakes.sentence)]);
    const queue = [], fresh = [];
    let completed = 0, introduced = 0, weakWords = 0, weakSentences = 0, nextReview = null;
    function add(item, index, lesson, kind) {
      const english = String(item.english || "").trim(), chinese = String(item.chinese || "").trim();
      if (!english || !chinese) return;
      const id = lesson.id + ":" + (item._id || index);
      const ref = kind + ":" + id;
      const key = ref + ":" + revision(english + "\n" + chinese);
      const prior = cards[key];
      const weak = errors.has(ref) || (kind === "word" && review.has(id));
      if (weak || prior?.grade <= 2) {
        if (kind === "word") weakWords++;
        else weakSentences++;
      }
      if (!prior && !weak && (kind === "sentence" || mastered.has(id))) return;
      const card = { key, english, chinese, ipa: item.ipa, prior };
      if (!prior) {
        card.priority = (errors.has(ref) ? 8 : weak ? 4 : favorites.has(id) ? 2 : 0) + Number(recent.has(lesson.id));
        fresh.push(card);
        return;
      }
      if (day(prior.created) === today) introduced++;
      if (prior.due <= now) {
        card.recall = recall(prior.stability, Math.max(0, today - day(prior.last)));
        queue.push(card);
      } else {
        if (day(prior.last) === today && prior.grade !== 1) completed++;
        nextReview = Math.min(nextReview ?? Infinity, prior.due);
      }
    }
    for (const lesson of lessons) {
      array(lesson.words).forEach((item, index) => add(item, index, lesson, "word"));
      sentences(lesson).forEach((item, index) => add(item, index, lesson, "sentence"));
    }
    queue.sort((a, b) => a.recall - b.recall || a.prior.due - b.prior.due);
    fresh.sort((a, b) => b.priority - a.priority);
    // Do not refill the new-card allowance after every grade. Close to an exam
    // keep the workload light and leave time for the weakest IELTS section.
    const allowance = examDays !== null && examDays <= 7 ? 3 : /词汇|单词|vocab/i.test(goal) ? 12 : 8;
    const due = queue.length;
    const additions = fresh.slice(0, Math.max(0, allowance - introduced));
    queue.push(...additions);
    const summary = { date: new Date(today * 86400000).toISOString().slice(0, 10), due, newToday: additions.length,
      completed, remaining: queue.length, nextReview, weakWords, weakSentences, ielts: ranked, examDays, focus,
      recommendedMinutes: Math.ceil(queue.length / 3) + (focus === "vocabulary" ? 0 : 10) };
    return { queue, summary };
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { schedule, recall, buildPlan, weaknesses, day };
    return;
  }
  const root = document.getElementById("study-plan-root");
  if (!root) return;
  const key = "hexin-study-plan:v1", results = "hexin-ielts-results:v1";
  const learningKey = "hexin-english-learning:v1", spellingKey = "hexin-spelling-preferences:v1";
  const keys = [key, results, learningKey, spellingKey, "hexin-active-workspace:v1", "hexin-calendar-events:v1",
    "hexin-xiaohe-memory:v1", "hexin-lesson-edits:v1", "hexin-english-imported-lessons:v1"];
  const scoped = (name, id) => name + (id === "guest" ? ":guest" : "");
  function owner() {
    const id = window.AccountWorkspace?.currentOwner?.() || "guest";
    const auth = window.CloudAuth?.getState?.();
    return auth && (auth.signedIn ? auth.userId !== id : id !== "guest") ? "" : id;
  }
  function read(name) {
    try { return JSON.parse(localStorage.getItem(name) || "{}") || {}; }
    catch { return {}; }
  }
  function readCards(id) {
    const cards = JSON.parse(localStorage.getItem(scoped(key, id)) ?? "{}");
    if (!cards || typeof cards !== "object" || Array.isArray(cards) || !Object.values(cards).every(c =>
      c && [c.created, c.last, c.due].every(Number.isSafeInteger) && c.created <= c.last && c.due > c.last &&
      c.due < 8640000000000000 && c.created >= 0 && [1, 2, 3, 4].includes(c.grade) &&
      Number.isFinite(c.stability) && c.stability >= 0.001 && c.stability <= 36500 &&
      Number.isFinite(c.difficulty) && c.difficulty >= 1 && c.difficulty <= 10)) throw new Error("INVALID_PLAN");
    return cards;
  }

  let imported = { id: "", sets: [] };
  async function loadPapers() {
    const id = owner();
    if (!id || !Object.keys(read(results + ":local:" + id)).length) return;
    try {
      const sets = await window.IELTSPracticeStore.list();
      if (id !== owner()) return;
      imported = { id, sets: sets.map(({ id, skill, questions }) =>
        ({ id, skill, questions: array(questions).map(({ number }) => ({ number })) })) };
      render();
    } catch { /* The official papers and course reviews still work offline. */ }
  }
  function current() {
    const id = owner();
    if (!id) return null;
    const sets = [...array(window.IELTSPracticeSets), ...(imported.id === id ? imported.sets : [])];
    const records = { ...read(scoped(results, id)), ...read(results + ":local:" + id) };
    const cards = readCards(id);
    const plan = buildPlan({
      lessons: window.XiaoHeTools?.lessons?.() || window.EnglishLearningApp?.getLessons?.() || [],
      sentences: window.SpellingPracticeCore?.sentenceItems || (() => []),
      learning: read(learningKey), mistakes: read(spellingKey).mistakes || {},
      events: window.CalendarStore?.list?.() || [], goal: window.XiaoHeMemory?.read?.().goals?.[0]?.text || "",
      ielts: weaknesses(sets, records), cards, now: Date.now()
    });
    return { id, cards, ...plan };
  }

  const t = (zh, en, ko, ja) => ({ zh, en, ko, ja })[window.SiteI18n?.current?.()] || zh;
  const minutes = n => n + t(" 分钟", " min", "분", "分");
  const days = n => n + t(" 天", n === 1 ? " day" : " days", "일", "日");
  const closeText = () => t("关闭", "Close", "닫기", "閉じる");
  const done = () => t("本轮完成", "Round complete", "이번 복습 완료", "今回の復習が完了しました");
  const errorText = () => t("无法读写复习记录，请检查浏览器存储。", "Check browser storage to save your progress.",
    "브라우저 저장 공간을 확인하세요.", "ブラウザのストレージを確認してください。");
  function nextText(summary) {
    const time = summary.nextReview;
    if (!time) return "";
    const date = new Date(time);
    const format = day(time) === day(Date.now()) ? { hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" };
    return t("下次复习 ", "Next review ", "다음 복습 ", "次の復習 ") + date.toLocaleString(document.documentElement.lang, format);
  }
  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }
  function button(label, action, primary = false) {
    const node = el("button", primary ? "button button-primary" : "button button-secondary", label);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  }
  function row(name, description, action) {
    const block = el("div", "plan-row");
    const copy = el("div");
    copy.append(el("h3", "", name), el("p", "", description));
    block.append(copy);
    if (action) block.append(action);
    return block;
  }
  function practice(summary) {
    const names = { reading: t("阅读", "Reading", "읽기", "リーディング"), writing: t("写作", "Writing", "쓰기", "ライティング"),
      listening: t("听力", "Listening", "듣기", "リスニング"), speaking: t("口语", "Speaking", "말하기", "スピーキング") };
    const wrong = summary.ielts[0]?.wrong;
    const intro = wrong ? t("重练 " + wrong + " 道错题", "Revisit " + wrong + " mistakes", "오답 " + wrong + "개 복습", "誤答 " + wrong + " 問を復習") :
      t("练习一组官方样题", "Try an official sample", "공식 예제 풀기", "公式サンプルに挑戦");
    const action = el("a", "button button-secondary", wrong ? t("去错题库", "Mistakes", "오답 노트", "誤答集") :
      t("去练习", "Practice", "연습", "練習する"));
    action.href = "#ielts";
    action.addEventListener("click", () => window.dispatchEvent(new CustomEvent("hexin:ielts-focus",
      { detail: { category: wrong ? "wrong" : summary.focus } })));
    return row("IELTS " + names[summary.focus], intro + " · " + minutes(10), action);
  }

  const dialog = el("dialog", "plan-dialog");
  dialog.setAttribute("aria-labelledby", "plan-question");
  document.body.append(dialog);
  let reviewing = "", timer, activePlan;
  dialog.addEventListener("close", () => {
    reviewing = "";
    dialog.replaceChildren();
    root.querySelector("button")?.focus({ preventScroll: true });
  });

  function showCard(plan) {
    if (!plan || plan.id !== reviewing || owner() !== reviewing) return dialog.close();
    const { summary, queue } = plan;
    const card = queue[0];
    const top = el("div", "plan-top");
    const status = card ? t("剩余 ", "Remaining ", "남음 ", "残り ") + summary.remaining : nextText(summary);
    top.append(el("span", "", status), button(closeText(), () => dialog.close()));
    const prompt = el("h3", "", card?.english || done());
    prompt.id = "plan-question";
    prompt.tabIndex = -1;
    if (card) prompt.lang = "en";
    dialog.replaceChildren(top, prompt);
    if (!dialog.open) dialog.showModal();
    prompt.focus();
    if (!card) return;
    const answer = el("div", "plan-answer");
    const reveal = button(t("显示答案", "Show answer", "정답 보기", "答えを見る"), () => {
      answer.tabIndex = -1;
      if (card.ipa) answer.append(el("p", "", card.ipa));
      answer.append(el("p", "", card.chinese));
      const ratings = el("div", "plan-ratings");
      const now = Date.now();
      [t("忘了", "Again", "다시", "やり直し"), t("较难", "Hard", "어려움", "難しい"),
        t("记得", "Good", "기억남", "覚えた"), t("轻松", "Easy", "쉬움", "簡単")].forEach((label, index) => {
        const grade = index + 1;
        const gradeButton = button(label, () => gradeCard(card, grade), grade === 3);
        const preview = schedule(card.prior, grade, now);
        gradeButton.append(el("small", "", grade === 1 ? minutes(10) : days(day(preview.due) - day(now))));
        ratings.append(gradeButton);
      });
      reveal.replaceWith(answer, ratings);
      answer.focus();
    }, true);
    dialog.append(reveal);
  }
  function gradeCard(card, grade) {
    try {
      // Re-read before writing to avoid double-grading stale cards across tabs.
      const plan = current();
      if (!plan || plan.id !== reviewing) return dialog.close();
      const match = plan.queue.find(item => item.key === card.key);
      if (match && match.prior?.last === card.prior?.last) {
        plan.cards[card.key] = schedule(card.prior, grade, Date.now());
        localStorage.setItem(scoped(key, plan.id), JSON.stringify(plan.cards));
        if (plan.id !== "guest") window.dispatchEvent(new CustomEvent("hexin:data-changed", { detail: { key } }));
      }
      render();
      showCard(activePlan);
    } catch {
      if (!dialog.querySelector('[role="alert"]')) {
        const alert = el("p", "", errorText());
        alert.setAttribute("role", "alert");
        dialog.append(alert);
      }
    }
  }

  function render() {
    clearTimeout(timer);
    if (dialog.open && reviewing !== owner()) dialog.close();
    const title = el("h2", "", t("今日计划", "Today's plan", "오늘의 계획", "今日の計画"));
    title.id = "study-plan-title";
    const heading = el("div", "section-heading"), label = el("div");
    label.append(el("span", "eyebrow", "DAILY PLAN"), title);
    heading.append(label);
    root.replaceChildren(heading);
    activePlan = null;
    try { activePlan = current(); }
    catch {
      root.append(el("p", "", errorText()));
      root.hidden = false;
      return;
    }
    const summary = activePlan?.summary;
    root.hidden = !summary;
    if (root.hidden) return;
    const { remaining, due, completed, newToday, examDays, nextReview } = summary;
    const when = examDays === null ? "" : examDays === 0 ? t("今天考雅思", "IELTS today", "오늘 IELTS", "本日 IELTS") :
      t("距雅思 " + days(examDays), "IELTS in " + days(examDays), "IELTS까지 " + days(examDays), "IELTSまで" + days(examDays));
    heading.append(el("p", "", [when, summary.recommendedMinutes ? minutes(summary.recommendedMinutes) : ""].filter(Boolean).join(" · ")));
    const panel = el("div", "panel");
    if (remaining || nextReview) {
      const action = remaining ? button(t("开始复习", "Review", "복습 시작", "復習する"), () => {
        reviewing = activePlan.id;
        showCard(activePlan);
      }, true) : null;
      const counts = [t("已完成 ", "Done ", "완료 ", "完了 ") + completed];
      if (remaining) counts.push(t("到期 ", "Due ", "복습 ", "期日 ") + due, t("新卡 ", "New ", "새 카드 ", "新規 ") + newToday);
      if (nextReview) counts.push(nextText(summary));
      const name = remaining ? t("词句复习", "Words and sentences", "단어와 문장", "単語と文") : done();
      panel.append(row(name, counts.join(" · "), action));
    }
    if (summary.focus !== "vocabulary") panel.append(practice(summary));
    if (!panel.childElementCount) {
      const action = el("a", "button button-secondary", t("看课程", "Lessons", "수업", "レッスン"));
      action.href = "#lessons";
      panel.append(row(t("暂无待复习的词句", "No reviews due", "복습할 내용이 없어요", "復習する項目はありません"),
        t("学习新课，或把想复习的单词加入复习列表。", "Start a lesson or mark a word for review.",
          "새 수업을 시작하거나 복습할 단어를 선택하세요.", "レッスンを始めるか、復習する単語を選んでください。"), action));
    }
    root.append(panel);
    const now = Date.now();
    timer = setTimeout(render, Math.max(100, Math.min(nextReview ?? Infinity, midnight(now, 1)) - now + 50));
  }

  window.XiaoHeStudyPlan = Object.freeze({
    summary() {
      try { return current()?.summary ?? null; }
      catch { return null; }
    }
  });
  function refresh() {
    if (imported.id !== owner()) imported = { id: "", sets: [] };
    render();
    loadPapers();
  }
  for (const event of ["hexin:app-ready", "hexin:auth-changed", "hexin:ielts-results", "hexin:snapshot-restored", "hexin:public-lessons-updated"]) {
    window.addEventListener(event, refresh);
  }
  window.addEventListener("hexin:data-changed", event => {
    const changed = event.detail?.key;
    if (changed !== key && keys.includes(changed)) render();
  });
  window.addEventListener("hexin:calendar-changed", render);
  window.addEventListener("storage", event => {
    if (!event.key || keys.some(name => event.key.startsWith(name))) refresh();
  });
  window.addEventListener("hashchange", () => {
    if (dialog.open) dialog.close();
    if (!location.hash || location.hash === "#home") refresh();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
  refresh();
})();
