const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "agent-memory.js"), "utf8");
const values = new Map();
const events = [];
const window = {
  localStorage: {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value)
  },
  dispatchEvent: (event) => events.push(event)
};
class CustomEvent {
  constructor(type, options) { this.type = type; this.detail = options?.detail; }
}

vm.runInNewContext(source, { window, CustomEvent, Date, Object, JSON, String }, { filename: "agent-memory.js" });

let observed = window.XiaoHeMemory.observeUserMessage("请记住：我下个月要参加英语面试");
assert.equal(observed.changed, true);
assert.deepEqual(Array.from(window.XiaoHeMemory.context().facts), ["我下个月要参加英语面试"]);

observed = window.XiaoHeMemory.observeUserMessage("我的英语学习目标是每天练习十分钟口语");
assert.equal(observed.kind, "goals");
assert.deepEqual(Array.from(window.XiaoHeMemory.context().goals), ["每天练习十分钟口语"]);

observed = window.XiaoHeMemory.observeUserMessage("我更喜欢美式发音和简短中文讲解");
assert.equal(observed.kind, "preferences");
assert.match(window.XiaoHeMemory.context().preferences[0], /美式发音/);

window.XiaoHeMemory.recordTask("收藏 intimidate", "已收藏", true);
assert.match(window.XiaoHeMemory.context().recentTasks[0], /已完成/);

window.XiaoHeMemory.observeUserMessage("忘记英语面试");
assert.equal(window.XiaoHeMemory.context().facts.length, 0);
assert.ok(events.some((event) => event.type === "hexin:data-changed" && event.detail.key === "hexin-xiaohe-memory:v1"));

const mem = window.XiaoHeMemory;
mem.remember("goals", "雅思总分目标 6 分");
mem.remember("goals", "雅思口语目标 6.5 分");
mem.remember("goals", "雅思目标 7 分");
assert.doesNotMatch(JSON.stringify(mem.active()), /总分目标 6/);
assert.match(JSON.stringify(mem.active()), /口语目标 6.5/);
mem.remember("facts", "上课时间是周一");
mem.remember("facts", "上课时间改成周五");
assert.doesNotMatch(JSON.stringify(mem.active()), /周一/);
assert.equal(mem.change("facts", "上课时间改成周五", "pin"), true);
mem.remember("facts", "上课时间改成周四", { replace: "上课时间改成周五" });
assert.equal(mem.read().facts[0].pinned, true);
window.confirm = () => false;
for (const message of ["请不要忘记周四", "忘记周四", "帮我记住密码", "请不要记住目标", "怎么忘记周四？"]) {
  assert.equal(mem.observeUserMessage(message).changed, false);
}
assert.equal(mem.safe("API_KEY=example"), false);
assert.equal(mem.change("facts", "上课时间改成周四", "delete"), true);
assert.equal(mem.read().facts.length, 0);
const stale = Date.now() - 181 * 86400000;
values.set("hexin-xiaohe-memory:v1", JSON.stringify({
  goals: [{ text: "口语目标", updatedAt: stale }],
  facts: [{ text: "旧笔记", updatedAt: stale }, { text: "保留笔记", updatedAt: stale, pinned: true }],
  recentTasks: [{ text: "旧任务", updatedAt: Date.now() - 31 * 86400000 }]
}));
assert.equal(mem.read().facts.length, 2);
assert.deepEqual(Array.from(mem.active().facts, item => item.text), ["保留笔记"]);
assert.equal(mem.active().recentTasks.length, 0);
assert.equal(mem.active().goals.length, 1);
assert.equal(mem.change("facts", "旧笔记", "pin"), true);
assert.equal(mem.active().facts.length, 2);
console.log("Agent long-term memory tests passed.");
