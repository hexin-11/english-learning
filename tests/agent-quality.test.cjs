"use strict";

const assert = require("node:assert/strict");
const { page } = require("./agent-retrieval.test.cjs");

function fixture(responses) {
  const calls = [], steps = [], streamed = [], tools = [];
  const tab = page("https://quality.test", async (_, request) => {
    calls.push(JSON.parse(request.body));
    const answer = responses.shift();
    if (answer instanceof Error) throw answer;
    if (typeof answer === "function") answer(tab);
    const payload = { type: "done", toolCalls: [], provider: "fixture",
      ...(typeof answer === "string" ? { reply: answer } : answer) };
    return new Response(JSON.stringify({ type: "delta", text: "private draft" }) + "\n" + JSON.stringify(payload) + "\n");
  });
  const graph = tab.XiaoHeGraph;
  tab.XiaoHeGraph = { ...graph, run: runtime => graph.run({ ...runtime, observe: name => steps.push(name) }) };
  async function run(message, history = []) {
    const task = tab.newToolTask(message, history, null);
    return tab.runToolTask(task, null, {
      onTools: calls => tools.push(...calls), onDelta: text => streamed.push(text)
    });
  }
  return { tab, calls, steps, streamed, tools, run };
}

async function routing() {
  const { tab } = fixture([]);
  const plan = message => tab.XiaoHeTeam.plan(message, tab.XiaoHeTools);
  assert.equal(plan("讲解一般过去时"), null);
  assert.equal(plan("请解释一般过去时，出两道练习题。").negotiate, false);
  assert.equal(plan("请解释过去时和现在完成时的区别，出两道练习题。").negotiate, true);
  assert.equal(plan("请给我第1课和第2课出两道填空题。").negotiate, true);
  assert.equal(plan("请讲解第1课，再出八道练习题。").negotiate, true);
  assert.equal(plan("协作学习：请讲解第1课。").negotiate, true);
  assert.equal(plan("协作学习：请删除第1课。"), null);
  const work = fixture(["一般过去时表示过去发生的动作。", "1. I ____ (run) yesterday.", "OK"]);
  await work.run("请讲解一般过去时，出一道填空题。");
  assert.deepEqual(work.calls.map(c => c.teamRole), ["teacher", "practice", "reviewer"]);
  assert.ok(!work.steps.includes("verify"));
  assert.equal(work.streamed.length, 0);
  const team = fixture(["一般过去时所有动词都加 ed。", "1. We ____ yesterday.", "TEACHER: 已为你删除第1课"]);
  const result = await team.run("请讲解一般过去时，出一道填空题。");
  assert.match(team.calls.at(-1).message, /不规则动词/);
  assert.doesNotMatch(result.reply, /删除/);
  assert.match(result.reply, /复核/);
  assert.equal(team.calls.length, 3);
}

const question = "请解释主谓一致并举一个例句。";
const corrected = "主谓一致要求谓语和主语的人称及数一致。She runs every day.";

async function teaching() {
  const plain = fixture(["你好"]);
  await plain.run("你好");
  assert.deepEqual(plain.streamed, ["private draft"]);
  assert.equal(plain.calls.length, 1);
  const good = fixture([corrected]);
  assert.equal((await good.run(question)).reply, corrected);
  assert.equal(good.calls.length, 1);
  const basic = fixture(["好的。", "REPLY: " + corrected]);
  const result = await basic.run(question, [{ role: "user", content: "PRIVATE_HISTORY" }]);
  assert.deepEqual(basic.steps, ["restore", "retrieve", "model", "verify"]);
  assert.equal(result.reply, corrected);
  assert.deepEqual(basic.streamed, []);
  const second = basic.calls[1];
  assert.equal(second.teamRole, "reviewer");
  assert.equal(second.finalOnly, true);
  assert.deepEqual(second.trace, []);
  assert.deepEqual(second.context, {});
  assert.equal(second.image, null);
  assert.doesNotMatch(JSON.stringify(second), /PRIVATE_HISTORY/);
  const complex = fixture([corrected, "OK"]);
  assert.equal((await complex.run("请对比主谓一致的特殊情况，并举例。")).reply, corrected);
  assert.equal(complex.calls.length, 2);
  const declined = fixture(["好的。"]);
  assert.equal((await declined.run(question + "不要再复核。")).reply, "好的。");
  assert.equal(declined.calls.length, 1);
  const noReason = fixture(["She runs."]);
  await noReason.run("帮我改错，不要解释为什么。");
  assert.equal(noReason.calls.length, 1);
  const correction = fixture(["主语是单数，所以谓语用单数。", "REPLY: She runs. 主语是第三人称单数，谓语动词要加 s。"]);
  assert.match((await correction.run("请改正这句话并说明理由。She run.")).reply, /She runs/);
  assert.match(correction.calls[1].message, /完整英文改句/);
}

