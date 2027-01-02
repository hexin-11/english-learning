const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const messages = new Map();
let workspace = "alice", signed = "alice";
const window = Object.assign(new EventTarget(), {
  AccountWorkspace: { currentOwner: () => workspace },
  CloudAuth: { getState: () => ({ signedIn: signed !== "guest", userId: signed }) },
  localStorage: {
    getItem: key => messages.get(key) ?? null,
    setItem: (key, value) => messages.set(key, String(value)),
    removeItem: key => messages.delete(key)
  }
});
let changes = 0;
window.addEventListener("xiaohe:knowledge-changed", () => changes++);
const ctx = vm.createContext({ window, CustomEvent });
for (const file of ["data/ielts-practice.js", "js/ielts-knowledge.js"]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), ctx, { filename: file });
}
const knowledge = window.IELTSKnowledge;
const official = window.IELTSPracticeSets;
const set = official.find(s => s.id === "l01");
const resultKey = "hexin-ielts-results:v1";
const noteKey = "hexin-ielts-knowledge:v1:alice";
const viewer = {
  async excerpt(n) {
    return "题目\n" + n + " Jacob …\n\n相关原文\nThe family name is " + set.questions[0].answers[0] + ". W-E-S-T-A-L-L.";
  }
};
const explanations = new Map([["1", "字母拼写，答案 " + set.questions[0].answers[0].toUpperCase() + "。"]]);
const rows = [{ number: "1", key: set.questions[0].answers }, { number: "2", key: set.questions[1].answers }];
async function test() {
  assert.equal(knowledge.documents().length, official.length);
  messages.set(resultKey, JSON.stringify({
    l01: { wrong: ["1", "99", "bad"], last: { answers: ["learner-secret"] } }
  }));
  const intro = knowledge.documents();
  assert.equal(intro[0].setId, "l01");
  assert.ok(intro[0].wrong && intro[0].text.includes("待重练错题 1。"));
  assert.doesNotMatch(JSON.stringify(intro), /learner-secret|Mkere|Westall|待重练错题 99|bad/);
  knowledge.setInProgress("l01");
  await assert.rejects(knowledge.preview(set, rows, viewer, explanations), /EXPIRED/);
  knowledge.setInProgress("");
  const preview = await knowledge.preview(set, rows, viewer, explanations);
  assert.equal(knowledge.has(set.id), false, "reviewing a preview must not save it");
  assert.equal(preview.items.length, 2);
  assert.doesNotMatch(JSON.stringify(preview.items), /Mkere|Westall|W-E-S-T-A-L-L/i);
  assert.equal(changes, 0, "preview must not start indexing");
  preview.save([0]);
  assert.equal(changes, 1);
  assert.equal(knowledge.has(set.id), true);
  assert.doesNotMatch(messages.get(noteKey), /Mkere|Westall|learner-secret|第 2 题|answers/i);
  assert.match(messages.get(noteKey), /录音稿/);
  assert.match(messages.get(noteKey), /小何讲解/);
  assert.ok(knowledge.documents().every(doc => doc.text.length <= 500 && doc.source && typeof doc.wrong === "boolean"));
  assert.equal(knowledge.documents().filter(doc => doc.wrong).length, 4);
  knowledge.setInProgress("l01");
  assert.equal(knowledge.documents().length, official.length, "a new attempt must hide previous excerpts");
  knowledge.setInProgress("");
  messages.delete(resultKey);
  assert.equal(knowledge.documents().filter(doc => doc.wrong).length, 0);
  (await knowledge.preview(set, rows, viewer, explanations)).save([0]);
  assert.equal(changes, 1, "unchanged snippets must not trigger another index run");
  window.dispatchEvent(Object.assign(new Event("storage"), { key: "hexin-ielts-knowledge:v1:bob" }));
  assert.equal(changes, 1, "another account's snippets must not trigger indexing");
  window.dispatchEvent(new CustomEvent("hexin:snapshot-restored", { detail: { keys: [resultKey] } }));
  assert.equal(changes, 2, "synced mistakes must refresh the index");
  assert.equal(knowledge.documents().length, official.length + 3, "repeat collection should not duplicate entries");
  const pending = await knowledge.preview(set, rows, viewer, explanations);
  workspace = "bob";
  assert.equal(knowledge.documents().length, 0);
  assert.throws(() => pending.save([1]), /EXPIRED/);
  signed = "bob";
  assert.equal(knowledge.has(set.id), false);
  knowledge.clear();
  signed = workspace = "alice";
  assert.equal(knowledge.has(set.id), true);
  knowledge.clear();
  assert.equal(changes, 3);
  assert.throws(() => pending.save([1]), /EXPIRED/);
  assert.equal(messages.has(noteKey), false);
  const personal = { ...set, id: "local-123", title: "私有试卷", topic: "", skill: "reading" };
  messages.set(resultKey + ":local:alice", JSON.stringify({ [personal.id]: { wrong: ["1"] } }));
  assert.equal(knowledge.documents().some(doc => doc.setId === personal.id), false);
  const optional = await knowledge.preview(personal, rows, viewer, explanations);
  optional.save([0]);
  assert.equal(knowledge.documents().filter(doc => doc.setId === personal.id && doc.wrong).length, 3);
  knowledge.remove(personal.id);
  assert.equal(knowledge.documents().some(doc => doc.setId === personal.id), false);
  signed = workspace = "guest";
  messages.set(resultKey + ":guest", JSON.stringify({ l01: { wrong: ["2"] } }));
  assert.ok(knowledge.documents()[0].text.includes("待重练错题 2。"));
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(knowledge.preview(set, rows, viewer, explanations, cancelled.signal), /EXPIRED/);
  console.log("IELTS metadata, mistakes, opt-in review, masked keys, isolation and clear passed.");
}
test().catch(error => { console.error(error); process.exitCode = 1; });
