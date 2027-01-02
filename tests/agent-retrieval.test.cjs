const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const loadAgent = require("./agent-graph-vm.cjs");
const XiaoHeContext = require("../js/agent-context.js");
const XiaoHeToolContext = require("../js/agent-tool-context.js");

function page(endpoint, fetch, clock = Date) {
  const records = new Map();
  const window = {
    XiaoHeContext, XiaoHeToolContext, APP_CONFIG: { agentApiBase: endpoint },
    owner: "guest", AccountWorkspace: { currentOwner: () => window.owner },
    location: { hash: "" }, setTimeout, clearTimeout, dispatchEvent() {},
    localStorage: {
      getItem: (key) => records.get(key) ?? null, setItem: (key, value) => records.set(key, value),
      removeItem: (key) => records.delete(key)
    },
    ENGLISH_LESSONS: [
      { number: 1, id: "a", title: "Food", words: [{ english: "delicious" }] },
      { number: 2, id: "b", title: "Travel", sentences: [{ english: "航班晚点了" }] },
      { number: 3, id: "c", title: "Time", words: [{ english: "yesterday" }] }
    ]
  };
  const sandbox = vm.createContext({ window, fetch, Date: clock, AbortController, TextDecoder, CustomEvent: class {},
    document: { readyState: "loading", addEventListener() {}, querySelector: () => null } });
  const source = name => fs.readFileSync(path.resolve(__dirname, "../js", name + ".js"), "utf8");
  for (const name of ["agent-memory", "agent-tools", "agent-ranking", "agent-retrieval", "agent-team"]) {
    vm.runInContext(source(name), sandbox, { filename: name });
  }
  loadAgent(source("agent").replace(/\}\)\(\);\s*$/, "Object.assign(window,{newToolTask,runToolTask,loadPendingTask});})();"), sandbox);
  return window;
}

function longHistory() {
  return [
    { role: "user", content: "航班晚点了" },
    { role: "assistant", content: "在机场等待时可以先看看窗外的风景。".repeat(10) },
    { role: "user", content: "请记住，练习时间是周三下午。" },
    { role: "assistant", content: "收到。" },
    { role: "user", content: "更正，练习时间改为周五早上。" },
    { role: "assistant", content: "知道了。" },
    ...Array.from({ length: 194 }, (_, index) => ({
      role: index % 2 ? "assistant" : "user",
      content: (index % 2 ? "好的，我们聊聊今天的天气。" : "我今天又去了图书馆看书。").repeat(9)
    }))
  ];
}

function revisedHistory() {
  const statements = [
    "练习时间是什么时候？",
    "请记住：我的练习时间是周一下午。",
    "听力时间是周六早上。",
    "更正，练习时间改为周三早上。",
    "听力时间改到周日中午。",
    "请把我的练习时间从周三早上改到周四中午。",
    "练习时间改到周五晚上。练习时间改为周二上午。"
  ];
  const turns = statements.flatMap((content) => [
    { role: "user", content }, { role: "assistant", content: "收到。" }
  ]);
  return [...turns, ...longHistory().slice(6)];
}

