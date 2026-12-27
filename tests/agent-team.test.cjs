const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { page } = require("./agent-retrieval.test.cjs");

const simple = "协作学习：请讲解一般过去时，再出两道填空题，先不给答案。";
const practice = "1. She ___ (walk) yesterday.\n2. He ___ (run) last night.";
const answers = { teacher: "表示过去发生的动作。", practice, reviewer: "OK" };

function site(reply = (role) => answers[role], clock) {
  const calls = [];
  const bids = [];
  const w = page("https://worker.test", async (url, { body }) => {
    assert.equal(url, "https://worker.test/api/chat/stream");
    const data = JSON.parse(body);
    // The regression fixtures below count authoring/review calls. Feed them
    // a consensus plan. The negotiation suite also measures every bid.
    if (data.message.startsWith("小何分工 BID\n")) {
      bids.push(data);
      const job = data.message.match(/任务只选 (teacher|practice)/)[1];
      return new Response(JSON.stringify({ type: "done", provider: "local-qwen",
        reply: "BID " + job + " " + job + " 85 先完成此项", toolCalls: [] }) + "\n");
    }
    calls.push(data);
    const result = await reply(data.teamRole, data, calls.length);
    const done = { type: "done", provider: "local-qwen", toolCalls: [],
      ...(typeof result === "string" ? { reply: result } : result) };
    return new Response(JSON.stringify({ type: "delta", text: "unpublished" }) + "\n" + JSON.stringify(done) + "\n");
  }, clock);
  const plan = (message) => w.XiaoHeTeam.plan(message, w.XiaoHeTools);
  const start = (message, history = []) => w.newToolTask(message, history, null);
  const run = (task, signal) => w.runToolTask(task, null, { signal,
    onTools: () => assert.fail("Specialist cannot ask for tools"),
    onDelta: () => assert.fail("A draft was streamed to the user") });
  return { w, calls, bids, start, plan, run };
}

