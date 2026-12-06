const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "agent.js"), "utf8");
const instrumentedSource = source.replace(/\}\)\(\);\s*$/, `
  Object.assign(window, { newToolTask, loadPendingTask, checkpointTask, runToolTask, TASK_BUDGET_MS });
})();`);
const taskKey = "hexin-xiaohe-task:v1";
const provider = "deepseek";

function page({ values = new Map(), clock = { now: 0 }, owner = { id: "user-a" }, replies = [], tool } = {}) {
  const requests = [];
  const actions = [];
  const confirmations = [];
  const window = {
    APP_CONFIG: { agentApiBase: "https://worker.test" },
    AccountWorkspace: { currentOwner: () => owner.id },
    localStorage: {
      getItem: (key) => values.get(key) || null,
      setItem: (key, value) => values.set(key, value),
      removeItem: (key) => values.delete(key)
    },
    XiaoHeTools: {
      context: () => ({}),
      describe: (call) => call.name,
      requiresConfirmation: (call) => call.name === "edit_lesson",
      isMutation: (call) => call.name === "edit_lesson",
      verify: async () => ({ verified: true }),
      execute(call) {
        actions.push(call);
        return tool ? tool(call) : { ok: true, data: call.args };
      }
    },
    confirm: (text) => (confirmations.push(text), true),
    setTimeout: () => 1,
    clearTimeout: () => {}
  };
  class TestDate extends Date {
    static now() { return clock.now; }
  }
  vm.runInNewContext(instrumentedSource, {
    window,
    document: { readyState: "loading", addEventListener() {}, querySelector: () => null },
    Date: TestDate,
    TextDecoder,
    AbortController,
    async fetch(_url, { body }) {
      requests.push(JSON.parse(body));
      const queued = replies.shift();
      if (!queued) throw new Error("TEST_NO_REPLY");
      if (typeof queued === "function") return queued();
      return new Response(JSON.stringify({ type: "done", provider, ...queued }) + "\n");
    }
  }, { filename: "agent.js" });
  const run = (task) => window.runToolTask(task, null, { onTools() {}, onDelta() {} });
  return { window, values, requests, actions, confirmations, run };
}

function makeCall(name, args, id = name) {
  return { name, args, id };
}

(async () => {
  const twelveRounds = Array.from({ length: 12 }, (_, index) => ({
    toolCalls: [makeCall("search_course", { query: `topic-${index}` }, `read-${index}`)]
  }));
  const long = page({ replies: [...twelveRounds, { reply: "Finished" }] });
  const longTask = long.window.newToolTask("Find example sentences", [], null);
  assert.equal((await long.run(longTask)).reply, "Finished");
  assert.equal(longTask.trace.length, 12);
  assert.equal(long.actions.length, 12);
  assert.equal(long.requests.at(-1).trace.length, 8);
  assert.equal(long.requests.at(-1).trace[0].provider, provider);
  assert.equal(long.requests.at(-1).continuationProvider, provider);
  assert.match(long.requests.at(-1).earlierSteps, /topic-0/);
  assert.match(long.values.get(taskKey), /topic-0/);
  assert.equal(long.requests[0].requestBudgetMs, 60000);

  const write = makeCall("edit_lesson", { lesson: "Lesson 1", operation: "rename" });
  const reorderedWrite = makeCall("edit_lesson", { operation: "rename", lesson: "Lesson 1" }, "new-id");
  const stalled = page({
    replies: [
      { toolCalls: [write] },
      ...Array.from({ length: 3 }, () => ({ toolCalls: [reorderedWrite] }))
    ]
  });
  const stalledTask = stalled.window.newToolTask("Rename a course", [], null);
  assert.equal((await stalled.run(stalledTask)).paused, "taskStalled");
  assert.equal(stalled.actions.length, 1);
  assert.equal(stalled.confirmations.length, 1);
  assert.equal(stalledTask.trace[3].results[0].result.repeatedCallSkipped, true);
  stalledTask.pauseReason = "taskStalled";
  stalled.window.checkpointTask(stalledTask);
  const stalledResume = page({ values: stalled.values, replies: [{ reply: "I used the existing result." }] });
  assert.match((await stalledResume.run(stalledResume.window.loadPendingTask())).reply, /existing result/);
  assert.match(stalledResume.requests[0].earlierSteps, /Resumed after repeated/);
  assert.equal(stalledResume.actions.length, 0);

  const clock = { now: 0 };
  const nextWrite = makeCall("edit_lesson", { lesson: "Lesson 2", operation: "rename" });
  const limited = page({
    clock,
    replies: [{ toolCalls: [write, nextWrite] }],
    tool() {
      clock.now += 120001;
      return { ok: true };
    }
  });
  const partial = limited.window.newToolTask("Rename both courses", [], null);
  assert.equal((await limited.run(partial)).paused, "taskBudget");
  assert.equal(limited.actions.length, 1);
  assert.equal(partial.trace[0].results[0].result.ok, true);
  assert.equal(partial.trace[0].results[1], null);

  const resumed = page({ values: limited.values, clock, replies: [{ reply: "Both done" }] });
  const restored = resumed.window.loadPendingTask();
  assert.equal((await resumed.run(restored)).reply, "Both done");
  assert.equal(resumed.actions.length, 1);
  assert.equal(resumed.actions[0].args.lesson, "Lesson 2");
  assert.equal(resumed.requests[0].trace[0].results.length, 2);
  assert.equal(page({ values: limited.values, owner: { id: "user-b" } }).window.loadPendingTask(), null);

  const interrupted = page({
    replies: [{ toolCalls: [write] }],
    tool() { throw new Error("Interruption after the side effect"); }
  });
  const interruptedTask = interrupted.window.newToolTask("Rename a course", [], null);
  await assert.rejects(interrupted.run(interruptedTask), /Interruption after the side effect/);
  const recovered = page({
    values: interrupted.values,
    replies: [{ toolCalls: [reorderedWrite] }, { reply: "Please check the course." }]
  });
  const recoveredTask = recovered.window.loadPendingTask();
  assert.equal(recoveredTask.trace[0].results[0].result.error, "ACTION_STATUS_UNKNOWN");
  assert.match((await recovered.run(recoveredTask)).reply, /check the course/);
  assert.equal(recovered.actions.length, 0);

  const owner = { id: "user-a" };
  const changedOwner = page({
    owner,
    replies: [() => {
      owner.id = "user-b";
      return new Response(JSON.stringify({ type: "done", provider, toolCalls: [write] }) + "\n");
    }]
  });
  await assert.rejects(changedOwner.run(changedOwner.window.newToolTask("Rename a course", [], null)), /TASK_OWNER_CHANGED/);
  assert.equal(changedOwner.actions.length, 0);

  console.log("Agent resumable task tests passed.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
