import assert from "node:assert/strict";
import { configuredChatVendors, requestVendorChat } from "../worker/src/chat-vendors.mjs";

const env = {
  ARK_API_KEY: " ark-test-key ",
  ARK_MODEL: " ep-test-endpoint ",
  DEEPSEEK_API_KEY: "deepseek-test-key"
};
const messages = [{ role: "user", content: "找一课英语课程" }];
const exampleTools = [{
  type: "function",
  function: { name: "get_lesson_detail", parameters: { type: "object" } }
}];
const mockTool = {
  id: "tool-call-1",
  type: "function",
  function: { name: "get_lesson_detail", arguments: '{"lessonId":"1"}' }
};

assert.deepEqual(configuredChatVendors(), []);
assert.deepEqual(configuredChatVendors({ ARK_API_KEY: "ark-test-key" }), []);
assert.deepEqual(configuredChatVendors(env), [
  { id: "doubao", model: "ep-test-endpoint" },
  { id: "deepseek", model: "deepseek-flash" }
]);

const signal = new AbortController().signal;
const doubaoResult = await requestVendorChat(env, "doubao", {
  messages,
  tools: exampleTools,
  maxTokens: 1200,
  signal,
  fetchImpl: async (url, options) => {
    assert.equal(url, "https://ark.cn-beijing.volces.com/api/v3/chat/completions");
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "manual");
    assert.equal(options.headers.Authorization, "Bearer ark-test-key");
    assert.equal(options.signal, signal);
    assert.deepEqual(JSON.parse(options.body), {
      model: "ep-test-endpoint", messages, thinking: { type: "disabled" },
      max_tokens: 1200, tools: exampleTools, tool_choice: "auto"
    });
    return Response.json({ choices: [{ finish_reason: "tool_calls", message: { tool_calls: [mockTool] } }] }, {
      headers: { "x-tt-logid": "ark-request-1" }
    });
  }
});
assert.deepEqual(doubaoResult, {
  reply: "",
  toolCalls: [{ id: "tool-call-1", name: "get_lesson_detail", args: { lessonId: "1" } }],
  requestId: "ark-request-1"
});

const resumedMessages = [
  ...messages,
  { role: "assistant", content: null, tool_calls: [mockTool] },
  { role: "tool", tool_call_id: mockTool.id, content: '{"title":"示例课程"}' }
];
const deepseekResult = await requestVendorChat({ ...env, DEEPSEEK_MODEL: "deepseek-v4-pro" }, "deepseek", {
  messages: resumedMessages,
  fetchImpl: async (url, options) => {
    assert.equal(url, "https://api.deepseek.com/chat/completions");
    assert.equal(options.headers.Authorization, "Bearer deepseek-test-key");
    assert.deepEqual(JSON.parse(options.body), {
      model: "deepseek-v4-pro", messages: resumedMessages, thinking: { type: "disabled" }
    });
    return Response.json({ id: "deepseek-request-1", choices: [{ finish_reason: "stop", message: { content: "  示例课程  " } }] });
  }
});
assert.deepEqual(deepseekResult, { reply: "示例课程", toolCalls: [], requestId: "deepseek-request-1" });

const freeMode = { ...env, CHAT_VENDOR_MODE: "free", DEEPSEEK_MODEL: "deepseek-v4-pro" };
assert.deepEqual(configuredChatVendors(freeMode), []);
await assert.rejects(requestVendorChat(freeMode, "deepseek", { messages, fetchImpl: assert.fail }), {
  message: "AGENT_NOT_CONFIGURED"
});

