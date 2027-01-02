"use strict";

const assert = require("node:assert/strict");
const { page, longHistory } = require("./agent-retrieval.test.cjs");
const { estimateTokens, tokenBudget } = require("../js/agent-context.js");

function fixture(fetch) {
  const w = page("https://worker.test", fetch);
  w.ENGLISH_LESSONS = [
    { number: 1, id: "one", title: "水果",
      words: [{ english: "pineapple" }, { english: "apple", chinese: "苹果" }, { english: "password: private value" }],
      sentences: [{ english: "She likes an apple." }] },
    { number: 2, id: "two", title: "出行",
      words: [{ english: "airport" }, { english: "flight" }, { english: "late" }],
      sentences: [{ english: "The flight was delayed." }, { english: "The flight was full." }],
      studyNotes: [{ title: "被动语态", description: "be + past participle" }] },
    { number: 12, id: "twelve", title: "餐饮",
      words: [{ english: "delicious" }, { english: "restaurant" }], sentences: [{ english: "It was tasty." }] },
    { number: 15, id: "fifteen", title: "password: never transmit", words: [{ english: "redacted" }] }
  ];
  w.IELTSKnowledge = { documents: () => [
    { setId: "l01", source: "听力 · 地图", text: "方位提示", wrong: false, answer: "NOT FOR CONTEXT" },
    { setId: "l02", source: "听力 · 表格", text: "拼写提示", wrong: true },
    { setId: "a01", source: "阅读 · 标题", text: "概括段意", wrong: true }
  ] };
  w.IELTSPracticeSets = [{ id: "l01", questions: [{ number: 1, answer: "DO NOT REVEAL" }] }];
  return w;
}

async function lexical() {
  const w = fixture();
  const { find, prepare, search, references } = w.XiaoHeRetrieval;
  const { candidates, rank, scope } = w.XiaoHeRanking;
  const { rows } = candidates("cider", [{ text: "cider" }, { text: "cider and many other words" }, { text: "tea" }]);
  assert.ok(rows[0].bm25 > rows[1].bm25 && rows[1].bm25 > rows[2].bm25);
  assert.equal(rows[2].bm25, 0);
  assert.equal(rank("pear", [{ text: "pearl", semantic: 0.62 }]).length, 0, "substring and weak vector");
  assert.equal(rank("pear", ["leaf", "sun", "room"].map(text => ({ text, semantic: 1 }))).length, 0,
    "a constant embedding supplies no ranking evidence");
  assert.equal(rank("pear", [{ text: "梨子", semantic: 0.91 }])[0].text, "梨子", "vector-only candidate");
  assert.equal(rank("pear", [{ text: "fruit", semantic: 0.99 }, { text: "pear" }])[0].text, "pear");
  assert.equal(rank("go to", [{ text: "go" }, { text: "go to" }])[0].text, "go to");
  assert.equal(rank("in 的用法", [{ text: "in" }, { text: "into" }])[0].text, "in");
  assert.equal(rank("解释 'the'", [{ text: "the" }, { text: "them" }]).length, 1);
  assert.deepEqual(Array.from(scope("第十二课和第2课").numbers), [12, 2]);
  assert.deepEqual(Array.from(scope('lessons 2 and 12, translate "lesson 3"').numbers), [2, 12]);
  assert.equal((await find("apple")).hits[0].text, "apple 苹果");
  assert.doesNotMatch(JSON.stringify((await find("apple")).hits), /pineapple/);
  assert.equal((await find("给我 apple 的例句")).hits[0].text, "She likes an apple.");
  assert.deepEqual(Array.from((await find("航班延误")).hits, h => h.text), ["The flight was delayed."]);
  assert.equal((await search("好吃"))[0].id, "twelve");
  assert.equal((await search("passive"))[0].notes[0].title, "被动语态");
  const question = await prepare("请在课程里查一下航班延误的例句", []);
  assert.deepEqual(Array.from(question.evidence.sources), ["第2课 · 出行"]);
  assert.equal(question.evidence.requested, true);
  assert.equal(question.evidence.confidence, "medium");
  assert.equal(question.context.relevantLessons[0].sentences[0].english, "The flight was delayed.");
  assert.doesNotMatch(JSON.stringify(question), /never transmit|private value/);
  const twelfth = await prepare("第十二课的单词有哪些？", []);
  assert.equal(twelfth.context.relevantLessons[0].words.length, 2);
  assert.deepEqual(Array.from(twelfth.context.lessonIndex, lesson => lesson.number), [12]);
  assert.deepEqual(Array.from((await find("请总结第2课")).hits, h => h.text).slice(0, 4),
    ["出行", "airport", "The flight was delayed.", "被动语态 be + past participle"]);
  const absent = await prepare("第2课有 apple 吗？", []);
  assert.equal(absent.context.relevantLessons.length, 0);
  assert.equal(absent.evidence.confidence, "low");
  assert.match(absent.context.retrievalNotice, /没有找到/);
  assert.equal((await find("第99课有哪些内容")).hits.length, 0);
  assert.equal((await find("量子隧穿")).confidence, "low");
  assert.equal((await prepare("你好", [])).context.retrievalNotice, undefined);
  for (const query of ["不要查课程，解释 apple", "不要查知识库，解释 apple", "Do not use tools. Explain apple."]) {
    const no = await prepare(query, []);
    assert.equal(no.evidence.sources.length, 0, query);
    assert.equal(no.context.lessonIndex.length, 0, query);
    assert.equal(no.context.retrievalNotice, undefined, query);
  }
  const exam = await prepare("雅思听力 L01 有什么题型？", []);
  assert.equal(exam.context.ieltsKnowledge.length, 1);
  assert.equal(exam.context.ieltsKnowledge[0].text, "方位提示");
  assert.equal(exam.context.lessonIndex.length, 0);
  assert.doesNotMatch(JSON.stringify(exam), /NOT FOR CONTEXT|DO NOT REVEAL/);
  assert.equal((await references("IELTS reading mistakes"))[0].text, "概括段意");
  assert.equal((await references("雅思听力错题"))[0].text, "拼写提示");
  for (const query of ["雅思 L99", "雅思阅读 L01", "不要查雅思知识库", "不要用历史，查雅思听力错题"]) {
    assert.equal((await references(query)).length, 0, query);
  }
}