// Run identical fixtures with and without the browser's vocabulary exercise.
// Token estimates cover only the actual user messages and history sent by
// the browser. No simulated elapsed time or provider billing is inferred.
async function exerciseCost() {
  const words = [{ english: "green", chinese: "绿色" }, { english: "red", chinese: "红色" }];
  const scenarios = [
    ["用第1课的两个单词出两道填空题。", []],
    ["根据第1课的错词出两道填空题，先不给答案。", []],
    ["讲解第1课的单词，再出两道填空题。", ["teacher", "reviewer"]]
  ];
  const measurements = [];
  for (const optimized of [false, true]) {
    const group = site((role) => ({
      teacher: "green 表示绿色，red 表示红色。",
      practice: "1. （　） 绿色\n2. （　） 红色\n参考答案：green、red",
      reviewer: "OK"
    })[role]);
    const { w, calls } = group;
    if (!optimized) w.XiaoHeTeam = { ...w.XiaoHeTeam, vocabularyPractice: () => "" };
    w.ENGLISH_LESSONS[0].words = words;
    w.localStorage.setItem("hexin-spelling-preferences:v1", JSON.stringify({ mistakes: {
      word: ["word:a:0", "word:a:1", "word:c:0"]
    } }));
    for (const [question, expected] of scenarios) {
      const task = group.start(question);
      const before = calls.length;
      const response = await group.run(task);
      assert.deepEqual(calls.slice(before).map((call) => call.teamRole),
        optimized ? expected : [...group.plan(question).roles], question);
      assert.equal(task.trace.length, 1);
      assert.match(response.reply, /1\. （　） 绿色\n2\. （　） 红色/);
      assert.doesNotMatch(response.reply, /yesterday/);
      if (question.includes("不给答案")) assert.doesNotMatch(response.reply, /green|red|答案/);
      else assert.match(response.reply, /green、red/);
      if (optimized && !expected.length) assert.equal(response.provider, "browser");
      if (optimized && expected.length) {
        assert.match(JSON.stringify(calls.at(-1).history), /PRACTICE.*绿色/);
        assert.equal(task.team.completed[1].provider, "browser");
      }
    }
    const all = [...calls, ...group.bids];
    measurements.push({ calls: all.length, estimatedInputTokens: all.reduce((sum, call) =>
      sum + w.XiaoHeContext.estimateTokens(call.message) + w.XiaoHeContext.estimateTokens(call.history), 0) });
  }
  assert.deepEqual(measurements.map((m) => m.calls), [13, 4]);
  assert.ok(measurements[1].estimatedInputTokens < measurements[0].estimatedInputTokens);
  console.log("Three vocabulary tasks including bids, model-only vs browser-assisted:", measurements);

  const guarded = site();
  const partial = site((role) => role === "teacher" ? "green 绿色\nThe grass is green." :
    "PRACTICE: 1. （　） 蓝色\n2. （　） 紫色");
  partial.w.ENGLISH_LESSONS[0].words = words;
  const checked = await partial.run(partial.start("讲解第1课的两个单词，再出两道填空题，先不要答案。"));
  assert.match(checked.reply, /red 表示红色/);
  assert.match(checked.reply, /1\. （　） 绿色\n2\. （　） 红色/);
  assert.doesNotMatch(checked.reply, /蓝色|紫色|参考答案/);
  const direct = scenarios[0][0];
  for (const [question, entries] of [
    ["用第1课的两个单词出两道填空题，请用新句子。", words],
    ["用第1课的两个单词出两道填空题，保留首字母。", words],
    ["用第1课和第3课的单词出两道填空题。", words],
    ["用第1课的单词出三道填空题。", words],
    [direct, [words[0], words[0]]],
    [direct, [words[0], { english: "verdant", chinese: "绿色" }]],
    [direct, [words[0], { english: "red", chinese: "红色 red" }]]
  ]) {
    guarded.w.ENGLISH_LESSONS[0].words = entries;
    const before = guarded.calls.length;
    await guarded.run(guarded.start(question));
    assert.deepEqual(guarded.calls.slice(before).map((item) => item.teamRole), ["practice", "reviewer"], question);
  }

  const interrupted = site((role, _body, n) => {
    if (n === 2) throw new Error("offline");
    return answers[role];
  });
  interrupted.w.ENGLISH_LESSONS[0].words = words;
  const mixed = interrupted.start(scenarios[2][0]);
  await assert.rejects(interrupted.run(mixed), /offline/);
  const pending = interrupted.w.loadPendingTask();
  assert.equal(pending.team.completed[1].provider, "browser");
  const resumed = await interrupted.run(pending);
  assert.deepEqual(interrupted.calls.map((item) => item.teamRole), ["teacher", "reviewer", "reviewer"]);
  assert.match(resumed.reply, /green、red/);
}

