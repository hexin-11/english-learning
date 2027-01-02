const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Simulate ten-minute quotas without waiting or calling the live Worker.
const code = fs.readFileSync(path.join(__dirname, "../js/agent-indexer.js"), "utf8");
async function check() {
  let now = 1, attempted = 0, saved = 0, mode = "success", status;
  const queue = new Map();
  const records = new Map();
  const window = new EventTarget();
  window.AccountWorkspace = { currentOwner: () => "fixture" };
  window.XiaoHeKnowledge = {
    open: () => ({}), mode: () => "cloud", automatic: () => true,
    syncPreference: async () => {}, showProgress: value => { status = value; }
  };
  window.XiaoHeRetrieval = {
    async build({ background }) {
      const report = { saved, total: 24, available: true };
      if (!background.reserve()) return report;
      attempted++;
      if (mode === "rate") background.limited = true;
      if (mode === "success") { report.saved = ++saved; report.advanced = true; }
      return report;
    }
  };
  vm.runInNewContext(code, {
    window, document: new EventTarget(), navigator: { onLine: true }, AbortController,
    localStorage: { getItem: k => records.get(k), setItem: (k, v) => records.set(k, v) },
    Date: { now: () => now }, setTimeout(fn, delay) { queue.set(fn, delay); return fn; },
    clearTimeout(fn) { queue.delete(fn); }
  });
  const next = async () => {
    assert.equal(queue.size, 1);
    const [[fn, ms]] = queue;
    queue.delete(fn);
    now += ms;
    await fn();
    return ms;
  };
  const schedule = window.XiaoHeIndexer.schedule;
  schedule(true);
  for (let i = 0; i < 20; i++) schedule();
  for (let i = 0; i < 19; i++) await next();
  assert.equal(attempted, 18);
  assert.match(status, /保留额度/);
  mode = "rate";
  assert.ok(await next() > 550000);
  assert.equal(attempted, 19);
  schedule();
  await next();
  assert.equal(attempted, 19, "a source edit must not bypass a 429 cooldown");
  mode = "failed";
  assert.ok(await next() > 590000);
  assert.match(status, /重试/);
  assert.equal(await next(), 60000);
  mode = "success";
  assert.equal(await next(), 120000);
  while (saved < 24) await next();
  assert.match(status, /24 \/ 24/);
  assert.equal(queue.size, 0);
  schedule();
  window.XiaoHeIndexer.stop();
  assert.equal(queue.size, 0);
  console.log("Background indexing debounce, rolling quota, backoff, recovery and stop passed.");
}
check().catch(error => { console.error(error); process.exitCode = 1; });
