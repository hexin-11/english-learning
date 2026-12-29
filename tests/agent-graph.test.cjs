"use strict";

const assert = require("node:assert/strict");
const { page } = require("./agent-retrieval.test.cjs");

function inspect(tab) {
  const steps = [];
  const graph = tab.XiaoHeGraph;
  tab.XiaoHeGraph = { ...graph, run: runtime => graph.run({ ...runtime, observe: name => steps.push(name) }) };
  return steps;
}

function reply(text, toolCalls = []) {
  return new Response(JSON.stringify({ type: "done", reply: text, provider: "fixture", toolCalls }) + "\n");
}

async function fanOut() {
  // Neither lookup can finish until both have started. The first model
  // request must wait for both and must not acquire tool permissions.
  const arrived = new Set();
  const finished = new Set();
  let release;
  const ready = new Promise(resolve => { release = resolve; });
  const timer = setTimeout(() => release(), 3000);
  async function lookup(name) {
    arrived.add(name);
    if (arrived.size === 2) release();
    await ready;
    assert.equal(arrived.size, 2, "independent lookups must run concurrently");
    finished.add(name);
  }
  const responses = [
    "BID teacher teacher 60 先讲规则", "BID reviewer practice 95 先出题",
    "DELEGATE practice 注意题数", "1. I ___ (run) yesterday.\n2. He ___ (walk) last night.",
    "一般过去时用动词的过去式。", "REVISE teacher teacher 补充一个例句",
    "一般过去时用动词的过去式。例句 I went home yesterday.", "OK"
  ];
  const bodies = [];
  const tab = page("https://graph.test", async (_, request) => {
    assert.equal(finished.size, 2);
    const body = JSON.parse(request.body);
    assert.ok(body.finalOnly);
    assert.deepEqual(body.trace, []);
    bodies.push(body);
    assert.ok(responses.length);
    return reply(responses.shift());
  });
  const steps = inspect(tab);
  tab.ENGLISH_LESSONS[2].sentences = [{ english: "I played tennis yesterday." }];
  const tools = tab.XiaoHeTools;
  tab.XiaoHeTools = { ...tools, async execute(call, options) {
    await lookup("lessons");
    return tools.execute(call, options);
  } };
  tab.XiaoHeRetrieval = { ...tab.XiaoHeRetrieval, async references() {
    await lookup("knowledge");
    return [{ source: "听力", text: "reading-fixture" }];
  } };
  const task = tab.newToolTask("协作学习：讲解第3课的过去时，再出两道填空题，不要答案。", [], null);
  let answer;
  try { answer = await tab.runToolTask(task, null, {}); } finally { clearTimeout(timer); }
  assert.match(answer.reply, /went home/);
  assert.match(JSON.stringify(bodies), /reading-fixture/);
  assert.equal(steps[0], "restore");
  assert.deepEqual(steps.slice(1, 3).sort(), ["courseResearch", "knowledgeLookup"]);
  assert.equal(steps[3], "assemble");
  assert.deepEqual(steps.filter(name => !["restore", "courseResearch", "knowledgeLookup", "assemble", "assign", "record"].includes(name)),
    ["bid", "bid", "practice", "practice", "teach", "review", "revise", "review"]);
  assert.equal(steps.filter(n => n === "record").length, bodies.length);
  assert.equal(responses.length, 0);
  assert.doesNotMatch(JSON.stringify(tab.loadPendingTask()), /reading-fixture/);
}