async function checkRevisions() {
  const w = page("https://worker.test");
  const history = revisedHistory();
  const saved = JSON.stringify(history);
  w.XiaoHeMemory.remember("facts", "练习时间是周三早上。");
  assert.ok(XiaoHeContext.jsonBytes(history) > XiaoHeContext.HISTORY_BUDGET_BYTES);
  const focus = async (query, turns, status, expected) => {
    const result = await w.XiaoHeRetrieval.prepare(query, turns);
    const entries = (result.context.historySummary || []).filter((item) => item.status);
    assert.deepEqual(Array.from(entries, (item) => item.status), [status], JSON.stringify(entries));
    assert.match(entries[0].text, expected);
    return result;
  };
  const original = await focus("练习时间最初是什么时候？", history, "original", /周一下午/);
  assert.doesNotMatch(JSON.stringify(original), /周三早上|周四中午|周五晚上/);
  const current = await focus("练习时间现在是什么时候？", history, "latest", /周二上午/);
  assert.doesNotMatch(JSON.stringify(current), /周一下午|周三早上|周四中午|周五晚上/);
  await focus("听力时间最初是什么时候？", history, "original", /周六早上/);
  await focus("听力时间现在是什么时候？", history, "latest", /周日中午/);
  const restored = [...history, { role: "user", content: "练习时间改回周一下午。" }];
  await focus("练习时间现在是什么时候？", restored, "latest", /改回周一下午/);
  await focus("练习时间最初是什么时候？", restored, "original", /练习时间是周一下午/);
  assert.equal(JSON.stringify(history), saved);
  assert.match(w.XiaoHeMemory.context().facts[0], /周三早上/);
  const english = ["My lesson time is Monday.", "My lesson time is now Wednesday.",
    "My lesson time was changed to Friday."].map((content) => ({ role: "user", content }));
  await focus("What was my original lesson time?", english, "original", /Monday/);
  await focus("When is my lesson time?", english, "latest", /Friday/);
  const turns = (...values) => values.map((content) => ({ role: "user", content }));
  const from = turns("练习时间从周一改为周三。", "练习时间改到周五。");
  await focus("最初的练习时间是什么时候？", from, "original", /周一$/);
  const unknown = await w.XiaoHeRetrieval.prepare("最初的练习时间是什么时候？",
    turns("练习时间改到周三。", "练习时间改到周五。"));
  assert.ok(!unknown.context.historySummary?.some((item) => item.status));
  const separate = turns("假设，练习时间是周四。", "练习时间是周一。", "口语练习时间是周三。",
    "练习时间改到周五。", "口语练习时间改为周日。", "别把练习时间改为周六。");
  await focus("练习时间最初是什么时候？", separate, "original", /周一/);
  await focus("口语练习时间最初是什么时候？", separate, "original", /周三/);
  await focus("口语练习时间现在是什么时候？", separate, "latest", /周日/);
  const combined = await w.XiaoHeRetrieval.prepare("练习时间和口语练习时间分别定在什么时候？", separate);
  assert.deepEqual(Array.from(combined.context.historySummary.filter((item) => item.status), (item) => item.text),
    ["练习时间改到周五。", "口语练习时间改为周日。"]);
  const ignored = await w.XiaoHeRetrieval.prepare("不要用历史，练习时间是什么时候？", history);
  assert.equal(ignored.history.length, 0);
  assert.equal(ignored.context.historySummary, undefined);
}

async function recall(window) {
  const { XiaoHeRetrieval: retrieval, XiaoHeMemory: memory, XiaoHeTools: tools } = window;
  memory.remember("facts", "航班晚点了。");
  for (let i = 0; i < 20; i++) memory.remember("facts", `第${i}周：${"我在图书馆阅读诗歌。".repeat(6)}`);
  const history = longHistory();
  assert.ok(XiaoHeContext.jsonBytes(history) > XiaoHeContext.HISTORY_BUDGET_BYTES);
  const query = "flight delay";
  const { history: selected, context } = await retrieval.prepare(query, history);
  assert.ok(context.memory.facts.includes("航班晚点了。"), "old memory beyond the former item cap");
  assert.ok(context.memory.facts.length < memory.context().facts.length);
  assert.ok(context.historySummary?.some((m) => m.role === "user" && m.text === "航班晚点了"), "cross-language early episode");
  assert.ok(context.relevantLessons[0].id === "b", JSON.stringify(context.relevantLessons));
  assert.match(JSON.stringify([selected, context.historySummary]), /周五早上/);
  const result = await tools.execute({ name: "search_course", args: { query: "tasty" } });
  assert.equal(result.words.length, 0);
  assert.equal(result.related[0].words[0].english, "delicious");
  return { historyBytes: XiaoHeContext.jsonBytes(history), tokens: XiaoHeContext.estimateTokens(history),
    selectedTokens: XiaoHeContext.estimateTokens({ history: selected, context }),
    languageScore: context.relevantLessons[0].similarity, synonymScore: result.related[0].similarity };
}

