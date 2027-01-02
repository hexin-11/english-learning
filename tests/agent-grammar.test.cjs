"use strict";
const assert = require("node:assert/strict");
const { page } = require("./agent-retrieval.test.cjs");
const w = page("https://worker.test");
assert.equal(w.XiaoHeGrammar.guidance("如果有错，请指出原因。").length, 0);
assert.equal(w.XiaoHeGrammar.guidance("用 if 从句描述将来条件。").length, 1);
const assess = (message, reply) => w.XiaoHeQuality.assess({ message, trace: [] }, {}, reply, "zh").reply;
assert.match(assess("请改错，讲讲用法。They arrived in Tuesday morning.", "They arrived on Tuesday morning."), /具体某一天/);
assert.match(assess("如果有错，改正并说明原因。My train leaves in 13:45.", "My train leaves at 13:45."), /具体时刻/);
assert.match(assess("如果有错，改正并解释原因。He told they to return.", "He told them to return."), /宾格 them/);
for (const [input, draft, rule] of [
  ["Where was his jacket?", "Where was his jacket?", null],
  ["Where was his shirt?", "Where was his shirt?", null],
  ["Where was his keys?", "Where were his keys?", /复数.*were/],
  ["Do the cat eat meat?", "Do the cat eat meat?", /Does the cat eat meat\?[\s\S]+三人称单数/],
  ["Did the cat eat meat?", "Did the cat eat meat?", null],
  ["I need three dish.", "I need three dishes.", /sh.+-es/],
  ["Dad sent she a letter.", "Dad sent her a letter.", /间接宾语.*宾格 her/],
  ["Their car is older than our.", "Their car is older than ours.", /ours.+our car/],
  ["Listen us carefully.", "Listen to us carefully.", /不及物/],
  ["I drove to home yesterday.", "I drove home yesterday.", /地点副词/],
  ["How much coffee do they drink every week?", "原句正确。How much coffee do they drink every week?", /不可数/],
  ["How much coffee does they drink?", "原句正确。How much coffee does they drink?", null],
  ["Do the cat and dog eat meat?", "Do the cat and dog eat meat?", null],
  ["I go to home games.", "I go home games.", null]
]) {
  const answer = assess("请改正句子并解释理由。" + input, draft);
  if (rule) assert.match(answer, rule);
  else assert.equal(answer, draft);
}
assert.match(assess("swim 的现在分词是什么？说明规则。", "swimming。"), /双写 m/);
assert.match(assess("tomato 的复数拼写规则是什么？", "tomatoes"), /加 -es/);
assert.match(assess("large 的比较级是什么？请解释规则", "larger"), /加 -r/);
assert.equal(assess("请翻译并说明 large 的比较级规则。", "larger"), "larger");
assert.equal(assess("给我 sit 的现在分词，不用解释规则。", "sitting"), "sitting");
assert.equal(assess("如何判断 photo 的复数？", "photos"), "photos");
for (const [prompt, draft, expected] of [
  ["请改错并解释。Each of our friends have a puppy.", "Each of our friends has a puppy.", /单数.*has/],
  ["A set of keys is on the desk. 解释这句话为什么正确。", "A set of keys are on the desk.", /原句正确.*is on the desk/],
  ["请改错并解释。One of my student is here.", "One of my students is here.", /复数 students/],
  ["请改错并解释。She went with Leo and she.", "She went with Leo and her.", /介词.*宾格 her/],
  ["请解释拼写。They own two (toy) and three (story). 请用复数。", "toys stories", /元音字母，直接加 -s.*\nstory.*变 y 为 i/],
  ["请给两种改法。Though it was late, but I stayed.", "I stayed.", /Though it was late, I stayed\.\nIt was late, but I stayed/],
  ["请改错，再写出肯定陈述句。Did she took the bus?", "Did she take the bus?", /She took the bus/]
]) assert.match(assess(prompt, draft), expected);
assert.equal(w.XiaoHeGrammar.verify("请解释。Each of the players who are here has a book.", "has a book."), "");
assert.equal(w.XiaoHeGrammar.verify("请改错并解释。A pair of boots and a bag are on sale.", "draft"), "");
const task = { message: "请解释反身代词的用法。They hurt themselves. 为什么？", trace: [] };
const failed = w.XiaoHeQuality.assess(task, {}, "没问题。", "zh");
assert.ok(failed.specialist);
assert.equal(w.XiaoHeQuality.accept(failed, { reply: "REPLY: It is because of the plural." }), "");
assert.match(failed.fallback, /反身代词/);
const q = "这句话里多了一个词，请删掉它，写出正确句子并解释原因。They went to home.";
assert.equal(w.XiaoHeTools.requestIntent(q).explicitAction, false);
assert.equal(w.XiaoHeTools.actionPolicy({ name: "delete_lesson", args: { lesson: 1 } }, q).error, "ACTION_NOT_REQUESTED");
for (const request of ["不要收藏单词 amber", "请问怎么收藏单词 trip？", "收藏单词 trip 和 food", "翻译“收藏单词 trip”"]) {
  assert.equal(w.XiaoHeTools.matchDirectCommand(request).length, 0);
}
console.log("Grammar explanations, guarded scope and edit intent passed.");
