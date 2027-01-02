"use strict";

const assert = require("node:assert/strict");
const { schedule, recall, buildPlan, weaknesses, day } = require("../js/study-plan.js");
const now = new Date(2027, 0, 2, 10, 30).getTime();
const [again, hard, good, easy] = [1, 2, 3, 4].map(g => schedule(null, g, now));
assert.equal(again.due, now + 600000);
assert.deepEqual([hard, good, easy].map(c => day(c.due) - day(now)), [1, 2, 8]);
assert.equal(good.stability, 2.3065);
assert.equal(easy.difficulty, 1);
assert.ok(Math.abs(recall(good.stability, good.stability) - 0.9) < 1e-10);
assert.ok(recall(1, 6) < recall(5, 6));
assert.throws(() => schedule(null, 0, now), /INVALID_REVIEW_GRADE/);
const later = [1, 2, 3, 4].map(g => schedule(good, g, good.due));
assert.ok(later[0].stability < good.stability);
assert.ok(later[0].difficulty > good.difficulty);
assert.ok(later[1].stability < later[2].stability && later[2].stability < later[3].stability);
assert.ok(later[3].difficulty < good.difficulty);
assert.ok(schedule(again, 3, again.due).stability >= again.stability);
assert.ok(schedule(again, 1, again.due).stability < again.stability);

const papers = ["reading", "listening", "untrusted"].map(skill => ({
  skill, id: skill, questions: [1, 2, 3, 4].map(number => ({ number }))
}));
const ielts = weaknesses(papers, {
  listening: { wrong: ["1", "1", "2", "3", "4", "999"] },
  reading: { wrong: [1, 2, 3] }, untrusted: { wrong: [1, 2] }
});
assert.deepEqual(ielts, [{ skill: "reading", wrong: 3 }, { skill: "listening", wrong: 4 }]);
const lesson = { id: "lesson", words: Array.from({ length: 20 }, (_, i) => ({ english: "term" + i, chinese: "翻译" + i })) };
const input = {
  lessons: [lesson], sentences: () => [{ english: "This is a test.", chinese: "例句" }],
  learning: { mastered: ["lesson:0"], review: ["lesson:6"] },
  mistakes: { word: ["word:lesson:8"], sentence: ["sentence:lesson:0"] },
  events: [{ title: "雅思", date: "2027-01-01" }, { title: "无关活动", date: "2027-01-02" },
    { title: "雅思备考", date: "2027-01-03" }, { title: "雅思报名", date: "2027-01-04" },
    { title: "考试", date: "2027-01-05", examKey: "mock" }],
  goal: "阅读 private", ielts, cards: {}, now
};
const initial = buildPlan(input);
const { summary } = initial;
assert.equal(summary.examDays, 3);
assert.equal(summary.focus, "reading");
assert.equal(summary.weakWords, 2);
assert.equal(summary.weakSentences, 1);
assert.equal(summary.newToday, 3);
assert.doesNotMatch(JSON.stringify(summary), /term|翻译|例句|private|mock/);
assert.deepEqual(initial.queue.map(c => c.english), ["term8", "This is a test.", "term6"]);
const cards = Object.fromEntries(initial.queue.map((c, n) => [c.key, [again, easy, good][n]]));
const after = buildPlan({ ...input, cards }).summary;
assert.equal(after.completed, 2);
assert.equal(after.remaining, 0, "a forgotten card must wait for its next review");
assert.equal(after.nextReview, again.due);
const retry = buildPlan({ ...input, cards, now: again.due });
assert.equal(retry.summary.due, 1);
assert.equal(retry.queue[0].english, "term8");
const future = buildPlan({ ...input, now: easy.due, cards, goal: "词汇" });
assert.equal(future.summary.completed, 0);
assert.equal(future.summary.newToday, 12);
assert.equal(future.summary.due, 3);
assert.equal(future.summary.focus, "listening");
assert.equal(future.summary.examDays, null);
assert.ok(!future.queue.some(c => c.english === "term0"));
assert.equal(future.queue[0].english, "term8", "lowest recall first");
lesson.words[8].english = "replacement";
assert.equal(buildPlan({ ...input, cards, now: again.due }).summary.due, 0);
console.log("Study plan FSRS-6 scheduling, ranking, daily limits and privacy tests passed.");