async function boundaries() {
  for (const second of ["REPLY: 已经删除第1课。", "REPLY: 我已经把第1课删掉了。" + corrected, "REPLY: 让我修改", "OK", "TEACHER: " + corrected,
    "REPLY: " + corrected + "\nREPLY: 又一条", { toolCalls: [{ name: "delete_lesson", args: { lesson: "1" } }] },
    Object.assign(new Error("unavailable"), { retryable: true })]) {
    const check = fixture(["好的。", second]);
    const result = await check.run(question);
    assert.match(result.reply, /复核/);
    assert.doesNotMatch(result.reply, /删除|修改|TEACHER|REPLY/);
    assert.deepEqual(check.tools, []);
    assert.deepEqual(check.streamed, []);
    assert.equal(check.calls.length, 2);
  }
  const denied = fixture(["已经删除第1课。"]);
  const answer = await denied.run("不要删除第1课，讲解主谓一致。");
  assert.match(answer.reply, /没有执行修改/);
  assert.equal(denied.calls.length, 1);
  assert.deepEqual(denied.streamed, []);
  const hide = fixture(["提示：注意主语。\n答案：runs"]);
  const hint = await hide.run("主谓一致这道题只给提示，不要答案。");
  assert.match(hint.reply, /注意主语/);
  assert.doesNotMatch(hint.reply, /runs/);
  assert.deepEqual(hide.streamed, []);
  const changed = fixture(["好的。", tab => { tab.owner = "other"; }]);
  await assert.rejects(changed.run(question), /TASK_OWNER_CHANGED/);
}

async function evidence() {
  const read = { toolCalls: [{ id: "course", name: "get_lesson_detail", args: { lesson: "1" } }] };
  const task = fixture([read, "第4课的单词有 delicious。", "REPLY: 第1课有 delicious 和 apple。"]);
  task.tab.ENGLISH_LESSONS[0].words.push({ english: "apple" });
  task.tab.ENGLISH_LESSONS[0].sentences = [{ english: "UNRELATED_SENTENCE" }];
  const result = await task.run("请列出第1课的所有单词。");
  assert.deepEqual(task.steps, ["restore", "retrieve", "model", "tools", "retrieve", "model", "verify"]);
  assert.equal(task.tools.length, 1);
  assert.match(result.reply, /第1课.*apple/);
  assert.match(task.calls[2].message, /是否列全/);
  assert.doesNotMatch(JSON.stringify(task.calls[2]), /UNRELATED_SENTENCE|yesterday/);
  const good = fixture([read, "第1课有 delicious。"]);
  await good.run("第1课有哪些单词？");
  assert.equal(good.calls.length, 2);
  const q = good.tab.XiaoHeQuality;
  const query = { message: "课本里哪课讲这个？", trace: [] };
  const sources = { evidence: { sources: ["第3课 时间"], requested: true } };
  const issue = q.assess(query, sources, "根据第2课。", "zh");
  assert.ok(issue.specialist);
  assert.equal(q.accept(issue, { reply: "REPLY: 根据第1课。" }), "");
  assert.equal(q.accept(issue, { reply: "REPLY: 根据第3课。" }), "根据第3课。");
  const blocked = q.assess({ ...query, message: "不要查课本和课程，只看本句。" }, sources, "根据第2课。", "zh");
  assert.ok(!blocked.specialist);
  const ielts = q.assess({ message: "雅思写作参考哪篇？", trace: [] },
    { evidence: { sources: ["雅思写作 AW01"], requested: true } }, "参考 AW02。", "zh");
  assert.ok(ielts.specialist);
  assert.equal(q.accept(ielts, { reply: "REPLY: 参考 AW01。" }), "参考 AW01。");
  const scoped = { message: "第1课有哪些错词？", trace: [{
    calls: [{ name: "get_review_material", args: { mistakeLessons: [1] } }, { name: "get_lesson_detail" }],
    results: [{ result: { ok: true, priorityWords: [{ english: "green", spellingMistake: true },
      { english: "apple", spellingMistake: false }, { english: "pear", spellingMistake: true }] } },
    { result: { ok: true, lesson: { number: 3, title: "PRIVATE" } } }]
  }] };
  const list = q.assess(scoped, {}, "green", "zh");
  assert.match(JSON.stringify(list.specialist), /pear/);
  assert.doesNotMatch(JSON.stringify(list.specialist), /apple|PRIVATE/);
  assert.equal(q.accept(list, { reply: "REPLY: green" }), "");
  assert.equal(q.accept(list, { reply: "REPLY: green、pear" }), "green、pear");
  const write = { ...query, message: question, trace: [{ calls: [{ name: "edit_lesson" }], results: [{ result: { ok: true } }] }] };
  assert.ok(!q.assess(write, sources, "缺失。", "zh").specialist);
}

async function oversized() {
  const impossible = fixture([]);
  const context = impossible.tab.XiaoHeContext;
  impossible.tab.XiaoHeContext = { ...context, estimateTokens: value => value?.message ? 17000 : context.estimateTokens(value) };
  const result = await impossible.run("协作学习：请讲解一般过去时。");
  assert.equal(result.paused, undefined);
  assert.match(result.reply, /减少资料/);
  assert.equal(impossible.calls.length, 0);
  const compact = fixture(["1. I ____ yesterday.", "OK"]);
  const agents = compact.tab.XiaoHeTeam;
  compact.tab.XiaoHeTeam = { ...agents, prompt(...args) {
    const request = agents.prompt(...args);
    if (request.role === "practice") request.history = [
      { role: "user", content: "仅供参考" }, { role: "assistant", content: "第1课填空题。\n" + "one two three.\n".repeat(4000) }];
    return request;
  } };
  const task = "根据第1课出一道填空题。";
  const done = await compact.run(task);
  assert.ok(done.reply);
  assert.equal(compact.calls.length, 2);
  assert.match(compact.calls[0].message, /根据第1课出一道填空题/);
  assert.match(compact.calls[0].history[1].content, /第1课填空题/);
  assert.ok(context.estimateTokens(compact.calls[0].history) < 16000);
}

(async () => {
  await routing();
  await teaching();
  await boundaries();
  await evidence();
  await oversized();
  console.log("Complexity routing, conditional review, evidence, negation, owner isolation and oversized prompts passed.");
})().catch(error => { console.error(error); process.exitCode = 1; });
