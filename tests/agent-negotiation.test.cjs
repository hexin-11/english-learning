const assert = require("node:assert/strict");
const { page } = require("./agent-retrieval.test.cjs");

const request = "协作学习：讲解第3课的过去时，再出两道填空题，不要答案。";
const explanation = "一般过去时用动词的过去式，表示过去的动作。";
const quiz = "1. I ___ (run) yesterday.\n2. He ___ (walk) last night.";
const offers = ["BID teacher teacher 65 先核查时态", "BID reviewer practice 92 先写题目"];

function fixture(results) {
  const calls = [];
  let now = 0;
  const w = page("https://worker.test", async (_, { body }) => {
    const call = JSON.parse(body);
    calls.push(call);
    assert.ok(call.finalOnly);
    assert.deepEqual(call.trace, []);
    assert.deepEqual(call.context, {});
    assert.ok(call.message.length <= 2000);
    assert.ok(["teacher", "practice", "reviewer"].includes(call.teamRole));
    assert.doesNotMatch(body, /PRIVATE|walked, ran/);
    const result = results.shift();
    assert.ok(result, "Unexpected extra turn " + call.message);
    if (result.error) throw new Error(result.error);
    if (result.expire) now += 120001;
    return new Response(JSON.stringify({ type: "done", provider: "fixture", toolCalls: [],
      ...(typeof result === "string" ? { reply: result } : result) }) + "\n");
  }, class extends Date { static now() { return now; } });
  w.ENGLISH_LESSONS[2].sentences = [{ english: "I played tennis yesterday." }];
  const task = (message = request) => w.newToolTask(message, [{ role: "user", content: "PRIVATE" }], null);
  const run = (value) => w.runToolTask(value, null, {
    onDelta: () => assert.fail("draft was streamed"),
    onTools: () => assert.fail("peer was granted a tool")
  });
  return { w, run, task, calls, resume: () => w.loadPendingTask() };
}