const freeEnv = { ...freeMode, APINEX_API_KEY: "apinex-test-key" };
assert.deepEqual(configuredChatVendors(freeEnv), [{ id: "deepseek", model: "free/deepseek-v4.1-flash" }]);
await assert.rejects(requestVendorChat(freeEnv, "doubao", { messages, fetchImpl: assert.fail }), {
  message: "AGENT_NOT_CONFIGURED"
});
const freeToolResult = await requestVendorChat(freeEnv, "deepseek", {
  messages,
  tools: exampleTools,
  fetchImpl: async (url, options) => {
    assert.equal(url, "https://api.apinex.bond/v1/chat/completions");
    assert.equal(options.headers.Authorization, "Bearer apinex-test-key");
    assert.deepEqual(JSON.parse(options.body), {
      model: "free/deepseek-v4.1-flash", messages, thinking: { type: "disabled" },
      tools: exampleTools, tool_choice: "auto"
    });
    return Response.json({ choices: [{ finish_reason: "tool_calls", message: { tool_calls: [mockTool] } }] });
  }
});
assert.deepEqual(freeToolResult.toolCalls, [{ id: "tool-call-1", name: "get_lesson_detail", args: { lessonId: "1" } }]);
await assert.rejects(requestVendorChat(freeEnv, "deepseek", {
  messages: resumedMessages, fetchImpl: async () => new Response(null, { status: 429 })
}), { message: "RATE_LIMITED" });

const sampleArkKey = "ark-00000000-0000-4000-8000-000000000000-example";
const sampleDeepSeekKey = "sk-" + "0".repeat(32);
const reversed = { ...env, ARK_API_KEY: sampleDeepSeekKey, DEEPSEEK_API_KEY: sampleArkKey };
for (const [vendor, expected] of [["doubao", sampleArkKey], ["deepseek", sampleDeepSeekKey]]) {
  await requestVendorChat(reversed, vendor, {
    messages,
    fetchImpl: async (_url, options) => {
      assert.equal(options.headers.Authorization, `Bearer ${expected}`);
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: "OK" } }] });
    }
  });
}
await assert.rejects(requestVendorChat({ ...env, ARK_API_KEY: sampleDeepSeekKey }, "doubao", {
  messages,
  fetchImpl: assert.fail
}), { message: "AGENT_NOT_CONFIGURED" });

const vendorFailures = [
  ["doubao", 429, "ModelAccountRpmRateLimitExceeded", "RATE_LIMITED"],
  ["doubao", 429, "QuotaExceeded.AgentPlanQuotaExceeded", "QUOTA_EXHAUSTED"],
  ["doubao", 429, "SetLimitExceeded", "QUOTA_EXHAUSTED"],
  ["doubao", 403, "OperationDenied.ServiceOverdue", "QUOTA_EXHAUSTED"],
  ["doubao", 404, "ModelNotOpen", "MODEL_NOT_ENABLED"],
  ["deepseek", 429, "rate_limit_error", "RATE_LIMITED"],
  ["deepseek", 402, "insufficient_balance", "QUOTA_EXHAUSTED"],
  ["deepseek", 401, "invalid_api_key", "AGENT_NOT_CONFIGURED"],
  ["deepseek", 503, "overloaded", "UPSTREAM_UNAVAILABLE"]
];
for (const [provider, status, vendorCode, expected] of vendorFailures) {
  await assert.rejects(requestVendorChat(env, provider, {
    messages,
    fetchImpl: async () => Response.json({ error: { code: vendorCode } }, { status, headers: { "retry-after": "7" } })
  }), (error) => error.message === expected && error.upstreamStatus === status
    && (error.statusCode === 503 || error.retryAfterMs === 7000));
}

const badChoices = [
  { finish_reason: "length", message: { tool_calls: [mockTool] } },
  { finish_reason: "tool_calls", message: { tool_calls: [mockTool, { ...mockTool, id: "second", function: { ...mockTool.function, arguments: '{"incomplete"' } }] } },
  { finish_reason: "tool_calls", message: { tool_calls: [mockTool, mockTool] } }
];
for (const item of badChoices) {
  await assert.rejects(requestVendorChat(env, "deepseek", {
    messages, tools: exampleTools, fetchImpl: async () => Response.json({ choices: [item] })
  }), { message: "EMPTY_RESPONSE" });
}

await assert.rejects(requestVendorChat(env, "deepseek", {
  messages,
  fetchImpl: async () => new Response("busy", { status: 429 })
}), { message: "RATE_LIMITED" });
await assert.rejects(requestVendorChat(env, "doubao", {
  messages,
  fetchImpl: async () => new Response("gateway broken")
}), { message: "UPSTREAM_UNAVAILABLE" });

console.log("Chat vendor adapter tests passed");
