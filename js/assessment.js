(function () {
  "use strict";

  const STORAGE_KEY = "hexin-assessment-history:v1";
  const MODES = ["listening", "writing", "reading", "speaking", "grammar"];
  const LABELS = { listening: "听力", writing: "写作", reading: "阅读", speaking: "口语", grammar: "语法" };
  const QUESTIONS_PER_MODE = 5;
  let activeMode = "listening";
  let session = null;
  let recognition = null;

  const $ = (selector) => document.querySelector(selector);

  function normalize(value) {
    return String(value || "").toLocaleLowerCase("en").replace(/[’]/g, "'").replace(/[^a-z0-9' ]/g, " ").replace(/\s+/g, " ").trim();
  }

  function shuffle(items) {
    const result = [...items];
    for (let index = result.length - 1; index > 0; index -= 1) {
      const target = Math.floor(Math.random() * (index + 1));
      [result[index], result[target]] = [result[target], result[index]];
    }
    return result;
  }

  function readHistory() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      return Array.isArray(parsed) ? parsed.slice(0, 20) : [];
    } catch (_error) {
      return [];
    }
  }

  function writeHistory(history) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(history.slice(0, 20)));
      window.dispatchEvent(new CustomEvent("hexin:data-changed", { detail: { key: STORAGE_KEY } }));
    } catch (_error) {
      // Private mode may disable persistent storage; the current session still works.
    }
  }

  function lessonData() {
    return window.EnglishLearningApp?.getLessons?.() || [];
  }

  function buildSources() {
    const lessons = lessonData();
    const state = window.LearningStorage?.getState?.() || {};
    const words = lessons.flatMap((lesson) => (lesson.words || []).map((word, index) => ({
      ...word,
      id: `${lesson.id}:${word._id || index}`,
      lessonId: lesson.id,
      lessonTitle: lesson.title
    })));
    const sentences = lessons.flatMap((lesson) => (lesson.sentences || []).map((sentence, index) => ({
      ...sentence,
      id: `${lesson.id}:sentence:${index}`,
      lessonId: lesson.id,
      lessonTitle: lesson.title
    }))).filter((sentence) => sentence.english && sentence.chinese);
    const favoriteIds = new Set(state.favorites || []);
    const favoriteWords = words.filter((word) => favoriteIds.has(word.id)).map((word) => ({ ...word, assessmentPriority: true }));
    const dictionaryWords = (state.dictionaryFavorites || []).map((word) => ({ ...word, lessonTitle: "在线词典收藏", assessmentPriority: true }));
    const prioritizedWords = [...favoriteWords, ...dictionaryWords, ...shuffle(words.filter((word) => !favoriteIds.has(word.id)))];
    return { lessons, words: prioritizedWords, sentences };
  }

  function choices(correct, alternatives) {
    const unique = [...new Set(alternatives.filter(Boolean).filter((value) => value !== correct))];
    return shuffle([correct, ...shuffle(unique).slice(0, 3)]);
  }

  function grammarQuestion(sentence, sources) {
    const tokens = String(sentence.english).match(/[A-Za-z]+(?:['’][A-Za-z]+)?/g) || [];
    const candidates = tokens.filter((token) => token.length > 2 && !/^(the|and|but|for|with|this|that|from)$/i.test(token));
    const answer = candidates[Math.floor(Math.random() * candidates.length)] || tokens[0] || "";
    const blank = sentence.english.replace(new RegExp(`\\b${answer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"), "_____");
    const distractors = sources.words.map((word) => String(word.english).split(/\s+/)[0]).filter((word) => /^[A-Za-z]+$/.test(word));
    return {
      type: "choice",
      prompt: blank,
      instruction: "选择最适合填入空格的词",
      answer,
      choices: choices(answer, distractors),
      source: sentence.lessonTitle,
      explanation: `完整句子：${sentence.english}（${sentence.chinese}）`
    };
  }

  function makeQuestions(mode, sources) {
    const words = sources.words.filter((word) => word.english && word.chinese);
    const weightedWords = [...shuffle(words.filter((word) => word.assessmentPriority)), ...shuffle(words.filter((word) => !word.assessmentPriority))];
    const sentences = sources.sentences;
    if (mode === "listening") return weightedWords.slice(0, QUESTIONS_PER_MODE).map((word) => ({
      type: "choice", prompt: word.english, hiddenPrompt: true, instruction: "点击播放，只根据发音选择正确中文", answer: word.chinese,
      choices: choices(word.chinese, words.map((item) => item.chinese)), source: word.lessonTitle, speech: word.english,
      explanation: `${word.english} ${word.ipa || ""}：${word.chinese}`
    }));
    if (mode === "reading") return shuffle(sentences).slice(0, QUESTIONS_PER_MODE).map((sentence) => ({
      type: "choice", prompt: sentence.english, instruction: "阅读句子并选择最准确的中文翻译", answer: sentence.chinese,
      choices: choices(sentence.chinese, sentences.map((item) => item.chinese)), source: sentence.lessonTitle,
      explanation: sentence.chinese
    }));
    if (mode === "grammar") return shuffle(sentences).slice(0, QUESTIONS_PER_MODE).map((sentence) => grammarQuestion(sentence, sources));
    if (mode === "writing") return shuffle(sentences).slice(0, QUESTIONS_PER_MODE).map((sentence) => ({
      type: "writing", prompt: sentence.chinese, instruction: "把下面的中文写成自然、完整的英文", answer: sentence.english,
      source: sentence.lessonTitle, explanation: `参考答案：${sentence.english}`
    }));
    return shuffle(sentences).slice(0, QUESTIONS_PER_MODE).map((sentence) => ({
      type: "speaking", prompt: sentence.english, translation: sentence.chinese, instruction: "朗读下面的句子，尽量做到准确、完整",
      answer: sentence.english, source: sentence.lessonTitle, speech: sentence.english,
      explanation: `目标句：${sentence.english}`
    }));
  }

  function newSession() {
    const sources = buildSources();
    session = { id: `assessment-${Date.now()}`, sources, questions: {}, indices: {}, results: {}, completed: new Set() };
    MODES.forEach((mode) => {
      session.questions[mode] = makeQuestions(mode, sources);
      session.indices[mode] = 0;
      session.results[mode] = [];
    });
    $("#assessment-source-summary").textContent = `${sources.lessons.length} 节个人课程 · ${sources.words.length} 个词条 · ${sources.sentences.length} 个学习句子`;
    renderAll();
  }

  function currentQuestion() {
    return session?.questions?.[activeMode]?.[session.indices[activeMode]] || null;
  }

  function scoreText(expected, actual) {
    const target = normalize(expected).split(" ").filter(Boolean);
    const supplied = normalize(actual).split(" ").filter(Boolean);
    if (!supplied.length) return 0;
    const targetSet = new Set(target);
    const suppliedSet = new Set(supplied);
    const matched = target.filter((word) => suppliedSet.has(word)).length;
    const precision = supplied.filter((word) => targetSet.has(word)).length / supplied.length;
    const recall = matched / Math.max(1, target.length);
    const lengthScore = Math.min(target.length, supplied.length) / Math.max(target.length, supplied.length);
    return Math.round((precision * 0.35 + recall * 0.45 + lengthScore * 0.2) * 100);
  }

  function renderQuestion() {
    const question = currentQuestion();
    const questions = session.questions[activeMode];
    const index = session.indices[activeMode];
    const questionBox = $("#assessment-question");
    const answerBox = $("#assessment-answer");
    $("#assessment-progress").textContent = question ? `第 ${index + 1} / ${questions.length} 题` : "本项已完成";
    $("#assessment-progress-fill").style.width = `${questions.length ? (index / questions.length) * 100 : 100}%`;
    $("#assessment-question-source").textContent = question?.source || "";
    $("#assessment-feedback").hidden = true;
    $("#assessment-submit").hidden = !question;
    $("#assessment-next").hidden = true;
    $("#assessment-skip").hidden = !question;
    if (!question) {
      const hasQuestions = questions.length > 0;
      questionBox.innerHTML = hasQuestions
        ? `<div class="assessment-complete"><strong>${LABELS[activeMode]}测试完成</strong><p>本项得分 ${modeScore(activeMode)} 分。可以切换到其他项目继续测试。</p></div>`
        : `<div class="assessment-complete"><strong>暂时无法生成${LABELS[activeMode]}题</strong><p>请先在当前账号添加含有单词和中英句子的课程，或收藏一些词汇。</p></div>`;
      answerBox.replaceChildren();
      if (hasQuestions) completeMode(activeMode);
      return;
    }
    questionBox.innerHTML = `<span class="assessment-instruction">${question.instruction}</span>
      ${question.hiddenPrompt ? "" : `<h2>${question.prompt}</h2>`}
      ${question.translation ? `<p>${question.translation}</p>` : ""}
      ${question.speech ? `<button class="assessment-listen" type="button" data-assessment-speak="${question.speech.replaceAll('"', '&quot;')}"><span aria-hidden="true">◖))</span> 播放题目</button>` : ""}`;
    if (question.type === "choice") {
      answerBox.innerHTML = `<div class="assessment-options">${question.choices.map((choice, choiceIndex) => `<label><input type="radio" name="assessment-choice" value="${choice.replaceAll('"', '&quot;')}"><span><b>${String.fromCharCode(65 + choiceIndex)}</b>${choice}</span></label>`).join("")}</div>`;
    } else if (question.type === "speaking") {
      answerBox.innerHTML = `<div class="assessment-speaking-controls"><button class="button button-secondary" id="assessment-record" type="button">开始录音</button><span id="assessment-record-status">也可以在下方手动输入你说出的内容</span></div><textarea id="assessment-text-answer" rows="4" placeholder="语音识别结果会显示在这里"></textarea>`;
    } else {
      answerBox.innerHTML = `<textarea id="assessment-text-answer" rows="6" placeholder="在这里写下你的英文答案" spellcheck="true"></textarea>`;
    }
  }

  function modeScore(mode) {
    const results = session?.results?.[mode] || [];
    return results.length ? Math.round(results.reduce((sum, result) => sum + result.score, 0) / results.length) : 0;
  }

  function overallScore() {
    const completed = MODES.filter((mode) => session?.completed?.has(mode));
    return completed.length ? Math.round(completed.reduce((sum, mode) => sum + modeScore(mode), 0) / completed.length) : null;
  }

  function renderReport() {
    $("#assessment-skill-list").innerHTML = MODES.map((mode) => {
      const score = session?.results?.[mode]?.length ? modeScore(mode) : null;
      return `<div><span>${LABELS[mode]}</span><span class="assessment-skill-meter"><i style="width:${score ?? 0}%"></i></span><strong>${score === null ? "--" : score}</strong></div>`;
    }).join("");
    $("#assessment-overall-score").textContent = overallScore() ?? "--";
    const history = readHistory();
    $("#assessment-history-list").innerHTML = history.length ? history.slice(0, 4).map((item) => `<article><span>${new Date(item.date).toLocaleDateString("zh-CN")}</span><strong>${item.overall} 分</strong><small>${Object.entries(item.scores).map(([mode, score]) => `${LABELS[mode]} ${score}`).join(" · ")}${item.mistakes?.length ? ` · 待复习 ${item.mistakes.length}` : ""}</small></article>`).join("") : "<p>完成题目后会记录在这里。</p>";
  }

  function completeMode(mode) {
    if (session.completed.has(mode)) return;
    session.completed.add(mode);
    const scores = Object.fromEntries([...session.completed].map((item) => [item, modeScore(item)]));
    const overall = Math.round(Object.values(scores).reduce((sum, score) => sum + score, 0) / Object.keys(scores).length);
    const previous = readHistory().filter((item) => item.id !== session.id);
    const mistakes = MODES.flatMap((item) => (session.results[item] || [])
      .filter((result) => result.score < 60)
      .map((result) => ({ mode: item, prompt: result.prompt, answer: result.answer, actual: result.actual }))
    ).slice(0, 30);
    writeHistory([{ id: session.id, date: new Date().toISOString(), scores, overall, mistakes }, ...previous]);
    renderReport();
  }

  function submitAnswer(skipped = false) {
    const question = currentQuestion();
    if (!question) return;
    let actual = "";
    if (question.type === "choice") actual = document.querySelector('input[name="assessment-choice"]:checked')?.value || "";
    else actual = $("#assessment-text-answer")?.value || "";
    if (!actual && !skipped) {
      const feedback = $("#assessment-feedback");
      feedback.hidden = false;
      feedback.dataset.state = "warning";
      feedback.innerHTML = "请先选择或输入答案。";
      return;
    }
    const score = skipped ? 0 : question.type === "choice" ? (normalize(actual) === normalize(question.answer) ? 100 : 0) : scoreText(question.answer, actual);
    session.results[activeMode].push({ score, prompt: question.prompt, answer: question.answer, actual });
    const feedback = $("#assessment-feedback");
    feedback.hidden = false;
    feedback.dataset.state = score >= 70 ? "correct" : "wrong";
    feedback.innerHTML = `<strong>${score >= 85 ? "表现很好" : score >= 60 ? "基本正确" : "还需要复习"} · ${score} 分</strong><p>${question.explanation}</p>`;
    $("#assessment-submit").hidden = true;
    $("#assessment-skip").hidden = true;
    $("#assessment-next").hidden = false;
    renderReport();
  }

  function nextQuestion() {
    session.indices[activeMode] += 1;
    renderQuestion();
  }

  function switchMode(mode) {
    activeMode = MODES.includes(mode) ? mode : "listening";
    document.querySelectorAll("[data-assessment-mode]").forEach((button) => button.setAttribute("aria-selected", String(button.dataset.assessmentMode === activeMode)));
    renderQuestion();
  }

  function startRecognition() {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const status = $("#assessment-record-status");
    if (!Recognition) {
      status.textContent = "当前浏览器不支持语音识别，请使用 Chrome/Edge 或手动输入。";
      return;
    }
    recognition?.abort?.();
    recognition = new Recognition();
    recognition.lang = window.LearningStorage?.getState?.().settings?.accent || "en-US";
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.onstart = () => { status.textContent = "正在听，请朗读句子…"; $("#assessment-record").textContent = "正在录音"; };
    recognition.onresult = (event) => {
      const transcript = [...event.results].map((result) => result[0].transcript).join(" ");
      $("#assessment-text-answer").value = transcript;
      status.textContent = `识别到：${transcript}`;
    };
    recognition.onerror = (event) => { status.textContent = event.error === "not-allowed" ? "麦克风权限未开启，请在浏览器设置中允许。" : "没有识别清楚，请再试一次。"; };
    recognition.onend = () => { $("#assessment-record").textContent = "重新录音"; };
    recognition.start();
  }

  function renderAll() {
    renderQuestion();
    renderReport();
  }

  function activate() {
    if (!session) newSession();
  }

  function init() {
    $("#assessment-new")?.addEventListener("click", newSession);
    $("#assessment-submit")?.addEventListener("click", () => submitAnswer(false));
    $("#assessment-skip")?.addEventListener("click", () => submitAnswer(true));
    $("#assessment-next")?.addEventListener("click", nextQuestion);
    document.querySelectorAll("[data-assessment-mode]").forEach((button) => button.addEventListener("click", () => switchMode(button.dataset.assessmentMode)));
    $("#assessment-view")?.addEventListener("click", (event) => {
      const speak = event.target.closest("[data-assessment-speak]");
      if (speak) window.SpeechController?.speak?.(speak.dataset.assessmentSpeak);
      if (event.target.closest("#assessment-record")) startRecognition();
    });
    window.addEventListener("hexin:auth-changed", () => { session = null; if (location.hash === "#assessment") activate(); });
  }

  function stopRecognition() {
    recognition?.abort?.();
  }

  window.AssessmentController = Object.freeze({ init, activate, newSession, scoreText, stopRecognition });
  document.addEventListener("DOMContentLoaded", init);
})();