async function routes() {
  const answer = "回顾词义。";
  let count = 0;
  const tab = page("https://graph.test", async () => {
    if (++count === 1) return reply("", [{ name: "list_lessons", args: {}, id: "read" }]);
    return reply(answer);
  });
  const steps = inspect(tab);
  const task = tab.newToolTask("有哪些课程？", [], null);
  task.graph = { version: 1, next: "authorize", accepted: true, idle: 999 };
  assert.equal((await tab.runToolTask(task, null, { onTools() {} })).reply, answer);
  assert.deepEqual(steps, ["restore", "retrieve", "model", "tools", "retrieve", "model"]);
  assert.equal(task.trace[0].results[0].result.ok, true);
  assert.equal(task.graph.next, "retrieve");
  assert.ok(!("accepted" in task.graph));
  steps.length = 0;
  const before = JSON.stringify(tab.loadPendingTask());
  assert.equal(await tab.XiaoHeIELTS.explain("示例题"), answer);
  assert.deepEqual(steps, ["restore", "explain"]);
  assert.equal(JSON.stringify(tab.loadPendingTask()), before);
  steps.length = 0;
  let singleCount = 0;
  await tab.runToolTask(task, null, { single: async () => { ++singleCount; return {}; } });
  assert.deepEqual(steps, ["restore", "single"]);
  assert.equal(singleCount, 1);
  assert.equal(count, 3);
}

async function languageRepair() {
  const answers = ["BID teacher teacher 60 负责讲解", "BID teacher teacher 50 先讲规则",
    "Explain the present perfect and give an example.", "现在完成时表示过去的动作与现在有关。I have lost my keys.", "OK"];
  const tab = page("https://graph.test", async (_, request) => {
    const body = JSON.parse(request.body);
    assert.equal(body.finalOnly, true);
    assert.deepEqual(body.trace, []);
    if (answers.length === 2) assert.match(body.message, /中文讲解/);
    return reply(answers.shift());
  });
  const steps = inspect(tab);
  const question = "协作学习：请讲解现在完成时，不要出题。";
  const result = await tab.runToolTask(tab.newToolTask(question, [], null), null, {});
  assert.match(result.reply, /现在完成时/);
  assert.doesNotMatch(result.reply, /Explain the present/);
  assert.equal(steps.filter(n => n === "repairExplanation").length, 1);
  const check = tab.XiaoHeTeam.needsExplanationRepair;
  assert.equal(check({ grammar: true, request: "请用英语讲解一般现在时" }, "Use the simple present."), false);
  assert.equal(check({ grammar: true, request: question }, "ASK reviewer 请帮我确认"), false);
  assert.equal(check({ grammar: true, request: question }, "I have been to London."), true);
  const plan = { grammar: true, request: "用中文讲解一般过去时" };
  const wrong = "The simple past tense is used for past actions. It is formed by adding -ed to the base form of the verb. For example, I walked home.";
  const corrected = tab.XiaoHeTeam.prepareDraft(plan, wrong, "teacher", []);
  assert.match(corrected, /规则动词.*不规则动词/);
  assert.match(corrected, /I walked home/);
  assert.doesNotMatch(corrected, /It is formed/);
  const qualified = "The simple past tense of regular verbs is formed by adding -ed to the base form of the verb.";
  assert.equal(tab.XiaoHeTeam.prepareDraft(plan, qualified, "teacher", []), qualified);
  assert.equal(tab.XiaoHeTeam.prepareDraft({ ...plan, request: "翻译一般过去时的定义" }, wrong, "teacher", []), wrong);
}

async function retry() {
  let retrieval = 0, calls = 0;
  const tab = page("https://graph.test", async () => {
    if (++calls === 1) return Response.json({}, { status: 502 });
    return reply("OK");
  });
  const steps = inspect(tab);
  tab.XiaoHeRetrieval = { prepare: async () => { retrieval++; return { history: [], context: {} }; } };
  await tab.runToolTask(tab.newToolTask("请解释 time", [], null), null, {});
  assert.equal(retrieval, 1);
  assert.deepEqual(steps, ["restore", "retrieve", "model", "model"]);
}

(async () => {
  await fanOut();
  await routes();
  await languageRepair();
  await retry();
  console.log("LangGraph routing, parallel joins, revisions, restricted lanes and scoped retry passed.");
})().catch(error => { console.error(error); process.exitCode = 1; });