async function test() {
  await checkRevisions();
  const calls = [];
  const messages = [];
  const window = page("https://worker.test", async (url, { body }) => {
    if (url.endsWith("/stream")) {
      messages.push(JSON.parse(body));
      return new Response(JSON.stringify({ type: "done", provider: "gemini", reply: "OK" }) + "\n");
    }
    const { texts } = JSON.parse(body);
    assert.ok(texts.length <= 64 && XiaoHeContext.estimateTokens(texts) <= 4096);
    calls.push(texts);
    const data = texts.map((text) => /flight delay|航班晚点/.test(text) ? [1, 0, 0] :
      /tasty|delicious/.test(text) ? [0, 5, 0] : [0, 0, 2]);
    return Response.json({ model: "fixture", data });
  });
  const { XiaoHeRetrieval: retrieval, XiaoHeMemory: memory } = window;
  await retrieval.prepare("flight delay", []);
  assert.equal(calls.length, 0, "cloud embedding requires consent");
  retrieval.setEnabled(true);
  await recall(window);
  const revisions = page("https://worker.test");
  revisions.XiaoHeMemory.observeUserMessage("请记住，练习时间是周三下午。");
  const latest = await revisions.XiaoHeRetrieval.prepare("我之前把练习时间改成了什么时候？", longHistory());
  assert.ok(latest.context.historySummary.some((item) => item.status === "latest" && item.text.includes("周五")));
  assert.doesNotMatch(JSON.stringify(latest), /周三/);
  const original = await revisions.XiaoHeRetrieval.prepare("练习时间最初是什么时候？", longHistory());
  assert.ok(original.context.historySummary.some((item) => item.status === "original" && item.text.includes("周三")));
  const before = calls.length;
  const task = window.newToolTask("flight delay", longHistory(), null);
  await window.runToolTask(task, null, { onTools() {}, onDelta() {} });
  assert.equal(calls.length, before, "cache by exact text");
  assert.match(JSON.stringify(messages[0].context.historySummary), /航班晚点/);
  assert.ok(!JSON.stringify(messages[0]).includes("Float32Array"));
  const privateTurn = await retrieval.prepare("不要用历史和课程，不要调用工具，只造句", longHistory());
  assert.equal(calls.length, before);
  assert.equal(privateTurn.history.length, 0);
  assert.equal(Object.keys(privateTurn.context.memory).length, 0);
  assert.equal(privateTurn.context.lessonIndex.length, 0);
  assert.equal(window.XiaoHeTools.actionPolicy({ name: "lookup_dictionary_word" }, "不用查词典，直接造句").error, "ACTION_NOT_REQUESTED");
  assert.equal(window.XiaoHeTools.actionPolicy({ name: "list_lessons" }, "Do not look up my courses").error, "ACTION_NOT_REQUESTED");
  const sample = page("https://worker.test", async (_url, options) => {
    const { texts } = JSON.parse(options.body);
    assert.ok(!texts.some((s) => s.includes("private value")));
    return Response.json({ model: "fixture", data: texts.map((s) => /tasty|delicious/.test(s) ? [1, 0] : [0, 1]) });
  });
  sample.XiaoHeRetrieval.setEnabled(true);
  sample.ENGLISH_LESSONS = Array.from({ length: 5 }, (_, i) => ({
    id: String(i), number: i + 1, title: "Unit " + i,
    words: Array.from({ length: 32 }, (_, j) => ({ english: i === 4 && j === 31 ? "delicious" : "word" + i + "_" + j }))
  }));
  assert.equal((await sample.XiaoHeRetrieval.search("tasty"))[0].id, "4", "last of 165 records is indexed on cold search");
  const confidential = await sample.XiaoHeRetrieval.prepare("earlier", [
    { role: "user", content: "password: private value" }, { role: "assistant", content: "OK" }
  ]);
  assert.doesNotMatch(JSON.stringify(confidential), /private value/);
  const unique = longHistory().map((m, index) => index ? { ...m, content: m.content + " " + index } : { role: "user", content: "delicious" });
  const recovered = await sample.XiaoHeRetrieval.prepare("tasty", unique);
  assert.match(JSON.stringify(recovered.context.historySummary), /delicious/);
  window.ENGLISH_LESSONS[0].words[0].english = "book";
  const edited = await retrieval.search("tasty");
  assert.equal(edited.length, 0, "obsolete vector must not point to edited content");
  window.ENGLISH_LESSONS = [];
  assert.equal((await retrieval.search("flight delay")).length, 0);
  window.owner = "new";
  assert.equal(retrieval.isEnabled(), false);
  memory.observeUserMessage("不要忘记全部");
  memory.observeUserMessage("请不要记住这里的例句");
  memory.observeUserMessage("翻译：忘记全部");
  memory.observeUserMessage("忘记 alligator");
  assert.equal(memory.context().facts.length, 21);
  window.confirm = () => false;
  assert.equal(memory.observeUserMessage("忘记全部").action, "cancelled");
  assert.equal(memory.context().facts.length, 21);
  const swapped = page("http://127.0.0.1:8787", async () => {
    swapped.owner = "someone-else";
    return Response.json({ model: "fake", data: [] });
  });
  await assert.rejects(swapped.XiaoHeRetrieval.prepare("tasty", []), /TASK_OWNER_CHANGED/);
  const failed = page("http://127.0.0.1:8787", async () => Response.json({}, { status: 429 }));
  assert.equal((await failed.XiaoHeRetrieval.prepare("delicious", [])).context.relevantLessons[0].id, "a");
  console.log("Semantic retrieval, history, privacy and lexical fallback tests passed.");
}

module.exports = { page, longHistory, revisedHistory, recall };
if (require.main === module) test().catch((error) => { console.error(error); process.exitCode = 1; });
