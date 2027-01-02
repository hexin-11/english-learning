"use strict";

// Each row is a preference: query, more useful passage, less useful passage.
// Similarities are synthetic edge cases, not live model measurements.
// Use only invented examples here. No learner texts or remote calls.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const window = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../js/agent-ranking.js"), "utf8"), { window });
const { candidates, weights } = window.XiaoHeRanking;
const pairs = [
  ["go on foot", "go on foot", "go out for lunch"],
  ["check in", "check in", "check on a guest"],
  ["过去时态", "一般过去时态", "一般现在时态"],
  ["passive voice", "passive voice", "an active voice"],
  ["train station", "The train station is nearby.", "There is a police station."],
  ["traffic light", "The traffic light is red.", "The light traffic is a relief."],
  ["定语从句", "定语从句引导词", "定语和宾语从句"],
  ["形容词比较级", "形容词比较级", "单音节形容词"],
  ["make up", "make up", "She will make up a story.", 0.62, 0.84],
  ["engine", "engine", "The engine starts.", 0.63, 0.9],
  ["river", "river", "rivers", 0.61, 0.94],
  ["bread", "bread", "bakery", 0.59, 0.98],
  ["教我预订的表达", "reservation", "morning"],
  ["职业", "My new job is fun.", "My new car is blue."],
  ["worried", "我很焦虑", "我很擅长游泳"],
  ["purchased", "I bought the book.", "I read the book."],
  ["cheap", "inexpensive", "That meal is very good.", 0.65, 0.76],
  ["开心", "He is pleased.", "He is crying.", 0.63, 0.71],
  ["住在哪里", "Where do you live?", "What does he do?", 0.89, 0.61],
  ["很累", "exhausted", "exit", 0.94, 0.69],
  ["海边", "coast", "mountain", 0.82, 0.39],
  ["beginner", "新手", "高手", 0.91, 0.64],
  ["看医生", "I need to see a doctor.", "医生和护士的制服", 0.95, 0.63],
  ["给我 run 的例句", "I run every day.", "run", 0.82, 0.84, "sentences", "words"],
  ["给我 cold 的例句", "It is cold.", "cold", 0.77, 0.82, "sentences", "words"],
  ["break 的句子", "Don't break it.", "break", 0.71, 0.78, "sentences", "words"],
  ["单词 walk", "walk", "I walk to work.", 0.75, 0.81, "words", "sentences"],
  ["和病人相关的单词", "patient", "The patient is resting.", 0.82, 0.82, "words", "sentences"],
  ["run 的例句", "You can run.", "Milk is cold.", 0.65, 0.48, "sentences", "sentences"],
  ["train 的例句", "the last train", "Birds fly.", 0.72, 0.58, "words", "sentences"]
];
const preferences = pairs.map(([query, win, lose, a, b, kindA, kindB]) => {
  const { rows } = candidates(query, [{ text: win, semantic: a, kind: kindA },
    { text: lose, semantic: b, kind: kindB }], 0.60);
  return rows[0].features.map((value, i) => value - rows[1].features[i]);
});

// Full-batch logistic ranking with L2 regularization and nonnegative weights.
const fitted = Array(weights.length).fill(0);
for (let epoch = 0; epoch < 1600; epoch++) {
  const gradient = fitted.map(w => -0.01 * w);
  for (const delta of preferences) {
    const margin = delta.reduce((n, feature, i) => n + fitted[i] * feature, 0);
    const error = 1 / (1 + Math.exp(margin));
    delta.forEach((value, i) => { gradient[i] += error * value / pairs.length; });
  }
  gradient.forEach((value, i) => { fitted[i] = Math.max(0, fitted[i] + value); });
}
const rounded = fitted.map(w => +w.toFixed(3));
if (process.argv.includes("--print")) console.log(JSON.stringify(rounded));
else {
  assert.deepEqual(rounded, Array.from(weights), "Rerun with --print and update the shipped reranking coefficients.");
  console.log("Reproduced ranking weights on " + pairs.length + " training pairs.");
}
