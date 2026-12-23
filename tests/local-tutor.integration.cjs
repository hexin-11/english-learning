// Optional hardware test. Disable all remote providers, including values from .env.local.
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { page, recall, longHistory } = require("./agent-retrieval.test.cjs");
const { tutorProfile } = require("../server/local-tutor");
process.argv.push("--local-tutor");
Object.assign(process.env, { GEMINI_API_KEY: "", GROQ_API_KEY: "", CHAT_VENDOR_MODE: "off" });
const { server } = require("../server/server.js");

async function run() {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const endpoint = "http://127.0.0.1:" + server.address().port;
  const health = await (await fetch(endpoint + "/health")).json();
  assert.ok(health.capabilities.localTutor, "Train the adapter before running the local tutor tests");
  assert.equal(health.model, tutorProfile().model);
  const root = await (await fetch(endpoint)).text();
  assert.match(root, /xiaohe-local-tutor/);
  for (const [, file] of root.matchAll(/(?:src|href)="((?:css|js|data|assets)\/[^"]+)"/g)) {
    const asset = await fetch(endpoint + "/" + file);
    assert.equal(asset.status, 200, file);
    await asset.arrayBuffer();
  }
  for (const file of ["/.env.local", "/server/server.js", "/training/training.json", "/.git/config"]) {
    assert.equal((await fetch(endpoint + file)).status, 404);
  }
  const request = async (url, options) => {
    assert.ok(url.startsWith(endpoint + "/api/"));
    const response = await fetch(url, options);
    if (!response.ok) throw new Error(await response.text());
    return response;
  };
  console.log("MPNet", await recall(page(endpoint, request)));
  const crossLanguage = page(endpoint, request);
  crossLanguage.ENGLISH_LESSONS = [
    { number: 1, id: "x", title: "A", sentences: [{ english: "I missed my connecting flight because my plane arrived late." }] },
    { number: 2, id: "y", title: "B", sentences: [{ english: "I booked a hotel room in London." }] },
    { number: 3, id: "z", title: "C", sentences: [{ english: "I had lunch with my friends." }] }
  ];
  const matched = await crossLanguage.XiaoHeRetrieval.search("飞机晚点让我没赶上下一班航班");
  assert.equal(matched[0]?.id, "x");
  console.log("Cross-language sentence", matched[0].similarity);
  const chat = async (message, trace = [], context = {}, history = []) => {
    const response = await request(endpoint + "/api/chat/stream", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, trace, context, history })
    });
    const result = JSON.parse(await response.text());
    assert.equal(result.provider, "local-qwen");
    assert.equal(result.model, health.model);
    console.log(message, result.model, result.toolCalls, result.reply);
    return result;
  };
  const site = page(endpoint, request);
  const message = "请列出我有哪些课程";
  const { context } = await site.XiaoHeRetrieval.prepare(message, []);
  const answer = await chat(message, [], context);
  assert.equal(answer.toolCalls[0]?.name, "list_lessons");
  const call = answer.toolCalls[0];
  const result = await site.XiaoHeTools.execute(call);
  assert.equal(result.lessons.length, 3);
  const grounded = await chat(message, [{ provider: "local-qwen", calls: [call], results: [
    { id: call.id, name: call.name, result }
  ] }], context);
  assert.match(grounded.reply, /Food|Time|Travel/);
  assert.equal(grounded.toolCalls.length, 0);
  const teaching = await chat("He have a pen. 这句话哪里有错？");
  assert.match(teaching.reply, /He has a pen/i);
  assert.doesNotMatch(teaching.reply, /用 be/);
  const followup = "我之前把练习时间改成了什么时候？";
  const recallContext = await site.XiaoHeRetrieval.prepare(followup, longHistory());
  const remembered = await chat(followup, [], recallContext.context, recallContext.history);
  assert.match(remembered.reply, /周五|星期五|Friday/i);
  const initial = "练习时间最初是什么时候？";
  const earlier = await site.XiaoHeRetrieval.prepare(initial, longHistory());
  assert.match((await chat(initial, [], earlier.context, earlier.history)).reply, /周三|星期三|Wednesday/i);
}

run().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
