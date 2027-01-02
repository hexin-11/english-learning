"use strict";

// No model or server is needed to validate the archived blind assessments.
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const { parseArgs } = require("node:util");
const root = path.resolve(__dirname, "..");
const dir = path.join(root, "training", "teaching_checks");
const read = name => fs.readFileSync(path.join(dir, name), "utf8").trim();
const rows = name => read(name + ".jsonl").split(/\r?\n/).map(JSON.parse);
const json = name => JSON.parse(read(name + ".json"));
const pair = (q, r) => JSON.stringify([q, r]);
const files = { fresh: "../round7/fresh", independent: "questions", holdout: "holdout_questions",
  validation: "validation_questions", transfer: "transfer_questions", unseen: "unseen_questions" };
const sizes = { fresh: 72, independent: 25, holdout: 24, validation: 24, transfer: 24, unseen: 12 };

function questions(suite) {
  assert.ok(Object.hasOwn(files, suite), "未知题组");
  const source = rows(files[suite]);
  assert.equal(source.length, sizes[suite]);
  if (suite === "transfer") assert.equal(new Set(source.map(q => q.question)).size, source.length);
  return source.map((q, i) => {
    assert.equal(q.id, i + 1);
    const question = q.question || q.messages[0].content;
    const criteria = q.criteria || q.expected.reason;
    assert.ok(question && criteria);
    return { id: q.id, question, criteria, topic: q.category === "grammar" && q.expected ? q.expected.topic : q.category || q.topic };
  });
}

function archived() {
  const scores = new Map();
  for (const prefix of ["review", "supplement", "final"]) {
    const items = rows(prefix + "_input");
    const judges = ["a", "b"].map(name => json(prefix + "_" + name).grades);
    for (const grades of judges) assert.equal(Object.keys(grades).length, items.length);
    for (const [i, item] of items.entries()) {
      assert.equal(item.id, i + 1);
      const votes = judges.map(grades => grades[item.id]);
      assert.ok(votes.every(v => ["C", "R", "S"].includes(v)));
      const key = pair(item.question, item.reply);
      assert.ok(!scores.has(key), "同一题和回答有多条记录");
      scores.set(key, votes.every(v => v === "C"));
    }
  }
  const old = { ...json("../round7/judge_a"), ...json("../round7/decisions").resolutions };
  const original = rows(files.fresh);
  const groups = {};
  function report(name, items, expected) {
    const passed = field => items.filter(r => r[field]).length;
    const total = items.length, before = passed("before"), after = passed("after");
    assert.deepEqual([total, before, after], expected, name + " 的存档和已发布结果不符");
    groups[name] = { total, before, after, missed: items.filter(r => !r.after).map(r => r.id) };
  }
  function score(name, expected) {
    const suite = name.replace(/_initial$/, "");
    const prompts = questions(suite);
    const answers = rows(name);
    assert.equal(answers.length, prompts.length);
    const results = answers.map((r, i) => {
      const q = prompts[i];
      assert.equal(r.id, q.id);
      assert.equal(r.question, q.question);
      let before = scores.get(pair(q.question, r.before));
      if (suite === "fresh") {
        assert.equal(r.before, original[i].candidate.answer);
        assert.ok(["C", "R", "S"].includes(old[q.id]));
        before = old[q.id] === "C";
      }
      const after = scores.get(pair(q.question, r.after));
      assert.ok(typeof before === "boolean" && typeof after === "boolean", name + " 第 " + q.id + " 题缺少匹配盲评");
      return { id: q.id, topic: q.topic, before, after };
    });
    report(name, results, expected);
    return results;
  }
  const fresh = score("fresh", [72, 59, 72]);
  report("fresh_agreement", fresh.filter(q => q.topic === "agreement"), [8, 4, 8]);
  score("independent", [25, 18, 25]);
  score("holdout_initial", [24, 16, 16]);
  score("holdout", [24, 16, 23]);
  const initial = score("validation_initial", [24, 11, 13]);
  for (const [category, before, after] of [["agreement", 5, 6], ["grammar", 2, 2], ["vocabulary", 4, 5]]) {
    report("validation_initial_" + category, initial.filter(q => q.topic === category), [8, before, after]);
  }
  score("validation", [24, 11, 13]);
  const paired = rows("learning_results");
  for (const [suite, counts] of [["validation", [24, 9, 21]], ["transfer", [24, 2, 17]], ["unseen", [12, 3, 10]]]) {
    const prompts = questions(suite);
    const checks = paired.filter(row => row.suite === suite).map((row, i) => {
      assert.equal(row.id, prompts[i].id);
      assert.ok(row.first?.trim() && row.checked?.trim());
      assert.ok(typeof row.firstPass === "boolean" && typeof row.checkedPass === "boolean");
      assert.ok(row.review !== "warning" || !row.checkedPass);
      return { id: row.id, before: row.firstPass, after: row.checkedPass };
    });
    report("paired_" + suite, checks, counts);
  }
  return { mode: "archived_reviews", groups };
}

