const assert = require("node:assert/strict");
const { grade, reviewIndexes } = require("../js/ielts-grading.js");
global.window = {};
require("../data/ielts-practice.js");
const sets = window.IELTSPracticeSets;
assert.ok(sets.length >= 49);
assert.equal(new Set(sets.map(set => set.id)).size, sets.length);
let count = 0;
for (const set of sets) {
  assert.ok(set.pdf.startsWith("https:") && set.source.startsWith("https:"));
  if (set.skill === "listening") assert.ok(set.audio.startsWith("https:"));
  const questions = set.questions;
  assert.equal(new Set(questions.map(q => q.number)).size, questions.length);
  if (!questions.length) {
    assert.ok(["writing", "speaking"].includes(set.skill));
    continue;
  }
  const correct = questions.map(q => q.answers[0]);
  const alternate = questions.map(q => "  " + q.answers.at(-1).toUpperCase() + " ");
  for (const answers of [correct, alternate]) assert.equal(grade(questions, answers).percent, 100, set.id);
  assert.equal(grade(questions, []).score, 0);
  count += questions.length;
}
assert.ok(count >= 192);
const questions = sets.find(set => set.id === "l01").questions;
const entries = questions.map(q => q.answers[0]);
[entries[5], entries[6]] = [entries[6], entries[5]];
assert.equal(grade(questions, entries).score, 8);
entries[6] = entries[5];
assert.equal(grade(questions, entries).score, 7);
assert.deepEqual(reviewIndexes(questions, ["1", "7"]), [0, 5, 6]);
const overlap = [{ group: "a", answers: ["A", "B"] }, { group: "a", answers: ["A"] }];
assert.equal(grade(overlap, ["A", "B"]).score, 2);
assert.equal(grade(overlap, ["B", "B"]).score, 1);
assert.equal(grade([{ answers: ["a"] }], ["Ａ"]).score, 1);
assert.equal(grade([{ answers: ["ice cream"] }], ["icecream"]).score, 0);
console.log("Checked IELTS set integrity, " + count + " questions, grouped answers and retries.");