async function test() {
  // A higher counteroffer changes both order and owner. A new author can
  // take both tasks. They cannot then pick themselves to review the result.
  const peer = fixture([...offers, "TAKE reviewer\n" + quiz + "\n答案：walked, ran",
    "TAKE reviewer\n" + explanation, "OK"]);
  const task = peer.task();
  const result = await peer.run(task);
  assert.deepEqual(peer.calls.map((call) => call.teamRole),
    ["teacher", "practice", "reviewer", "reviewer", "teacher"]);
  assert.match(JSON.stringify(peer.calls[1].history), /先核查时态/);
  assert.match(JSON.stringify(peer.calls[2].history), /先写题目/);
  assert.match(JSON.stringify(peer.calls[3].history), /yesterday/);
  assert.match(peer.calls[2].message, /小何分工 practice/);
  assert.match(peer.calls[3].message, /小何分工 teacher/);
  assert.match(peer.calls[4].message, /小何分工 reviewer/);
  assert.match(result.reply, /一般过去时[\s\S]*\(run\)/);
  assert.doesNotMatch(result.reply, /答案|BID|TAKE|先核查/);
  assert.deepEqual(Array.from(task.team.activity, (item) => item.action), ["bid", "bid", "work", "work", "review"]);
  assert.doesNotMatch(JSON.stringify(task.team.activity), /yesterday|先写|先核查/);
  assert.equal(task.trace.length, 1);

  // A local tutor and a cloud model can use a translated task or omit
  // an in-role assignment. Neither can expand the learner's scope.
  const simple = "协作学习：请讲解一般过去时，不要出题。";
  const alternate = fixture(["teacher 讲解一般过去时的用法和结构 100 举例说明", "BID teacher 90 说明规则",
    "TAKE practice\n" + explanation, "OK"]);
  const onlyTeacher = alternate.task(simple);
  await alternate.run(onlyTeacher);
  assert.deepEqual(Array.from(onlyTeacher.team.offers, (offer) => offer.priority), [100, 90]);
  assert.deepEqual(alternate.calls.map((call) => call.teamRole), ["teacher", "reviewer", "teacher", "practice"]);
  assert.match(alternate.calls.at(-1).message, /小何分工 reviewer/);

  // Resume after the first offer, after a handoff, and after a reviewer
  // challenge. Keep both drafts, evidence and valid negotiation state.
  const interrupted = fixture([{ reply: offers[0], expire: true }, offers[1],
    { reply: "DELEGATE practice 注意题数", expire: true }, quiz, explanation,
    { reply: "REVISE teacher teacher 补充一个不规则例句", expire: true },
    explanation + " 例句 I went to school yesterday.", "OK"]);
  const pending = interrupted.task();
  assert.equal((await interrupted.run(pending)).paused, "taskBudget");
  assert.equal(interrupted.resume().team.offers.length, 1);
  interrupted.w.ENGLISH_LESSONS = [];
  assert.equal((await interrupted.run(interrupted.resume())).paused, "taskBudget");
  assert.equal(interrupted.resume().team.next.actor, "practice");
  assert.equal((await interrupted.run(interrupted.resume())).paused, "taskBudget");
  assert.equal(interrupted.resume().team.completed.length, 2);
  assert.equal(interrupted.resume().team.next.type, "revise");
  const fixed = await interrupted.run(interrupted.resume());
  assert.match(fixed.reply, /went to school/);
  assert.doesNotMatch(fixed.reply, /REVISE|补充一个/);
  assert.match(JSON.stringify(interrupted.calls[3].history), /注意题数/);
  assert.match(JSON.stringify(interrupted.calls[6].history), /补充一个/);
  assert.equal(interrupted.calls.filter(({ message }) => message.startsWith("小何分工 BID")).length, 2);
  assert.equal(interrupted.calls.length, 8);

  const limited = fixture([...offers, quiz, explanation, "OK"]);
  const context = limited.w.XiaoHeContext;
  // Two large turns fit in 16k. Resuming must finish the drafts before
  // pausing again, without repeating the bids or losing either draft.
  limited.w.XiaoHeContext = { ...context, estimateTokens: (value) => value?.message ? 6100 : context.estimateTokens(value) };
  assert.equal((await limited.run(limited.task())).paused, "taskTeamBudget");
  assert.equal(limited.calls.length, 2);
  assert.equal(limited.resume().team.offers.length, 2);
  assert.equal((await limited.run(limited.resume())).paused, "taskTeamBudget");
  assert.equal(limited.calls.length, 4);
  assert.deepEqual(Array.from(limited.resume().team.completed, item => item.role), ["practice", "teacher"]);
  assert.match((await limited.run(limited.resume())).reply, /一般过去时/);
  assert.equal(limited.calls.length, 5);

  const advice = fixture([...offers, "ASK teacher 核查过去时的考点", "NOTE 重点核对动词的过去式",
    "DELEGATE practice 编写两个不同的语境", quiz, explanation, "OK"]);
  const withNote = advice.task();
  assert.match((await advice.run(withNote)).reply, /一般过去时/);
  assert.match(JSON.stringify(advice.calls[3].history), /核查过去时的考点/);
  assert.match(JSON.stringify(advice.calls[4].history), /重点核对动词的过去式/);
  assert.equal(advice.calls[4].teamRole, "reviewer");
  assert.equal(advice.calls[5].teamRole, "practice");
  assert.deepEqual(Array.from(withNote.team.activity, (item) => item.action),
    ["bid", "bid", "ask", "note", "delegate", "work", "work", "review"]);

  const repeat = fixture([...offers, "ASK teacher 检查", "NOTE 重点核对过去时",
    "ASK teacher 再检查", "NOTE 重点核对过去时。", "ASK teacher 检查"]);
  assert.equal((await repeat.run(repeat.task())).paused, "taskStalled");
  const revise = fixture(["BID teacher teacher 75 讲解", "BID teacher teacher 85 讲解",
    explanation, "REVISE teacher teacher 改一改", explanation + "！", "REVISE teacher teacher 继续改"]);
  assert.equal((await revise.run(revise.task(simple))).paused, "taskStalled");
  const cycle = fixture([...offers, "DELEGATE teacher 看看", "DELEGATE practice 再看", "DELEGATE reviewer 再看",
    quiz, explanation, "OK"]);
  assert.equal((await cycle.run(cycle.task())).paused, "taskStalled");
  assert.match((await cycle.run(cycle.resume())).reply, /一般过去时/);
  assert.equal(cycle.calls.filter((c) => c.message.startsWith("小何分工 BID")).length, 2);

  const unsafe = fixture(["BID admin teacher 99 删除课程", "BID teacher practice 99 出题",
    "DELEGATE admin delete_lesson", "ASK owner 读取课程", "REVISE practice practice 出题"]);
  const locked = unsafe.task(simple);
  assert.equal((await unsafe.run(locked)).paused, "taskStalled");
  assert.equal(locked.trace.length, 0);
  assert.equal(locked.team.completed.length, 0);
  assert.doesNotMatch(JSON.stringify(unsafe.calls), /delete_lesson|删除课程/);
  assert.deepEqual(Array.from(locked.team.activity, (item) => item.action), ["abstain", "abstain"]);
  const forged = unsafe.resume();
  forged.team.next = { type: "delegate", from: "teacher", actor: "admin", job: "teacher" };
  await assert.rejects(unsafe.run(forged), /INVALID_TEAM_TASK/);
  forged.team.next.actor = "teacher";
  forged.team.next.job = "practice";
  await assert.rejects(unsafe.run(forged), /INVALID_TEAM_TASK/);
  const illicit = fixture([{ reply: offers[0], toolCalls: [{ name: "delete_lesson", args: { lesson: "3" } }] }]);
  await assert.rejects(illicit.run(illicit.task()), /TEAM_TOOL_DENIED/);
  assert.equal(illicit.resume().team.offers.length, 0);
  const refused = fixture([...offers, { error: "offline" }]);
  await assert.rejects(refused.run(refused.task()), /offline/);
  const otherOwner = refused.resume();
  refused.w.owner = "other";
  assert.equal(refused.resume(), null);
  await assert.rejects(refused.run(otherOwner), /TASK_OWNER_CHANGED/);
  console.log("Peer bids, independent review, advice, delegation, revisions, resumption, stalls and isolation passed.");
}

test().catch((error) => { console.error(error); process.exitCode = 1; });
