const assert = require("node:assert/strict");
const { parseAnswers } = require("../js/ielts-practice-store.js");

assert.deepEqual(parseAnswers("2. harbour / harbor\n１： B\n3-4 A, C\n\n5) 25/12"), [
  { number: "1", answers: ["B"] },
  { number: "2", answers: ["harbour", "harbor"] },
  { number: "3", answers: ["A"], group: "3-4" },
  { number: "4", answers: ["C"], group: "3-4" },
  { number: "5", answers: ["25/12"] }
]);
assert.deepEqual(parseAnswers("11至12 A | a.、C\n13 1,200"), [
  { number: "11", answers: ["A", "a."], group: "11-12" },
  { number: "12", answers: ["C"], group: "11-12" },
  { number: "13", answers: ["1,200"] }
]);
for (const invalid of ["", "0 B", "1 C\n1 A", "1-3 A,B", "2-1 A", "1 B |", "A", "1-2 A,B\n2 B"]) {
  assert.throws(() => parseAnswers(invalid));
}
console.log("IELTS answer import formats and invalid-answer checks passed.");
