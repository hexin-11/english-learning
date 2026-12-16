import assert from "node:assert/strict";
import worker from "../worker/src/index.mjs";

const workersModel = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const workersCalls = [];
const env = {
  GEMINI_API_KEY: "gemini-secret",
  GEMINI_MODEL: "gemini-test",
  GROQ_API_KEY: "groq-secret",
  GROQ_MODEL: "qwen-test",
  AI: {
    async run(model, input) {
      workersCalls.push({ model, input });
      if (input.tools) {
        return { tool_calls: [{ name: "get_lesson_detail", arguments: { lesson: "第八课" } }] };
      }
      return { response: "已根据课程和错词完成总结。" };
    }
  },
  ALLOWED_ORIGINS: "https://hexin-11.github.io"
};
const headers = {
  Origin: "https://hexin-11.github.io",
  "Content-Type": "application/json",
  "CF-Connecting-IP": "203.0.113.200"
};

function chat(body, chatEnv = env, path = "/api/chat") {
  return worker.fetch(new Request(`https://worker.test${path}`, {
    method: "POST", headers, body: JSON.stringify(body)
  }), chatEnv);
}

async function streamEvents(response) {
  assert.equal(response.status, 200);
  return (await response.text()).trim().split("\n").map(JSON.parse);
}

function geminiText(text) {
  return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
}

const health = await (await worker.fetch(new Request("https://worker.test/health", { headers }), env)).json();
assert.equal(health.provider, "gemini+cloudflare-workers-ai+groq");
assert.deepEqual(health.providers, { groq: true, cloudflareWorkersAI: true, gemini: true, doubao: false, deepseek: false });
assert.equal(health.textModel, "gemini-test");

const trace = Array.from({ length: 8 }, (_, index) => {
  const id = `call-${index + 1}`;
  const name = index === 7 ? "get_review_material" : "get_lesson_detail";
  const args = index === 7 ? { limit: 3 } : { lesson: `lesson-${index + 1}` };
  const result = index === 7 ? { ok: true, mistakes: ["pronunciation"] } : { ok: true, title: `Lesson ${index + 1}` };
  return { calls: [{ id, name, args }], results: [{ id, name, result }] };
});