async function toolScope() {
  const batches = [];
  const w = fixture(async (_url, { body }) => {
    const { texts } = JSON.parse(body);
    batches.push(...texts);
    return Response.json({ model: "fixture", data: texts.map((text, i) => i ? [0, 1] : [1, 0]) });
  });
  const { execute } = w.XiaoHeTools;
  const search = (message, query) => execute({ name: "search_course", args: { query } }, { message });
  const list = async message => Array.from((await execute({ name: "list_lessons" }, { message })).lessons, row => row.number);
  const detail = (message, lesson) => execute({ name: "get_lesson_detail", args: { lesson } }, { message });
  w.XiaoHeRetrieval.setEnabled(true);
  const excluded = await search("只查第2课有没有 apple", "apple");
  assert.equal(excluded.words.length + excluded.sentences.length, 0);
  assert.equal(excluded.related, undefined);
  assert.doesNotMatch(batches.join(" "), /pineapple|水果|喜欢|餐饮|delicious/);
  w.XiaoHeRetrieval.setEnabled(false);
  assert.equal((await detail("只查第2课", "one")).error, "TARGET_MISMATCH");
  assert.equal((await detail("只查第2课", "第二课")).lesson.id, "two");
  assert.deepEqual(await list("对比第一课和第十二课"), [1, 12]);
  assert.deepEqual(await list("查第1课，别查第2课，查第12课"), [1, 12]);
  assert.deepEqual(await list("不是第1课，是第2课"), [2]);
  assert.deepEqual(await list("Compare lessons 1, 2 and 12. Do not search lesson 1."), [2, 12]);
  assert.deepEqual(await list("我刚学了第1课，列出第2课的单词"), [2]);
  assert.equal((await search("我刚上了第1课，在所有课程里找 flight", "flight")).words[0].lessonId, "two");
  assert.equal((await search("不要查课程，找第2课的 flight", "flight")).error, "ACTION_NOT_REQUESTED");
  assert.equal((await search("不要查知识库，解释 flight", "flight")).error, "ACTION_NOT_REQUESTED");
  assert.equal((await search("别查第1课", "apple")).error, "ACTION_NOT_REQUESTED");
  assert.equal((await search("不要查第1课，只查第2课的 flight", "flight")).related[0].id, "two");
  const mixed = await w.XiaoHeRetrieval.prepare("不要查第1课，只查第2课的例句", []);
  assert.deepEqual(Array.from(mixed.context.relevantLessons, row => row.number), [2]);
  assert.deepEqual(Array.from(mixed.context.lessonIndex, row => row.number), [2]);
  const contextual = await w.XiaoHeRetrieval.prepare("我刚学了第1课，找第2课里的例句", []);
  assert.deepEqual(Array.from(contextual.context.relevantLessons, row => row.number), [2]);
}

