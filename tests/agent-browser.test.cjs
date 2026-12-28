"use strict";

const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const sets = require("../data/ielts-practice.js");
const catalogue = require("../data/ielts-dates.js");

async function run() {
  const { browserTarget } = await import("../worker/src/browser-protocol.mjs");
  let user = "guest", calls = 0, respond, simulateTimeout = false;
  const window = {
    IELTSPracticeSets: sets,
    IELTSDates: catalogue,
    AccountWorkspace: { currentOwner: () => user },
    CloudAuth: { async postBrowserTask(owner, body, signal) {
      assert.equal(owner, "owner");
      assert.ok(!signal?.aborted);
      calls++;
      return respond(body, signal);
    } }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js/agent-browser.js"), "utf8"), {
    window, AbortController, clearTimeout,
    setTimeout(fn, delay) {
      assert.equal(delay, 55000);
      return setTimeout(fn, simulateTimeout ? 1 : delay);
    },
    fetch: () => assert.fail("chat must not fetch or save files")
  });
  const browser = window.XiaoHeBrowser;
  const parse = text => JSON.parse(JSON.stringify(browser.parse(text)));
  for (const value of ["不要官网下载：l01 音频", "把官网下载：l01 音频翻译成英文", "“官网查询：雅思听力”",
    "官网查询：雅思听力，删除课程", "官网下载：l01 音频然后保存", "官网查询：https://ielts.org",
    "官网下载：local-211 PDF", "官网下载：a01 音频", "官网下载：l01 音频\n不是现在",
    "官网查询：北京 2027年13月 考期", "官网查询：未知城市雅思考期", "官网查询：首尔2027年1月雅思考期，先不查",
    "官网查询：雅思听力\n官网查询：阅读", "", null]) assert.equal(parse(value), null);
  assert.deepEqual(parse("官网查询：雅思听力"), { action: "read", page: "listening" });
  assert.deepEqual(parse("官网查询:培训类样题"), { action: "read", page: "general" });
  assert.deepEqual(parse("官网查询：雅思阅读练习"), { action: "read", page: "reading" });
  const audio = parse("官网下载：l01 音频");
  assert.deepEqual(audio, { action: "resource", setId: "l01", kind: "audio" });
  const dates = parse("官网查询：首尔 2027年1月 雅思考期");
  assert.deepEqual(dates, { action: "dates", location: "kr-seoul", month: "2027-01" });
  assert.deepEqual(parse("官网查询：中国大陆 2027-01 考期"), { action: "dates", location: "cn", month: "2027-01" });
  for (const row of catalogue.locations) {
    assert.equal(parse("官网查询：" + row.label + " 考期")?.location, row.id);
  }
  assert.match(await browser.request(audio), /登录/);
  assert.equal(calls, 0);
  user = "owner";
  respond = body => Response.json({ ...body, provider: "playwright", ...browserTarget(body) });
  const output = await browser.request(audio);
  assert.ok(output.split("\n").includes(sets[0].audio));
  assert.match(output, /尚未下载/);
  respond = body => Response.json({ ...body, provider: "playwright", ...browserTarget(body), url: "https://example.org" });
  assert.doesNotMatch(await browser.request(audio), /example.org|尚未下载/);
  respond = body => Response.json({
    action: "dates", location: body.location, provider: "playwright", title: "Seoul",
    source: browserTarget(body).source, computer: ["2027-01-02"], paper: [], asOf: "2026-12-27", stale: true, partial: true
  });
  const calendar = await browser.request(dates);
  assert.match(calendar, /非实时数据/);
  assert.match(calendar, /2027-01-02/);
  respond = body => Response.json({ action: "read", provider: "playwright", title: "Official", text: "Sample",
    source: browserTarget(body).source, links: [{ url: sets[0].pdf, title: "Download" },
      { url: "https://example.org", title: "Other" }] });
  const read = await browser.request(parse("官网查询：雅思听力"));
  assert.ok(read.split("\n").includes(sets[0].pdf));
  assert.doesNotMatch(read, /example.org/);
  respond = () => new Response("", { status: 429 });
  assert.match(await browser.request(audio), /频繁/);
  let lookupSignal;
  respond = (_, signal) => { lookupSignal = signal; return new Promise(() => {}); };
  simulateTimeout = true;
  assert.match(await browser.request(dates), /超过 55 秒/);
  assert.ok(lookupSignal.aborted);
  simulateTimeout = false;
  const controller = new AbortController();
  const pending = browser.request(dates, controller.signal);
  controller.abort();
  await assert.rejects(pending, /TASK_INTERRUPTED/);
  assert.ok(lookupSignal.aborted);
  respond = () => { user = "other"; return null; };
  await assert.rejects(browser.request(audio), /TASK_OWNER_CHANGED/);
  console.log("Official browser commands, scope, account isolation and explicit file confirmation passed.");
}

run().catch(error => { console.error(error); process.exitCode = 1; });