async function test() {
  await exerciseCost();
  const { w, plan } = site();
  const prompts = fs.readFileSync(path.join(__dirname, "../js/agent.js"), "utf8").matchAll(/teamPrompt: "([^"]+)"/g);
  const examples = Array.from(prompts, (m) => m[1]);
  assert.equal(examples.length, 4);
  for (const message of examples) {
    assert.deepEqual([...plan(message).roles], ["teacher", "practice", "reviewer"]);
    assert.ok(plan(message).hideKey, message);
  }
  for (const message of ["翻译这个单词", "请解释语法", "第2课有哪些单词", "请讲解过去时，不要出题", "讲解这道练习题",
    "请翻译“讲解再出题”", "讲解第1课并出题，然后收藏 hello", "协作学习：删除第1课并出题",
    "协作学习：把第一课导出成 PDF", "讲解第1到3课并出题", "不用协作，讲解再出题"]) {
    assert.equal(plan(message), null, message);
  }
  assert.equal(w.newToolTask(simple, [], { data: "image" }).team, undefined);
  assert.deepEqual([...plan("协作：检查语法，不用出题").roles], ["teacher", "reviewer"]);
  assert.deepEqual([...plan("结合第 3 课讲解语法，再出 3 道练习").roles], ["teacher", "practice", "reviewer"]);
  assert.deepEqual([...plan("用我的错词出三道题").roles], ["practice", "reviewer"]);
  assert.deepEqual([...plan("协作：不要讲解，出三道题").roles], ["practice", "reviewer"]);
  const both = ["teacher", "practice", "reviewer"];
  const teacher = ["teacher", "reviewer"];
  const practiceOnly = ["practice", "reviewer"];
  for (const [message, roles, count] of [
    ["协作学习：讲解过去时，给我两道填空题，先不要答案", both, 2],
    ["讲解第3课，再来三道题", both, 3],
    ["用第3课的错词给我两道填空题", practiceOnly, 2],
    ["协作：不要讲解，只给我两道题", practiceOnly, 2],
    ["协作：讲解这道练习题，再出两道类似的填空题", both, 2],
    ["协作：不要出选择题，只出两道填空题", practiceOnly, 2],
    ["协作：讲解这道练习题，不要再出题", teacher, 0],
    ["协作：不用讲解，来两道练习题", practiceOnly, 2],
    ["协作：不要给我两道练习题，只解释一下过去时", teacher, 0],
    ["协作：用第3课的单词出两道英语填空题", practiceOnly, 2],
    ["Team study: Explain this exercise, then give me two more exercises.", both, 2],
    ["Team study: Explain the past and give me two fill-in-the-blank questions without the answers.", both, 2],
    ["Team study: Just give me two questions. Don't explain.", practiceOnly, 2],
    ["Team study: No multiple-choice questions, just give me two fill-in-the-blank exercises.", practiceOnly, 2],
    ["Team study: Don't explain. Quiz me on my mistakes.", practiceOnly, 0],
    ["Team study: Explain this question, don't give me another one.", teacher, 0],
  ]) {
    const choice = plan(message);
    assert.deepEqual([...(choice?.roles || [])], roles, message);
    assert.equal(choice.count, count, message);
  }
  assert.equal(plan("协作：不要出填空题，只给我两道选择题。").fill, false);
  assert.ok(plan("讲解过去时，给我两道题，题型用填空。").fill);
  assert.equal(plan("Team study: Quiz me on lesson 3, with two fill-in-the-blank questions.").count, 2);
  assert.equal(plan("Team study: Explain these two questions and give me three more exercises.").count, 3);
  for (const message of [
    "请讲解这两道练习题。", "请讲解过去时，不要给我两道练习题。", "讲解过去时，先别再出两道类似的题。",
    "讲解过去时，给我两道题，算了不要出题。", "请解释“给我两道题”这句话。", "讲解第3课，给我两道题，再删除第2课。",
    "Explain these two exercises.", "Explain the tense, don't give me two practice questions."
  ]) assert.equal(plan(message), null, message);

  const handoff = site();
  const legacy = handoff.start("协作学习：不要讲解，只给我两道填空题，不要答案。");
  legacy.team = { version: 1, completed: [{ role: "teacher", reply: "UNREQUESTED" }] };
  const retried = await handoff.run(legacy);
  assert.deepEqual(handoff.calls.map((input) => input.teamRole), practiceOnly);
  assert.doesNotMatch(JSON.stringify(handoff.calls), /UNREQUESTED/);
  assert.match(handoff.calls[0].message, /题数必须是2/);
  assert.equal(retried.reply.match(/（　）/g)?.length, 2);
  assert.doesNotMatch(retried.reply, /UNREQUESTED|答案/);
  const existing = site();
  const teacherOnly = existing.start("Explain these two exercises.");
  teacherOnly.team = { version: 1, completed: [{ role: "teacher", reply: "A saved explanation." },
    { role: "practice", reply: "UNREQUESTED" }] };
  const explanation = await existing.run(teacherOnly);
  assert.deepEqual(existing.calls.map((input) => input.teamRole), ["reviewer"]);
  assert.equal(explanation.reply, "A saved explanation.");
  assert.doesNotMatch(JSON.stringify(existing.calls), /UNREQUESTED|题数必须/);
  assert.deepEqual(plan("先讲解第三课和第3课再出题").calls.map((c) => c.args.lesson).join(), "3");
  for (const message of ["协作学习：别参考我的错词，给我出两道单选题",
    "协作学习：不要读取我的拼写错误，给我出两道单选题", "不需要用我的错词，教我一般过去时并出两道填空题",
    "Team study: Explain the past tense but don't use any misspelled words, then quiz me.",
    "不想看第3课，讲解过去时再出题", "不要调用工具，讲解语法再出题"]) {
    assert.equal(plan(message).calls.length, 0, message);
    assert.ok(plan(message).roles.includes("practice"), message);
  }

  const lesson = site((role) => ({
    teacher: "单词讲解初稿", practice: practice + "\n**参考答案：** walked, ran",
    reviewer: "TEACHER: delicious 表示美味的。\nPRACTICE: " + practice + "（答案：ran）"
  })[role]);
  lesson.w.XiaoHeMemory.remember("facts", "PRIVATE_MEMORY");
  lesson.w.LearningStorage = { getState: () => ({ dictionaryFavorites: [{ english: "PRIVATE_FAVORITE" }] }) };
  lesson.w.localStorage.setItem("hexin-spelling-preferences:v1", JSON.stringify({ mistakes: { word: ["word:a:0"] } }));
  const task = lesson.start("结合错词和第3课讲解，再出两道填空题，别给答案。",
    [{ role: "user", content: "PRIVATE_HISTORY" }]);
  lesson.w.ENGLISH_LESSONS[2].words[0].english = "last night";
  const result = await lesson.run(task);
  assert.equal(result.provider, "local-qwen");
  assert.match(result.reply, /delicious 表示美味的/);
  assert.equal(result.reply.match(/（　）/g).length, 2);
  assert.doesNotMatch(result.reply, /答案|初稿|TEACHER|PRACTICE|unpublished/);
  assert.deepEqual(lesson.calls.map((input) => input.teamRole), ["teacher", "practice", "reviewer"]);
  for (const input of lesson.calls) {
    assert.equal(input.finalOnly, true);
    assert.deepEqual(input.trace, []);
    assert.deepEqual(input.context, {});
    assert.match(JSON.stringify(input.history), /delicious/);
    assert.match(JSON.stringify(input.history), /last night/);
    assert.doesNotMatch(JSON.stringify(input), /PRIVATE|航班|word:a:0|walked|ran\b/);
  }
  assert.doesNotMatch(JSON.stringify(lesson.calls[0]), /单词讲解初稿/);
  assert.match(JSON.stringify(lesson.calls[1]), /单词讲解初稿/);
  assert.match(JSON.stringify(lesson.calls[2]), /She/);

  // The question count must not include numbered solutions. When the learner
  // wants to try first, neither a draft nor a revision may reveal the key.
  const one = "1. She ____ (go) to class.";
  const two = "2. We ____ (buy) milk.";
  const numberedKey = one + "\n" + two + "\n**参考答案：**\n1. went\n2. bought";
  const tryFirst = "协作学习：出两道填空题，先不给答案。";
  for (const text of [
    one + " 答案：went\n" + two + " Answer: bought",
    one + " 答案是went\n" + two + " 答案为bought",
    one + "\n答案：went\n" + two + "\n答案：bought",
    one + "\n**Answer:** went\nExplanation: past tense\n" + two + "\nAnswer: bought",
    one + "\n" + two + "\n正确答案如下：\n1. went\n2. bought",
    one + "\n" + two + "\n## Answer key\n1) went\n2) bought",
    one + "【答案】went\n" + two + "（答案：bought）",
    numberedKey
  ]) {
    const exercise = site((role) => role === "practice" ? text : "OK");
    const result = await exercise.run(exercise.start(tryFirst));
    assert.match(result.reply, /1\. She （　） \(go\) to class\./, text);
    assert.match(result.reply, /2\. We （　） \(buy\) milk\./, text);
    assert.doesNotMatch(result.reply, /went|bought|答案|Answer|Explanation|格式/);
    assert.doesNotMatch(JSON.stringify(exercise.calls[1].history), /went|bought|past tense/);
    assert.doesNotMatch(exercise.calls[1].message, /没有通过格式检查/);
  }
  for (const instruction of ["附上答案", "附上答案，不用解析", "只给答案不要解析", "不用解析只给答案"]) {
    const withKey = site((role) => role === "practice" ? numberedKey : "OK");
    const result = await withKey.run(withKey.start("协作学习：出两道填空题，" + instruction));
    assert.match(result.reply, /1\. went\n2\. bought/);
    assert.doesNotMatch(withKey.calls[1].message, /不要透露练习题|没有通过格式检查/);
  }
  const explain = site((role) => role === "teacher" ? "解析：动词用过去式。" : answers[role]);
  assert.match((await explain.run(explain.start(simple))).reply, /动词用过去式/);
  const show = plan("协作：出两道填空题并附上答案");
  const key = "\n参考答案：\n1. (went)\n2. (bought)";
  assert.ok(w.XiaoHeTeam.prepareDraft(show, one + "\n" + two + key, "practice", []).endsWith(key));
  const revision = site((role) => role === "practice" ? practice :
    "PRACTICE: " + one + " 答案：went\n" + two + " Answer: bought");
  const revised = await revision.run(revision.start("协作学习：出两道填空题，答案先别给。"));
  assert.match(revised.reply, /class/);
  assert.doesNotMatch(revised.reply, /went|bought/);
  const vocabulary = site((role) => role === "practice" ?
    "1. Choose the correct answer: She ____ (go) home.\n2. Can you ____ (answer) this question?" : "OK");
  assert.match((await vocabulary.run(vocabulary.start(tryFirst))).reply, /correct answer: She （　） \(go\) home\.\n2\. Can you （　） \(answer\)/);
  assert.match(w.XiaoHeTeam.prepareDraft(plan(tryFirst), "The answer is ____ (simple).", "practice", []),
    /The answer is （　） \(simple\)/);

  const missing = site();
  assert.match((await missing.run(missing.start("讲解第99课并出题"))).reply, /没有找到/);
  assert.match((await missing.run(missing.start("根据错词出题"))).reply, /没有找到/);
  assert.equal(missing.calls.length, 0);

  // A request for one lesson's mistakes is not a request for the whole
  // lesson plus every mistake on the account. Apply the filter before limits.
  const scoped = site();
  const otherWords = Array.from({ length: 52 }, (_, i) => ({ english: "elsewhere" + i }));
  scoped.w.ENGLISH_LESSONS[0].words = otherWords;
  scoped.w.ENGLISH_LESSONS[2].words.push({ english: "never_missed" });
  scoped.w.ENGLISH_LESSONS[2].sentences = [{ english: "An unrelated sentence." }];
  scoped.w.LearningStorage = { getState: () => ({ dictionaryFavorites: [{ english: "unused_favorite" }] }) };
  scoped.w.localStorage.setItem("hexin-spelling-preferences:v1", JSON.stringify({ mistakes: {
    word: [...otherWords.map((_, i) => "word:a:" + i), "word:c:0"], sentence: ["sentence:c:0"]
  } }));
  for (const question of ["只用第3课的错词出一道题", "用我在第三课拼错的单词出题",
    "只用错词出题，限第3课", "根据第3课我之前拼错的单词出题",
    "Quiz me on my misspelled words from lesson 3.", "协作：根据第 3 课里的错词出题"]) {
    const scopedTask = scoped.start(question);
    await scoped.run(scopedTask);
    assert.equal(scopedTask.trace[0].calls.length, 1, question);
    assert.equal(scopedTask.trace[0].calls[0].name, "get_review_material");
    assert.doesNotMatch(JSON.stringify(scopedTask.trace), /elsewhere|never_missed|unused_favorite|unrelated sentence/);
    for (const input of scoped.calls.slice(-2)) {
      assert.match(JSON.stringify(input.history), /yesterday/);
      assert.doesNotMatch(JSON.stringify(input.history), /elsewhere|never_missed|unrelated sentence/);
    }
  }
  const sent = scoped.calls.length;
  for (const question of ["只用第2课的错词出一道题", "用第99课的错词出题"]) {
    assert.match((await scoped.run(scoped.start(question))).reply, /没有找到/);
  }
  assert.equal(scoped.calls.length, sent, "empty lesson may not fall back to unrelated mistakes");
  await scoped.run(scoped.start("根据第3课的错题出一道题"));
  assert.match(JSON.stringify(scoped.calls.at(-1).history), /unrelated sentence/);
  assert.doesNotMatch(JSON.stringify(scoped.calls.at(-1).history), /elsewhere|never_missed/);
  assert.deepEqual([...plan("用第1课和第三课的错词出题").calls[0].args.mistakeLessons], [1, 3]);
  assert.deepEqual([...plan("Team study: Quiz me on lesson 3 mistakes").calls[0].args.mistakeLessons], [3]);
  assert.equal(plan("结合第3课和我的错词出题").calls.length, 2);
  const resumed = scoped.start("讲解第3课的错词，再出两道填空题");
  resumed.team.version = 1;
  resumed.trace.push({
    calls: [{ name: "get_lesson_detail", args: { lesson: "3" } }, { name: "get_review_material", args: {} }],
    results: [{ result: { ok: true } }, { result: { ok: true } }]
  });
  resumed.team.completed.push({ role: "teacher", reply: "STALE_DRAFT" });
  await scoped.run(resumed);
  assert.deepEqual(scoped.calls.slice(-3).map((input) => input.teamRole), ["teacher", "practice", "reviewer"]);
  assert.doesNotMatch(JSON.stringify(scoped.calls.slice(-3)), /STALE_DRAFT|elsewhere|never_missed/);
  assert.match(JSON.stringify(scoped.calls.at(-1).history), /yesterday/);

  const course = site((role) => role === "teacher" ? "She is happy." : role === "practice" ? "Only an example." : "OK");
  course.w.ENGLISH_LESSONS[0].studyNotes = [{
    title: "一般现在时", description: "描述现在的状态。", structures: ["主语 + be + 形容词"],
    examples: [{ english: "She is happy." }, { english: "We are ready." }]
  }];
  course.w.ENGLISH_LESSONS[0].sentences = [{ english: "OTHER_TOPIC" }];
  const quiz = await course.run(course.start("讲解第1课的语法，再出两道填空题，不要答案。"));
  assert.match(quiz.reply, /一般现在时/);
  assert.match(quiz.reply, /1. She （　） happy/);
  assert.match(quiz.reply, /2. We （　） ready/);
  assert.doesNotMatch(quiz.reply, /参考答案|Only an example/);
  assert.doesNotMatch(JSON.stringify(course.calls), /OTHER_TOPIC|delicious/);
  course.w.ENGLISH_LESSONS[0].words = [
    { english: "green", chinese: "绿色" }, { english: "red", chinese: "红色" }, { english: "PRIVATE", chinese: "第三个" }
  ];
  const words = await course.run(course.start("用第1课的两个单词出两道填空题。"));
  assert.match(words.reply, /绿色/);
  assert.match(words.reply, /green、red/);
  assert.doesNotMatch(JSON.stringify(course.calls), /PRIVATE/);

  const follow = site();
  const history = [{ role: "user", content: "PRIVATE" }, { role: "assistant", content: "好的" },
    { role: "user", content: "I went home." }, { role: "assistant", content: "我回家了。" }];
  await follow.run(follow.start("解释刚才那句，再出两道题", history));
  assert.match(JSON.stringify(follow.calls[0]), /I went home/);
  assert.doesNotMatch(JSON.stringify(follow.calls), /PRIVATE/);
  assert.doesNotMatch(JSON.stringify(follow.calls.slice(1)), /went home/);
  await follow.run(follow.start("不要看历史，解释上句话，再出两道题", history));
  assert.doesNotMatch(JSON.stringify(follow.calls.slice(3)), /went home/);

  const interrupted = site((role, _body, n) => {
    if (n === 2) throw new Error("offline");
    return answers[role];
  });
  const old = interrupted.start("讲解第1课，再出两道填空题");
  await assert.rejects(interrupted.run(old), /offline/);
  const saved = interrupted.w.loadPendingTask();
  assert.equal(saved.team.completed.length, 1);
  assert.equal(saved.trace[0].results[0].result.ok, true);
  interrupted.w.ENGLISH_LESSONS = [];
  await interrupted.run(saved);
  assert.deepEqual(interrupted.calls.map(({ teamRole }) => teamRole), ["teacher", "practice", "practice", "reviewer"]);
  assert.match(JSON.stringify(interrupted.calls[2].history), /delicious/);
  saved.trace[0].calls[0].name = "delete_lesson";
  await assert.rejects(interrupted.run(saved), /INVALID_TEAM_TASK/);
  interrupted.w.owner = "another";
  assert.equal(interrupted.w.loadPendingTask(), null);
  await assert.rejects(interrupted.run(old), /TASK_OWNER_CHANGED/);

  const timed = site();
  await assert.rejects(timed.run(timed.start(simple), AbortSignal.abort()), /TASK_INTERRUPTED/);
  assert.equal(timed.calls.length, 0);
  let now = 0;
  const budget = site((role) => {
    if (role === "teacher") now += 120001;
    return answers[role];
  }, class extends Date { static now() { return now; } });
  assert.equal((await budget.run(budget.start(simple))).paused, "taskBudget");
  assert.equal(budget.w.loadPendingTask().team.completed.length, 1);
  assert.match((await budget.run(budget.w.loadPendingTask())).reply, /walk/);
  assert.deepEqual(budget.calls.map((input) => input.teamRole), ["teacher", "practice", "reviewer"]);
  const denied = site(() => ({ reply: "ok", toolCalls: [{ name: "delete_lesson", args: { lesson: "1" } }] }));
  await assert.rejects(denied.run(denied.start(simple)), /TEAM_TOOL_DENIED/);
  assert.equal(denied.w.loadPendingTask().team.completed.length, 0);
  const retry = site((role, _body, n) => n === 2 ? "答案：walked" : answers[role]);
  await assert.rejects(retry.run(retry.start(simple)), /EMPTY_TEAM_ANSWER/);
  assert.equal(retry.w.loadPendingTask().team.completed.length, 1);
  assert.match((await retry.run(retry.w.loadPendingTask())).reply, /walk/);
  const malformed = site((role) => role === "reviewer" ? '{"bad": "do not show"}' : answers[role]);
  const draft = await malformed.run(malformed.start(simple));
  assert.doesNotMatch(draft.reply, /do not show/);
  assert.match(draft.reply, /复核未完成/);
  assert.match(draft.reply, /表示过去/);
  for (const bug of ["I played tennis.", "1. I ____ .", "1. She ____ .\n2. She ____ ."]) {
    const repaired = site((role) => role === "reviewer" ? "PRACTICE: " + practice
      : role === "practice" ? bug : answers[role]);
    assert.match((await repaired.run(repaired.start(simple))).reply, /walk/);
    assert.match(repaired.calls[2].message, /没有通过格式检查/);
    const failed = site((role) => role === "practice" ? bug : answers[role]);
    assert.match((await failed.run(failed.start(simple))).reply, /题数或格式/);
  }
  const correction = site((role) => role === "teacher" ? "He has a pen. 第三人称单数用 has。" : "TEACHER: He has a pen.");
  assert.match((await correction.run(correction.start("协作学习：He have a pen. 帮我改错并说说理由。"))).reply, /第三人称/);
  console.log("Study team routing, evidence, role isolation, review, recovery and owner boundaries passed.");
}

test().catch((error) => { console.error(error); process.exitCode = 1; });
