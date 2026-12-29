const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const loadAgent = require("./agent-graph-vm.cjs");

const source = (name) => fs.readFileSync(path.join(__dirname, "..", "js", name), "utf8");
const runner = source("agent.js").replace(/\}\)\(\);\s*$/, `
  Object.assign(window, { executeToolCalls, toolCaches });
})();`);

function page() {
  const confirmations = [];
  const answers = [];
  const writes = [];
  const state = { favorites: [], mastered: [], review: [] };
  const window = {
    XiaoHeContext: require("../js/agent-context.js"),
    XiaoHeToolContext: require("../js/agent-tool-context.js"),
    localStorage: { getItem: () => null },
    location: { hash: "" },
    ENGLISH_LESSONS: [
      { id: "airport", number: 1, title: "机场英语", words: [{ english: "apple" }, { english: "banana" }] },
      { id: "hotel", number: 2, title: "酒店英语", words: [] },
      { id: "lounge", number: 12, title: "机场贵宾厅", words: [] }
    ],
    LessonEditor: {
      canEdit: () => true,
      deleteLesson(id) {
        writes.push(id);
        window.ENGLISH_LESSONS = window.ENGLISH_LESSONS.filter((item) => item.id !== id);
      }
    },
    LearningStorage: {
      getState: () => state,
      toggleFavorite(id) {
        writes.push(id);
        state.favorites = state.favorites.includes(id) ? state.favorites.filter((item) => item !== id) : [...state.favorites, id];
      }
    },
    confirm(message) {
      confirmations.push(message);
      return answers.shift() === true;
    }
  };
  const context = vm.createContext({
    window,
    document: { readyState: "loading", addEventListener() {}, querySelector: () => null }
  });
  vm.runInContext(source("agent-tools.js"), context, { filename: "agent-tools.js" });
  loadAgent(runner, context);
  const run = (message, calls, trace = [], options = {}) => window.executeToolCalls(calls, window.toolCaches(trace, message), { message, ...options });
  return { tools: window.XiaoHeTools, window, confirmations, answers, writes, run };
}

const favorite = (word, action = "favorite") => ({ name: "update_word_state", args: { action, word } });
const remove = (lesson) => ({ name: "delete_lesson", args: { lesson } });
const exportLesson = (lesson) => ({ name: "export_lesson", args: { lesson, format: "pdf" } });

