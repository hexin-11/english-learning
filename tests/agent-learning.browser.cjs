"use strict";
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const path = require("node:path");

async function run(browser, mobile) {
  const ctx = await browser.newContext({ isMobile: mobile, hasTouch: mobile, serviceWorkers: "block",
    viewport: mobile ? { width: 375, height: 812 } : { width: 1280, height: 860 } });
  const site = "https://study.test", headers = { "Access-Control-Allow-Origin": "*" };
  const chats = [], batches = [], errors = [];
  const note = "The lighthouse is on a cliff.";
  await ctx.route("**/*", route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin === site) return route.fulfill({ path: path.join(__dirname, "..", pathname.slice(1) || "index.html") });
    if (pathname === "/health") return route.fulfill({ headers, json: { ok: true, configured: true } });
    if (pathname === "/api/embeddings") {
      const { texts } = route.request().postDataJSON();
      batches.push(...texts);
      return route.fulfill({ headers, json: { model: "@cf/baai/bge-m3", data: texts.map(text => {
        const v = Array(1024).fill(0);
        v[text === note || text.includes("灯塔") ? 1 : 2] = 1;
        return v;
      }) } });
    }
    if (pathname === "/api/chat/stream") {
      chats.push(route.request().postDataJSON());
      return route.fulfill({ headers, body: JSON.stringify({ type: "done", provider: "fixture",
        reply: "Try using the word in a new sentence.", toolCalls: [] }) + "\n", contentType: "application/x-ndjson" });
    }
    return route.abort();
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(6000);
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(site + "/#home");
  await page.evaluate(() => {
    window.ENGLISH_LESSONS = [{ id: "one", number: 1, title: "Travel",
      words: [{ id: "trip", english: "trip", chinese: "旅行" }] }];
    window.LessonEditor = window.LessonImporter = window.CoursePrivacy = undefined;
    window.XiaoHeRetrieval.setEnabled(true);
  });
  const $ = selector => page.locator(selector);
  const open = () => $("#xh-memory-open").click();
  const close = () => $("#xm-close").click();
  const recall = () => page.evaluate(async () => {
    const v = new Float32Array(1024);
    v[1] = 1;
    return window.XiaoHeMemorySearch.recall("海岸灯塔", { model: window.XiaoHeKnowledge.model, vector: v });
  });
  await $("#agent-launcher").click();
  await open();
  assert.equal(await $("#xm-vector").isChecked(), false);
  await $("#xm-text").fill("临时笔记");
  await $("#xm-save").click();
  const card = $("#xm-list article").first();
  await card.getByText("编辑", { exact: true }).click();
  await $("#xm-text").fill(note);
  await $("#xm-save").click();
  await card.getByText("置顶", { exact: true }).click();
  assert.match(await card.innerText(), /已置顶/);
  assert.ok(await $("#xh-memory").evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  await close();
  await page.evaluate(() => window.XiaoHeRetrieval.prepare("我记得海岸灯塔", []));
  assert.equal(batches.some(text => text.includes("lighthouse")), false, "no incidental indexing of notes");
  await open();
  await $("#xm-vector").check();
  await close();
  assert.equal((await recall())[0]?.text, note);
  assert.equal((await recall())[0]?.text, note);
  assert.equal(batches.filter(text => text === note).length, 1);
  const count = batches.length;
  await page.evaluate(() => window.XiaoHeMemorySearch.recall("不要使用记忆，找灯塔"));
  assert.equal(batches.length, count);
  assert.equal(await page.evaluate(async text =>
    (await window.XiaoHeKnowledge.memoryStore().known([text], {})).size, note), 1);
  await open();
  page.once("dialog", d => d.accept());
  await card.getByText("删除", { exact: true }).click();
  await page.waitForFunction(async text =>
    (await window.XiaoHeKnowledge.memoryStore().known([text], {})).size === 0, note);
  assert.deepEqual(await recall(), []);
  await $("#xm-vector").uncheck();
  await close();
  const ask = async text => {
    const before = await $(".agent-audit").count();
    await $("#agent-input").fill(text);
    await $("#agent-send").click();
    await page.waitForFunction(n => document.querySelectorAll(".agent-audit").length === n + 1, before);
    return chats.at(-1);
  };
  const study = await ask("按照我的复习计划，今天学什么？");
  assert.ok(study.context.studyPlan && Number.isFinite(study.context.studyPlan.remaining));
  assert.equal((await ask("不要使用记忆，怎么制定复习计划？")).context.studyPlan, undefined);
  assert.equal((await ask("搜索课程里的 trip")).context.studyPlan, undefined);
  const last = $(".agent-message-assistant").last();
  assert.match(await last.locator(".xh-citations").textContent(), /第1课.*Travel.*trip/);
  assert.match(await last.locator(".agent-audit").innerText(), /本次请求 1 次/);
  await last.locator(".agent-memory-save").click();
  assert.match(await $("#xm-text").inputValue(), /new sentence/);
  await $("#xm-save").click();
  await close();
  await page.reload();
  await $("#agent-launcher").click();
  await $(".agent-audit").last().waitFor();
  await open();
  assert.match(await card.innerText(), /new sentence/);
  await page.evaluate(() => {
    window.AccountWorkspace = { currentOwner: () => "different-user" };
    window.dispatchEvent(new Event("hexin:auth-changed"));
  });
  await $("#xh-memory").waitFor({ state: "detached" });
  assert.deepEqual(await recall(), []);
  assert.deepEqual(errors, []);
  await ctx.close();
  console.log("Saved notes, consent, cache, sources, plan, audit and account isolation passed", mobile ? "mobile" : "desktop");
}
(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try { for (const mobile of [true, false]) await run(browser, mobile); }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
