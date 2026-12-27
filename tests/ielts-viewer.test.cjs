const assert = require("node:assert/strict");
const { bounds, lines, extract } = require("../js/ielts-viewer.js");
const listening = { pdf: "https://paper.test/q.pdf", page: 3, endPage: 3, answerPage: 6, skill: "listening" };
assert.equal(bounds(listening, 12, false).last, 3);
const review = bounds(listening, 12, true);
assert.equal(review.last, 12);
assert.equal(review.end, 5);
assert.equal(bounds({ ...listening, answerUrl: "https://paper.test/key.pdf", answerPage: 1 }, 12, false).last, 3);
assert.equal(bounds({ page: 2, answerPage: 7 }, 12, false).last, 6);
assert.equal(bounds({}, 12, false).last, 12);
assert.equal(bounds({ answerPage: 1 }, 12, false).last, 0);
const item = (str, x, y) => ({ str, transform: [1, 0, 0, 1, x, y], width: str.length * 8 });
assert.deepEqual(lines([item("8", 0, 20), item("Page 1 of 4", 0, 70), item("6", 80, 40),
  item("Friday", 40, 20), item("Arrival", 0, 41), item("____", 90, 40)]),
  ["Arrival 6 ____", "8 Friday"]);
const pages = [
  { no: 3, rows: ["Questions 5 – 8", "5. When does the bus arrive?", "6. Which town is the station in?",
    "A Bristol", "B Bath", "7. A different question"] },
  { no: 4, rows: ["The ticket office closes at noon. Our station is located in Bristol."] },
  { no: 5, rows: ["The new ticket machine will be installed next month."] }
];
const found = extract(pages, review, "6", "Bristol");
assert.match(found, /Which town/);
assert.match(found, /located in Bristol/);
assert.doesNotMatch(found, /A different question|bus arrive|ticket machine/);
assert.equal(extract(pages, review, "9", "A"), "");
assert.equal(extract([{ no: 3, rows: [] }], review, "6", ""), "");
const long = [{ no: 3, rows: ["6. Which building is the library in?" + " Many words.".repeat(80)] },
  { no: 4, rows: ["The library is in the main building" + " and more".repeat(100)] }];
assert.ok(extract(long, review, "6", "main building").length <= 760);
console.log("IELTS PDF ranges, layout and bounded, question-specific excerpts passed.");