const originalFetch = globalThis.fetch;
try {
  let upstreamRequests = [];
  globalThis.fetch = async (url, options) => {
    upstreamRequests.push({ url: String(url), options });
    return geminiText("Hello from Gemini");
  };
  const primaryResponse = await chat({ message: "Hi", continuationProvider: "cloudflare-workers-ai" });
  assert.equal(primaryResponse.status, 200);
  assert.equal((await primaryResponse.json()).provider, "gemini");
  assert.match(upstreamRequests[0].url, /generativelanguage\.googleapis\.com/);
  assert.equal(workersCalls.length, 0);

  upstreamRequests = [];
  globalThis.fetch = async (url, options) => {
    upstreamRequests.push({ url: String(url), options });
    return Response.json({ error: { status: "RESOURCE_EXHAUSTED" } }, { status: 429 });
  };
  const fallbackResponse = await chat({ message: "继续复习", trace: trace.slice(0, 7) });
  assert.equal(fallbackResponse.status, 200);
  const fallback = await fallbackResponse.json();
  assert.equal(fallback.provider, "cloudflare-workers-ai");
  assert.deepEqual(fallback.toolCalls, [{ id: "workers_call_8_1", name: "get_lesson_detail", args: { lesson: "第八课" } }]);
  assert.equal(upstreamRequests.length, 1);
  assert.equal(workersCalls[0].model, workersModel);
  assert.ok(workersCalls[0].input.tools.some((tool) => tool.name === "update_word_state"));
  assert.equal(workersCalls[0].input.tools[0].parameters.type, "object");

  upstreamRequests = [];
  const summary = await streamEvents(await chat({
    message: "根据课程和错词总结",
    history: [{ role: "assistant", content: "我们正在复习。" }],
    trace,
    finalOnly: true,
    continuationProvider: fallback.provider
  }, env, "/api/chat/stream"));
  assert.equal(summary.at(-1).provider, "cloudflare-workers-ai");
  assert.equal(summary.at(-1).reply, "已根据课程和错词完成总结。");
  assert.equal(upstreamRequests.length, 0);
  const summaryInput = workersCalls.at(-1).input;
  assert.equal(summaryInput.tools, undefined);
  assert.equal(summaryInput.messages.find((message) => message.role === "user").content, "根据课程和错词总结");
  assert.deepEqual(summaryInput.messages.filter((message) => message.role === "tool")
    .map((message) => JSON.parse(message.content)), trace.map((round) => round.results[0].result));
  assert.deepEqual(JSON.parse(summaryInput.messages.at(-2).content), {
    name: "get_review_material", arguments: { limit: 3 }
  });

  const interviewFormat = "白鹭面试课用逐题反馈，先给英文回答，再给一句中文反馈。";
  const interviewExample = "I led a volunteer team of seven at the Wisteria Library.";
  const interviewHistory = [
    { role: "user", content: interviewFormat },
    { role: "assistant", content: "我记下这个要求了。" },
    ...Array.from({ length: 16 }, (_, index) => ({
      role: index % 2 === 0 ? "user" : "assistant",
      content: `旅行天气记录第${index + 1}条。${"北边下雨，山路很滑。".repeat(135)}`
    }))
  ];
  const interviewTrace = Array.from({ length: 15 }, (_, index) => {
    const id = `interview-call-${index + 1}`;
    const name = "get_lesson_detail";
    const title = index === 0 ? "白鹭面试课" : `不相关的旅行课程${index}`;
    const lesson = index === 0
      ? { title, sentences: [{ english: interviewExample, chinese: "我曾在紫藤图书馆带领一支七人的志愿者团队。" }] }
      : { title, text: "海边风大，下午可能会下雨，行李里要带雨伞。".repeat(150) };
    return { calls: [{ id, name, args: { lesson: title } }], results: [{ id, name, result: { ok: true, lesson } }] };
  });
  const interviewFallback = await chat({
    message: "用白鹭面试课的内容继续练习，保持逐题反馈。",
    history: interviewHistory,
    trace: interviewTrace,
    continuationProvider: "cloudflare-workers-ai"
  });
  assert.equal(interviewFallback.status, 200);
  assert.equal((await interviewFallback.json()).provider, "cloudflare-workers-ai");
  const interviewInput = workersCalls.at(-1).input;
  assert.ok(interviewInput.tools.length > 0);
  const interviewContext = interviewInput.messages.map(({ content }) => content).join("\n");
  assert.ok(interviewContext.includes(interviewFormat), "fallback keeps the relevant early user constraint");
  assert.ok(interviewContext.includes(interviewExample), "fallback keeps a relevant result from the earliest tool round");
  assert.ok(Buffer.byteLength(JSON.stringify(interviewInput)) <= 28 * 1024, "bounded input includes the tool schemas");

  globalThis.fetch = async () => Response.json({ error: { status: "UNAVAILABLE" } }, { status: 503 });
  const streamEnv = { ...env, GEMINI_MODEL: "gemini-stream-test" };
  const unavailable = await streamEvents(await chat({ message: "继续复习", trace, finalOnly: true }, streamEnv, "/api/chat/stream"));
  assert.equal(unavailable.at(-1).provider, "cloudflare-workers-ai");

  globalThis.fetch = async () => new Response([
    { candidates: [{ content: { parts: [{ text: "临时文字" }] } }] },
    { error: { code: 503, status: "UNAVAILABLE" } }
  ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "Content-Type": "text/event-stream" } });
  const recovered = await streamEvents(await chat({ message: "继续复习", trace, finalOnly: true }, streamEnv, "/api/chat/stream"));
  assert.deepEqual(recovered.filter((event) => event.type === "delta").map((event) => event.text), ["临时文字"]);
  assert.equal(recovered.at(-1).reply, "已根据课程和错词完成总结。");
  assert.equal(recovered.at(-1).provider, "cloudflare-workers-ai");

  globalThis.fetch = async () => new Response(`data: ${JSON.stringify({
    candidates: [{ content: { parts: [{ text: "未完成的回答" }] } }]
  })}\n\n`, { headers: { "Content-Type": "text/event-stream" } });
  const interrupted = await streamEvents(await chat({ message: "继续复习", trace, finalOnly: true }, streamEnv, "/api/chat/stream"));
  assert.equal(interrupted.at(-1).provider, "cloudflare-workers-ai");

  const image = { mimeType: "image/jpeg", data: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64") };
  const callsBeforeImage = workersCalls.length;
  globalThis.fetch = async (url, options) => {
    assert.match(String(url), /generativelanguage\.googleapis\.com/);
    assert.deepEqual(JSON.parse(options.body).contents[0].parts[1].inlineData, image);
    return geminiText("图片中有一个单词。");
  };
  const imageResponse = await chat({ message: "读图", image, trace, continuationProvider: "cloudflare-workers-ai" });
  assert.equal((await imageResponse.json()).provider, "gemini");
  const imageWithoutGemini = await chat({ message: "读图", image }, { ...env, GEMINI_API_KEY: "" });
  assert.equal(imageWithoutGemini.status, 503);
  assert.equal(workersCalls.length, callsBeforeImage);

  globalThis.fetch = async (url, options) => {
    if (String(url).includes("generativelanguage.googleapis.com")) return Response.json({}, { status: 503 });
    assert.equal(String(url), "https://api.groq.com/openai/v1/chat/completions");
    assert.equal(options.headers.Authorization, "Bearer groq-secret");
    assert.equal(JSON.parse(options.body).model, "qwen-test");
    return Response.json({ choices: [{ message: { content: "Hello from Groq" } }] });
  };
  const lastFallback = await chat({ message: "Hi" }, { ...env, AI: { run() { throw new Error("unavailable"); } } });
  assert.equal((await lastFallback.json()).provider, "groq");

  const vendorEnv = {
    GEMINI_API_KEY: "mock-gemini",
    GEMINI_MODEL: "gemini-vendor-test",
    ARK_API_KEY: "mock-doubao",
    ARK_MODEL: "test-endpoint",
    DEEPSEEK_API_KEY: "mock-deepseek",
    DEEPSEEK_MODEL: "deepseek-vendor-test",
    ALLOWED_ORIGINS: env.ALLOWED_ORIGINS
  };
  const vendorsUsed = [];
  let deepseekBody;
  let exhausted = false;
  globalThis.fetch = async (url, options) => {
    const host = new URL(url).host;
    vendorsUsed.push(host);
    if (host === "generativelanguage.googleapis.com") {
      return Response.json({ error: { status: "RESOURCE_EXHAUSTED" } }, { status: 429, headers: { "Retry-After": "60" } });
    }
    if (host === "ark.cn-beijing.volces.com") {
      return Response.json({ error: { code: "AccountQuotaExceeded" } }, { status: 429 });
    }
    assert.equal(host, "api.deepseek.com");
    deepseekBody = JSON.parse(options.body);
    if (exhausted) return Response.json({ error: { message: "Insufficient Balance" } }, { status: 402 });
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: "复习任务完成。" } }] });
  };
  const vendorRequest = { message: "继续复习", trace: trace.slice(-1), earlierSteps: "已经读过第一课和第一组错词" };
  const vendorAnswer = await streamEvents(await chat(vendorRequest, vendorEnv, "/api/chat/stream"));
  assert.equal(vendorAnswer.at(-1).provider, "deepseek");
  assert.deepEqual(vendorsUsed, ["generativelanguage.googleapis.com", "ark.cn-beijing.volces.com", "api.deepseek.com"]);
  assert.match(deepseekBody.messages.find((message) => message.role === "user").content, /已经读过第一课和第一组错词/);
  const replay = deepseekBody.messages.slice(-2);
  assert.equal(replay[0].tool_calls[0].id, replay[1].tool_call_id);
  assert.deepEqual(JSON.parse(replay[1].content), trace.at(-1).results[0].result);

  vendorsUsed.length = 0;
  exhausted = true;
  const unavailableModels = await chat(vendorRequest, vendorEnv);
  assert.equal(unavailableModels.status, 429);
  const capacity = await unavailableModels.json();
  assert.equal(capacity.error, "MODEL_CAPACITY_UNAVAILABLE");
  assert.ok(capacity.retryAfterMs > 0);
  assert.deepEqual(vendorsUsed, ["api.deepseek.com"]);
  const waitResponse = await chat(vendorRequest, vendorEnv);
  assert.equal(waitResponse.status, 429);
  assert.deepEqual(vendorsUsed, ["api.deepseek.com"]);

  let geminiResumeBody;
  globalThis.fetch = async (_url, options) => {
    geminiResumeBody = JSON.parse(options.body);
    return geminiText("继续处理。");
  };
  const mixedTrace = [
    { ...trace[0], provider: "deepseek" },
    { ...trace[1], provider: "gemini", calls: [{ ...trace[1].calls[0], signature: "example-thought-signature" }] }
  ];
  assert.equal((await chat({ message: "继续处理", trace: mixedTrace }, { ...env, GEMINI_MODEL: "gemini-handoff-test" })).status, 200);
  const geminiParts = geminiResumeBody.contents.flatMap((entry) => entry.parts);
  assert.ok(geminiParts.some((part) => part.text?.includes("Lesson 1")));
  assert.deepEqual(geminiParts.filter((part) => part.functionCall).map((part) => part.functionCall.id), [trace[1].calls[0].id]);
  assert.equal(geminiParts.find((part) => part.functionCall).thoughtSignature, "example-thought-signature");
} finally {
  globalThis.fetch = originalFetch;
}

console.log("Cloudflare model fallback tests passed.");
