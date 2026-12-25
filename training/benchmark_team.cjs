"use strict";
// Offline measurement. Use the actual coordinator and tutor, and only synthetic lesson data.
const { performance } = require("node:perf_hooks");
const { page } = require("../tests/agent-retrieval.test.cjs");
const { pythonService, tutorProfile, tutorReply } = require("../server/local-tutor");

async function benchmark() {
  const tools = await import("../worker/src/tools.mjs");
  const service = pythonService(tutorProfile({ XIAOHE_TUTOR_MODEL: "dual-r7" }).args);
  const cases = [
    "用第1课的两个单词出两道填空题。",
    "用第1课的单词出两道填空题，先不要答案。",
    "讲解第1课的两个单词，再出两道填空题，先不要答案。"
  ];
  const results = [];
  let usage;
  const counted = {
    async run(request) {
      const result = await service.run(request, 90000);
      usage.push({ role: request.teamRole, ...result.usage });
      return result;
    }
  };
  const w = page("https://worker.test", async (url, options) => {
    if (url !== "https://worker.test/api/chat/stream") throw Error("Only simulated requests are supported");
    const body = JSON.parse(options.body);
    const result = await tutorReply(counted, tools, body, body.message, 60000);
    return new Response(JSON.stringify({type:"done", ...result}) + "\n");
  });
  w.ENGLISH_LESSONS = [{ number: 1, id: "a", title: "Colors", words: [
    { english: "green", chinese: "绿色" }, { english: "red", chinese: "红色" }
  ] }];
  const agents = w.XiaoHeTeam;
  async function timed(question, optimized, run) {
    w.XiaoHeTeam = optimized ? agents : { ...agents, vocabularyPractice: () => "" };
    usage = [];
    const started = performance.now();
    const task = w.newToolTask(question, [], null);
    const response = await w.runToolTask(task, null, {});
    if (!response.reply) throw Error("No reply");
    const ms = Math.round((performance.now() - started) * 100) / 100;
    results.push({ question, optimized, run, ms, usage, reply: response.reply });
  }
  try {
    // Exclude cold-start time from each comparison.
    await service.run({ messages: [{ role: "user", content: "Hello." }], tools: [], maxTokens: 16 }, 90000);
    for (let run = 1; run <= 3; run++) {
      for (const optimized of run % 2 ? [false, true] : [true, false]) {
        for (const question of cases) await timed(question, optimized, run);
      }
    }
    console.log(JSON.stringify(results, null, 2));
  } finally {
    service.stop();
  }
}
benchmark().catch(error => { console.error(error); process.exitCode = 1; });