async function retrievalAndMemory() {
  const calls = [];
  const w = fixture(async (_url, { body }) => {
    const { texts } = JSON.parse(body);
    calls.push(texts);
    const data = texts.map(text => text === "小吃" || text === "delicious" ? [1, 0] : [0, 1]);
    return Response.json({ model: "@cf/baai/bge-m3", data });
  });
  const { prepare, find, setEnabled } = w.XiaoHeRetrieval;
  const signal = new AbortController().signal;
  const recalls = [];
  const facts = [{ text: "买过沙拉", updatedAt: Date.now() }, { text: "练声三次", pinned: true, updatedAt: 1 },
    { text: "早已撤回", updatedAt: Date.now() }, { text: "上个学期", updatedAt: 1 }];
  w.localStorage.setItem("hexin-xiaohe-memory:v1", JSON.stringify({ facts }));
  w.XiaoHeMemorySearch = {
    async recall(query, options) {
      recalls.push({ query, ...options });
      w.localStorage.setItem("hexin-xiaohe-memory:v1", JSON.stringify({ facts: facts.filter(f => f.text !== "早已撤回") }));
      return facts.filter(f => !f.pinned).map(f => ({ kind: "facts", text: f.text, score: 0.96 }));
    }
  };
  await prepare("小吃", []);
  assert.equal(recalls.length, 0);
  setEnabled(true);
  const result = await prepare("小吃", [], { signal });
  assert.equal(result.context.relevantLessons[0].id, "twelve");
  assert.deepEqual(Array.from(result.context.memory.facts), ["买过沙拉", "练声三次"]);
  assert.equal(recalls[0].model, "@cf/baai/bge-m3");
  assert.equal(recalls[0].signal, signal);
  assert.deepEqual(Array.from(recalls[0].vector), [1, 0]);
  assert.equal(calls.flat().filter(item => item === "小吃").length, 1);
  assert.doesNotMatch(JSON.stringify(calls), /never transmit|private value|上个学期|早已撤回|买过沙拉|练声三次/);
  assert.doesNotMatch(JSON.stringify(result), /vector|早已撤回|上个学期/);
  for (const query of ["不要用历史，查课程", "不用工具，讲语法", "password: private value"]) await prepare(query, []);
  assert.equal(recalls.length, 1);
  const options = { systemPrompt: "", tools: [], maxTokens: 440, outputTokens: 1 };
  const limited = await prepare("小吃", [], options);
  const budget = tokenBudget("小吃", options).available * 0.16;
  assert.ok(Object.values(limited.context.memory).flat().reduce((n, t) => n + 8 + estimateTokens(t), 0) <= budget);
  w.XiaoHeMemorySearch.recall = async () => { throw new Error("optional lookup unavailable"); };
  assert.equal((await prepare("小吃", [])).context.relevantLessons[0].id, "twelve");
  const controller = new AbortController();
  controller.abort();
  assert.equal((await find("apple", { signal: controller.signal })).hits.length, 0);

  const changed = fixture(async (_url, { body }) => {
    const { texts } = JSON.parse(body);
    changed.ENGLISH_LESSONS = [];
    changed.IELTSKnowledge.documents = () => [];
    return Response.json({ model: "fixture", data: texts.map(() => [1, 0]) });
  });
  changed.XiaoHeRetrieval.setEnabled(true);
  assert.equal((await changed.XiaoHeRetrieval.find("apple")).hits.length, 0, "records deleted while waiting");

  // Enabling course search alone never authorizes personal text embeddings.
  const batches = [];
  const basic = fixture(async (_url, { body }) => {
    const { texts } = JSON.parse(body);
    batches.push(...texts);
    return Response.json({ model: "fixture", data: texts.map(() => [1, 0]) });
  });
  basic.XiaoHeRetrieval.setEnabled(true);
  basic.XiaoHeMemory.remember("facts", "我的社区图书馆在公园旁。");
  const recalled = await basic.XiaoHeRetrieval.prepare("flight delay", longHistory());
  assert.match(JSON.stringify(recalled.context.historySummary), /航班晚点/);
  assert.ok(batches.includes("flight delay"));
  assert.ok(batches.includes("The flight was delayed."));
  assert.doesNotMatch(batches.join(" "), /图书馆|航班晚点|练习时间|窗外|天气/);
}

(async () => {
  await lexical();
  await toolScope();
  await retrievalAndMemory();
  console.log("BM25, bilingual reranking, scoped evidence, IELTS safety and active memory recall passed.");
})().catch(error => { console.error(error); process.exitCode = 1; });