(async () => {
  const { tools, confirmations, answers, writes, run } = page();
  for (const message of [
    "暂时不要收藏 apple", "别给我收藏 apple", "不需要收藏 apple", "收藏 apple 吗？", "以前有没有收藏 apple", "我没让你收藏 apple",
    "收藏 apple，还是算了", "如果我说收藏 apple，你会怎么做？", "把「收藏 apple」翻译成英文",
    "Don't favorite apple", "Please don’t favorite apple", "How do I favorite apple?", "My favorite apple",
    "Please favorite apple, never mind", "If you can, favorite apple", "“例子，请帮忙，收藏 apple”"
  ]) {
    assert.equal(tools.matchDirectCommand(message).length, 0, message);
    assert.equal(tools.context(message).requestIntent.explicitAction, false, message);
    const [entry] = await run(message, [favorite("apple")]);
    assert.equal(entry.result.error, "ACTION_NOT_REQUESTED", message);
  }
  assert.equal((await tools.execute(favorite("apple"), { approved: true, message: "别收藏 apple" })).error, "ACTION_NOT_REQUESTED");
  assert.equal((await tools.execute(remove("airport"), { message: "删除第一课" })).error, "CONFIRMATION_REQUIRED");
  assert.equal((await tools.execute(remove("airport"), { message: "删除第一课", approved: true, operationKey: "delete_lesson:hotel" })).error, "TARGET_MISMATCH");
  assert.equal((await tools.execute({ name: "constructor" })).error, "UNKNOWN_TOOL");
  assert.equal((await tools.execute(favorite("banana"), { message: "收藏 apple" })).error, "TARGET_MISMATCH");
  for (const message of ["不要删除第一课", "删除第一课的 apple", "删除机场", "删除这节课", "删除第二课", "删除第一课，别操作",
    "请解释如何删除第一课", "如果要删除，删除第一课", "Translate: “please, delete lesson 1”", "请举例，删除第一课", "yes"]) {
    const [entry] = await run(message, [remove("airport")]);
    assert.equal(entry.result.ok, false, message);
  }
  assert.equal(tools.actionPolicy(remove("机场"), "删除机场").error, "TARGET_MISMATCH");
  assert.equal(tools.actionPolicy(remove("lounge"), "删除第十二课").lesson.id, "lounge");
  assert.equal(tools.actionPolicy(remove("lounge"), "不要删除第十二课，删除第一课").error, "ACTION_NOT_REQUESTED");
  assert.equal(tools.actionPolicy(exportLesson(""), "导出第一课").error, "TARGET_MISMATCH");
  assert.equal(tools.actionPolicy(exportLesson(""), "导出第一课全部单词").error, "TARGET_MISMATCH");
  assert.equal(tools.actionPolicy(exportLesson("airport"), "取消导出第一课").error, "ACTION_NOT_REQUESTED");
  assert.equal(tools.actionPolicy(exportLesson(""), "导出所有课程，别导出第一课").error, "TARGET_MISMATCH");
  assert.equal(tools.actionPolicy(exportLesson("hotel"), "导出第一课").error, "TARGET_MISMATCH");
  assert.equal(tools.actionPolicy(exportLesson("airport"), "导出第一课为 Word").error, "TARGET_MISMATCH");
  assert.equal(tools.actionPolicy(exportLesson("missing"), "导出 missing").error, "TARGET_MISMATCH");
  assert.equal(tools.actionPolicy(exportLesson(""), "导出全部课程").key, "export_lesson:all");
  const rename = { name: "edit_lesson", args: { lesson: "airport", operation: "rename", title: "候机" } };
  assert.equal(tools.actionPolicy(rename, "请把第2课改名为候机").error, "TARGET_MISMATCH");
  assert.equal(tools.actionPolicy(rename, "请把第1课改名为候机").lesson.id, "airport");
  assert.match(tools.describe(rename), /候机/);
  const addWord = { name: "edit_lesson", args: { lesson: "1", operation: "add_word", english: "traveler" } };
  assert.equal(tools.actionPolicy(addWord, "向第一课添加单词 traveler").lesson.id, "airport");
  assert.equal(tools.actionPolicy(addWord, "向第一课添加句子").error, "TARGET_MISMATCH");
  // A new title or a sentence may itself mention a different lesson.
  // Neither the destination nor an explicit edit value can be substituted.
  const edit = (lesson, operation, content) => ({ name: "edit_lesson", args: { lesson, operation,
    [operation === "rename" ? "title" : "english"]: content } });
  for (const [request, operation, content] of [
    ["请把第1课改名为「第2课复习」", "rename", "第2课复习"],
    ["把第1课改名为'第2课复习'", "rename", "第2课复习"],
    ["请把第1课改名为候机吧", "rename", "候机"],
    ["把第一课改成第二课复习", "rename", "第二课复习"],
    ["把《机场英语》改名为“酒店英语”", "rename", "酒店英语"],
    ["把《机场英语》重命名为“候机，登机”", "rename", "候机，登机"],
    ["Rename lesson 1 to Lesson 2 review.", "rename", "Lesson 2 review"],
    ["请向第一课添加例句 “Please open lesson 2.”", "add_sentence", "Please open lesson 2."],
    ["向第一课添加例句 We want to go to lesson 2.", "add_sentence", "We want to go to lesson 2."],
    ["Add the sentence 'Review lesson 2.' to lesson 1.", "add_sentence", "Review lesson 2."],
    ["Add apple to lesson 1.", "add_word", "apple"],
    ["请帮我把apple添加到第一课", "add_word", "apple"],
    ["向第一课添加一个单词 apple（苹果）", "add_word", "apple"],
    ["把单词 traveler 添加到第一课", "add_word", "traveler"],
    ["向第一课添加单词 traveler", "add_word", "traveler"]
  ]) {
    const requested = edit("airport", operation, content);
    const otherLesson = edit("hotel", operation, content);
    const otherValue = edit("airport", operation, "Unexpected");
    assert.equal(tools.actionPolicy(requested, request).lesson?.id, "airport", request);
    assert.equal(tools.requiresConfirmation(requested, request), true);
    const mismatched = await run(request, [otherLesson, otherValue]);
    assert.deepEqual(Array.from(mismatched, (entry) => entry.result.error), ["TARGET_MISMATCH", "TARGET_MISMATCH"], request);
    assert.equal((await tools.execute(otherValue, { message: request, approved: true })).error, "TARGET_MISMATCH");
  }
  assert.equal(tools.actionPolicy(rename, "把第一课改名为候机，别把第二课改名为「第一课」").lesson?.id, "airport");
  assert.equal(tools.actionPolicy(addWord, "向第一课添加例句“Please spell the word traveler.”").error, "TARGET_MISMATCH");
  assert.equal(tools.actionPolicy(addWord, "请向第一课添加一个旅游相关的单词").lesson?.id, "airport");
  assert.equal(tools.actionPolicy(rename, "请帮第一课改名").lesson?.id, "airport");
  assert.equal(tools.actionPolicy(rename, "请把当前课改名为候机").error, "TARGET_MISMATCH");
  const pair = "把第1课改名为候机，然后把第2课改名为入住";
  assert.equal(tools.actionPolicy(edit("airport", "rename", "入住"), pair).error, "TARGET_MISMATCH");
  assert.equal(tools.actionPolicy(edit("hotel", "rename", "入住"), pair).lesson?.id, "hotel");
  assert.equal(tools.actionPolicy({ name: "navigate_to_page", args: { page: "favorites" } }, "别打开收藏").error, "ACTION_NOT_REQUESTED");
  assert.equal(tools.actionPolicy({ name: "navigate_to_page", args: { page: "favorites" } }, "打开首页").error, "TARGET_MISMATCH");
  assert.equal(tools.actionPolicy({ name: "navigate_to_page", args: { page: "favorites" } }, "打开收藏夹").error, undefined);
  assert.deepEqual(writes, []);
  assert.deepEqual(confirmations, []);

  const edits = page();
  edits.window.LessonEditor.rename = (lesson, title) => {
    edits.writes.push([lesson.id, title]);
    const original = edits.window.ENGLISH_LESSONS.find((item) => item.id === lesson.id);
    return Object.assign(original, { title });
  };
  edits.answers.push(true);
  const change = "把第一课改名为「第2课复习」";
  const updated = await edits.run(change, [
    edit("hotel", "rename", "第2课复习"), edit("airport", "rename", "无关标题"), edit("1", "rename", "第2课复习")
  ]);
  assert.equal(updated[2].result.verification.verified, true);
  assert.equal(edits.confirmations.length, 1);
  assert.match(edits.confirmations[0], /第1课《机场英语》.*《第2课复习》/);
  assert.deepEqual(edits.writes, [["airport", "第2课复习"]]);
  assert.equal(edits.tools.actionPolicy(rename, "把《第2课复习》改名为候机").lesson?.id, "airport");

  // Only a direct, unambiguous favorite request skips confirmation.
  assert.equal(tools.matchDirectCommand("favorite it").length, 0);
  assert.equal(tools.matchDirectCommand("收藏 ice cream").length, 0);
  assert.equal(tools.requiresConfirmation(favorite("apple"), "收藏这个词"), true);
  assert.equal(tools.requiresConfirmation(favorite("apple", "unfavorite"), "收藏 apple"), true);
  assert.equal(tools.actionPolicy(favorite("please"), "please favorite apple").error, "TARGET_MISMATCH");
  assert.equal(tools.actionPolicy(favorite("banana"), "Don't favorite apple. Please favorite banana.").key, "favorite_word:banana");
  assert.equal((await run("收藏 apple", [favorite("apple")]))[0].result.ok, true);
  assert.equal((await run("取消收藏 apple", [favorite("apple", "unfavorite")]))[0].result.ok, true);
  assert.equal(confirmations.length, 0);
  assert.deepEqual(writes, ["airport:0", "airport:0"]);
  const mixed = "别收藏 apple，但请收藏 banana";
  const intent = tools.context(mixed).requestIntent;
  assert.equal(intent.type, "favorite_word");
  assert.equal(intent.blockedActions[0].kind, "favorite_word");
  answers.push(true);
  const positive = await run(mixed, [favorite("apple"), favorite("banana")]);
  assert.equal(positive[0].result.ok, false);
  assert.equal(positive[1].result.ok, true);
  assert.deepEqual(writes, ["airport:0", "airport:0", "airport:1"]);
  assert.equal(confirmations.length, 1);
  assert.match(confirmations[0], /banana/);

  // A denial survives provider retries, aliases, and reloading the saved task.
  const actions = [remove("airport"), remove("hotel")];
  const message = "删除第一课，然后删除第二课";
  answers.push(false, true);
  const results = await run(message, actions);
  assert.equal(results[0].result.error, "USER_DENIED");
  assert.equal(results[1].result.verification.verified, true);
  assert.equal(confirmations.length, 3);
  assert.match(confirmations[1], /第1课《机场英语》/);
  assert.doesNotMatch(confirmations[1], /酒店英语/);
  assert.match(confirmations[2], /第2课《酒店英语》/);
  const restored = JSON.parse(JSON.stringify([{ calls: actions, results }]));
  const [retry] = await run(message, [{ name: "delete_lesson", args: { lesson: "机场英语", extra: "ignored" } }], restored);
  assert.equal(retry.result.error, "USER_DENIED");
  assert.equal(retry.result.repeatedCallSkipped, true);
  delete restored[0].results[0].operationKey;
  assert.equal((await run(message, [remove("1")], restored))[0].result.error, "USER_DENIED");
  assert.equal(confirmations.length, 3);
  assert.equal(writes.at(-1), "hotel");
  assert.ok(!writes.includes("airport"));

  // The page may disappear after a mutation started and before verification.
  const interrupted = page();
  const pending = { calls: [remove("airport")], results: [] };
  interrupted.answers.push(true);
  await assert.rejects(() => interrupted.run("Delete lesson 1", pending.calls, [], {
    results: pending.results, checkpoint: () => { throw new Error("interrupt"); }
  }), /interrupt/);
  const [uncertain] = await interrupted.run("Delete lesson 1", [remove("1")], [pending]);
  assert.equal(uncertain.result.error, "ACTION_STATUS_UNKNOWN");
  assert.equal(interrupted.confirmations.length, 1);
  assert.deepEqual(interrupted.writes, []);

  const ambiguous = page();
  ambiguous.window.ENGLISH_LESSONS.push({ id: "other", number: 7, title: "机场英语" });
  assert.equal(ambiguous.tools.actionPolicy(remove("airport"), "删除机场英语").error, "TARGET_MISMATCH");
  assert.equal(ambiguous.tools.actionPolicy(remove("airport"), "删除第一课").lesson.id, "airport");
  console.log("Agent action authorization and confirmation tests passed.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