// Pin the numeric loopback address. No proxy environment, DNS, redirects,
// API keys, auto model selection, fallback providers, or tool execution.
function localRequest(port, endpoint, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, path: endpoint,
      agent: false, method: body ? "POST" : "GET", signal: AbortSignal.timeout(60000),
      headers: { "Content-Type": "application/json" } }, res => {
      res.setEncoding("utf8");
      let data = "";
      res.on("data", chunk => {
        data += chunk;
        if (data.length > 65536) res.destroy(new Error("本机响应过长"));
      });
      res.on("error", reject);
      res.on("end", () => {
        if (res.statusCode !== 200) return reject(new Error("本机服务返回 HTTP " + res.statusCode));
        try { resolve(JSON.parse(data)); } catch { reject(new Error("本机响应格式错误")); }
      });
    });
    req.on("error", reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

async function rerun({ local, out, suite = "validation", limit }) {
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(local);
  assert.ok(match && +match[1] <= 65535, "仅支持 http://127.0.0.1:端口");
  assert.ok(out?.endsWith(".jsonl"), "请用 --out 指定新的 .jsonl 文件");
  const prompts = questions(suite);
  const n = limit === undefined ? prompts.length : Number(limit);
  assert.ok(Number.isSafeInteger(n) && n > 0 && n <= prompts.length, "题数超出范围");
  const port = Number(match[1]);
  const health = await localRequest(port, "/health");
  assert.ok(health.ok && health.service === "xiaohe-agent" && health.provider === "local-qwen" &&
    health.capabilities?.localTutor === true, "未检测到小何本机模型，停止评测");
  const window = { XiaoHeContext: require("../js/agent-context.js") };
  for (const name of ["agent-tools", "agent-team", "agent-grammar", "agent-quality"]) {
    vm.runInNewContext(fs.readFileSync(path.join(root, "js", name + ".js"), "utf8"), { window });
  }
  let calls = 0;
  async function ask({ role, message, history = [] }) {
    const response = await localRequest(port, "/api/chat", {
      message, history, teamRole: role, finalOnly: true, modelChoice: "local", context: {}, trace: []
    });
    assert.ok(response.provider === "local-qwen" && !response.toolCalls?.length && response.reply?.trim(), "未收到本机纯文本教学回答");
    calls++;
    return response;
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const fd = fs.openSync(out, "wx");
  try {
    for (const { id, question, criteria } of prompts.slice(0, n)) {
      const first = await ask({ role: "teacher", message: question });
      const check = window.XiaoHeQuality.assess({ message: question, trace: [] }, {}, first.reply, "zh");
      const reviewed = check.specialist && window.XiaoHeQuality.accept(check, await ask(check.specialist));
      const reply = check.specialist ? reviewed || check.fallback || check.warning + "\n" + check.reply : check.reply;
      fs.writeFileSync(fd, JSON.stringify({ suite, id, question, reply, criteria, grade: null, comment: "",
        model: first.model || health.model, calls: check.specialist ? 2 : 1 }) + "\n");
    }
  } finally { fs.closeSync(fd); }
  return { mode: "local_pending_manual_review", suite, count: n, calls, out };
}

async function main() {
  const { values } = parseArgs({ options: { json: { type: "boolean" }, local: { type: "string" },
    suite: { type: "string" }, out: { type: "string" }, limit: { type: "string" } } });
  if (values.local === undefined) assert.ok(Object.keys(values).every(k => k === "json"), "重跑参数需要 --local");
  const result = values.local === undefined ? archived() : await rerun(values);
  if (values.json) console.log(JSON.stringify(result));
  else if (result.groups) {
    console.log("仅校验存档的盲评和复测记录。未调用当前模型，各题组和子项不可相加。");
    console.table(result.groups, ["total", "before", "after"]);
  } else console.log("已保存 " + result.count + " 道待人工评分的回答，共 " + result.calls + " 次本机请求。文件 " + result.out);
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { archived, rerun };
