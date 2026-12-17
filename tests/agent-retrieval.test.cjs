const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const XiaoHeContext = require("../js/agent-context.js");
const XiaoHeToolContext = require("../js/agent-tool-context.js");

function page(endpoint, fetch) {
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
  const sandbox = vm.createContext({ window, fetch, AbortController, TextDecoder, CustomEvent: class {},
    document: { readyState: "loading", addEventListener() {}, querySelector: () => null } });
  for (const name of ["agent-memory", "agent-tools", "agent-retrieval", "agent"]) {
    let script = fs.readFileSync(path.resolve(__dirname, "../js", name + ".js"), "utf8");
    if (name === "agent") script = script.replace(/\}\)\(\);\s*$/, "Object.assign(window,{newToolTask,runToolTask});})();");
    vm.runInContext(script, sandbox, { filename: name });
  }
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

module.exports = { page, longHistory, recall };
if (require.main === module) test().catch((error) => { console.error(error); process.exitCode = 1; });
