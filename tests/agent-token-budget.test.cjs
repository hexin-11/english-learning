"use strict";

const assert = require("node:assert/strict");
const {
  estimateTokens, tokenBudget, HISTORY_BUDGET_BYTES, jsonBytes, utf8Bytes
} = require("../js/agent-context.js");
const {
  budgetContext, compactLearningContext, selectProgressLines, TRACE_BUDGET_BYTES, TOOL_SUMMARY_BUDGET_BYTES
} = require("../js/agent-tool-context.js");

function round(index, name, lesson, result) {
  const id = `call-${index}`;
  return {
    provider: "gemini",
    calls: [{ id, name, args: { lesson }, signature: `signed-${index}` }],
    results: [{ id, name, result: { ok: true, lesson, ...result } }]
  };
}

function checkLimits(fit) {
  const { budget } = fit;
  assert.ok(budget.used <= budget.available, JSON.stringify(budget));
  assert.ok(budget.fixed + budget.output + budget.used <= budget.limit);
  assert.ok(jsonBytes(fit.history) <= HISTORY_BUDGET_BYTES);
  assert.ok(jsonBytes(fit.context) <= 14000);
  assert.ok(jsonBytes(fit.trace) <= TRACE_BUDGET_BYTES);
  assert.ok(utf8Bytes(fit.earlierSteps) <= TOOL_SUMMARY_BUDGET_BYTES);
  for (const line of fit.earlierSteps.split("\n").filter(Boolean)) {
    const note = JSON.parse(line);
    assert.ok(note.tool && note.status, "a note must preserve the tool name and status");
  }
  for (const turn of fit.trace) {
    assert.deepEqual(turn.calls.map(({ id }) => id), turn.results.map(({ id }) => id));
  }
}

async function test() {
  const { agentRequestContext, fitAgentRequest } = await import("../worker/src/tools.mjs");
  const { AGENT_PROMPT: systemPrompt } = await import("../worker/src/prompt.mjs");
  const task = "请按白鹭面试课的要求继续复习，保留我更正后的反馈格式。";
  const fast = tokenBudget("Hello", { provider: "gemini" });
  const deep = tokenBudget(task, { provider: "gemini" });
  const image = tokenBudget(task, { provider: "gemini", image: true });
  assert.ok(estimateTokens("图书馆里") > estimateTokens("book"));
  assert.ok(estimateTokens("🎒") >= 2);
  assert.equal(estimateTokens({ word: "talk" }), estimateTokens('{"word":"talk"}'));
  assert.ok(deep.available > fast.available);
  assert.equal(deep.available - image.available, image.imageTokens);
  assert.ok(tokenBudget(task, { provider: "cloudflare-workers-ai" }).limit < deep.limit);
  const crossLanguage = compactLearningContext({
    relevantLessons: [
      { id: "A", title: "journey", words: ["journey", "travel", "vacation"] },
      { id: "B", title: "旅行", similarity: 0.91, words: ["trip", "outing", "voyage"] }
    ]
  }, "journey", 130);
  assert.ok(crossLanguage.relevantLessons.some((lesson) => lesson.title === "旅行"));

  const rule = "白鹭面试课的反馈格式改成先用英文举例，再用中文解释。";
  const history = [
    { role: "user", content: `${"天气很好。".repeat(500)}${rule}` },
    { role: "assistant", content: "记下了。" },
    ...Array.from({ length: 90 }, (_, index) => ({
      role: index % 2 ? "assistant" : "user",
      content: `旅行记录第${index}条。${"城市介绍和天气预报。".repeat(25)}`
    }))
  ];
  const context = {
    lessonIndex: Array.from({ length: 500 }, (_, index) => ({ id: index, title: "天气预报" })),
    requestIntent: { latestMessage: task, type: "review_or_quiz", blockedActions: [{ kind: "delete" }] },
    memory: { preference: "英式发音" },
    teachingGuide: "每次只问一个问题。",
    historySummary: "上次面试练习已完成两问。",
    relevantLessons: [{ id: "egret", title: "白鹭面试课", words: ["volunteer", "experience"] }]
  };
  const trace = [
    round(0, "edit_lesson", "白鹭面试课", { operation: "rename", actionMayHaveRun: true }),
    ...Array.from({ length: 31 }, (_, index) => round(index + 1, "get_lesson_detail", "旅游课", {
      text: "旅途要带雨伞，路上注意安全。".repeat(160)
    }))
  ];
  const original = { history, context, trace };
  const before = JSON.stringify(original);
  const browser = budgetContext(original, task, { provider: "gemini" });
  const safe = agentRequestContext(original, task);
  const primary = fitAgentRequest(safe, task, { provider: "gemini", systemPrompt });
  const fallback = fitAgentRequest(safe, task, { provider: "cloudflare-workers-ai", systemPrompt });
  for (const fit of [browser, primary, fallback]) {
    checkLimits(fit);
    assert.ok(fit.history.some(({ content }) => content.includes(rule)));
    assert.ok(fit.history.length < history.length);
    assert.equal(fit.trace.at(-1).calls[0].signature, "signed-31");
    assert.match(fit.earlierSteps, /"tool":"edit_lesson","status":"may_have_run"/);
    assert.equal(fit.context.requestIntent.blockedActions[0].kind, "delete");
    assert.equal(fit.context.memory.preference, "英式发音");
    assert.equal(fit.context.teachingGuide, context.teachingGuide);
    assert.equal(fit.context.historySummary, context.historySummary);
    assert.equal(fit.context.relevantLessons[0].id, "egret");
  }
  assert.equal(JSON.stringify(original), before, "compaction must not mutate the task checkpoint");
  assert.ok(primary.message.startsWith(task) && fallback.message.startsWith(task));
  assert.ok(primary.budget.used > fallback.budget.used);
  const finalOnly = fitAgentRequest({ ...safe, finalOnly: true }, task, { systemPrompt });
  assert.ok(finalOnly.budget.available > primary.budget.available);
  checkLimits(finalOnly);

  const handoff = fitAgentRequest({
    trace: [{ ...trace[0], provider: "groq" }, trace[1]]
  }, task, { provider: "gemini", systemPrompt });
  assert.equal(handoff.trace.length, 1);
  assert.equal(handoff.trace[0].calls[0].signature, "signed-1");
  assert.match(handoff.message, /may_have_run/);
  const exhausted = fitAgentRequest(safe, task, { systemPrompt, maxTokens: 1 });
  assert.equal(exhausted.budget.available, 0);
  assert.equal(exhausted.budget.used, 0);
  assert.equal(exhausted.message, task, "the active task is never truncated");

  const largeNote = JSON.stringify({
    tool: "edit_lesson", status: "may_have_run", arguments: { id: "egret" },
    result: { text: "天气预报。".repeat(500) }
  });
  const note = JSON.parse(selectProgressLines(largeNote, task, 200, estimateTokens));
  assert.equal(note.status, "may_have_run");
  assert.equal(note.tool, "edit_lesson");
  assert.equal(note.arguments.id, "egret");
  console.log("Agent adaptive token budget tests passed.");
}

test().catch((error) => { console.error(error); process.exitCode = 1; });
