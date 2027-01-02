"use strict";

// Exercise the real app shell, spelling IDs, IELTS catalogue and account keys.
// Every network request is served locally or blocked.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright-core");
const site = "https://study-plan.test";
const errors = [];

async function check(browser, mobile) {
  const ctx = await browser.newContext({
    viewport: mobile ? { width: 375, height: 812 } : { width: 1280, height: 900 },
    isMobile: mobile, hasTouch: mobile, serviceWorkers: "block", locale: "zh-CN"
  });
  await ctx.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== site) return route.abort();
    const script = body => route.fulfill({ contentType: "application/javascript", body });
    if (url.pathname === "/js/config.js") return script("window.APP_CONFIG = {};");
    if (url.pathname === "/js/cloud-sync.js") return script("");
    return route.fulfill({ path: path.resolve(__dirname, "..", url.pathname.slice(1) || "index.html") });
  });
  const page = await ctx.newPage();
  await page.clock.install({ time: new Date(2027, 0, 2, 10, 30) });
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(7000);
  await page.goto(site + "/#home");
  await page.evaluate(() => {
    window.AccountWorkspace.activateGuest();
    window.ENGLISH_LESSONS = [{ id: "trip", title: "Test", number: 1,
      words: [{ english: "apple", chinese: "苹果" }, { english: "pear", chinese: "梨" }],
      sentences: [{ english: "I love apples.", chinese: "我喜欢苹果。" }] }];
    localStorage.setItem("hexin-spelling-preferences:v1", JSON.stringify({
      mistakes: { word: ["word:trip:1"], sentence: ["sentence:trip:sentence-0"] }
    }));
    const paper = window.IELTSPracticeSets.find(p => p.skill === "reading" && p.questions.length);
    localStorage.setItem("hexin-ielts-results:v1:guest", JSON.stringify({
      [paper.id]: { history: [], wrong: [String(paper.questions[0].number)] }
    }));
    window.dispatchEvent(new Event("hexin:auth-changed"));
  });
  const plan = page.locator("#study-plan-root");
  const dialog = page.locator(".plan-dialog");
  const summary = () => page.evaluate(() => window.XiaoHeStudyPlan.summary());
  assert.equal((await summary()).weakSentences, 1);
  assert.equal((await summary()).focus, "reading");
  await plan.getByText("开始复习").click();
  assert.equal(await dialog.locator("h3").textContent(), "pear");
  assert.equal(await dialog.getByText("梨").count(), 0);
  await dialog.getByText("显示答案").click();
  assert.equal(await dialog.getByText("梨").count(), 1);
  assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth));
  await dialog.getByRole("button", { name: /忘了/ }).click();
  assert.equal(await dialog.locator("h3").textContent(), "I love apples.");
  await dialog.getByText("显示答案").click();
  await dialog.getByRole("button", { name: /记得/ }).click();
  await dialog.getByText("关闭").click();
  assert.equal((await summary()).completed, 1);
  assert.equal((await summary()).remaining, 1);
  assert.equal(await page.evaluate(() => localStorage.getItem("hexin-study-plan:v1")), null);
  assert.doesNotMatch(await page.evaluate(() => localStorage.getItem("hexin-study-plan:v1:guest")), /pear|apple|苹果|我喜欢/);
  await plan.getByText("去错题库").click();
  await page.locator('#ielts-tabs [data-category="wrong"][aria-pressed="true"]').waitFor();
  await page.evaluate(() => { location.hash = "#home"; });
  await plan.getByText("开始复习").click();
  assert.equal(await dialog.locator("h3").textContent(), "apple");
  await dialog.getByText("显示答案").click();
  await dialog.getByRole("button", { name: /轻松/ }).click();
  await dialog.getByText("本轮完成").waitFor();
  await dialog.getByText("关闭").click();
  assert.equal((await summary()).remaining, 0);
  await page.clock.fastForward(601000);
  await plan.getByText("开始复习").click();
  assert.equal((await summary()).due, 1);
  assert.equal(await dialog.locator("h3").textContent(), "pear");
  await page.evaluate(() => {
    window.AccountWorkspace.activateUser("alice");
    window.CloudAuth = { getState: () => ({ signedIn: true, userId: "alice" }) };
    window.dispatchEvent(new Event("hexin:auth-changed"));
    window.changedKeys = [];
    window.addEventListener("hexin:data-changed", e => window.changedKeys.push(e.detail.key));
  });
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await summary()).completed, 0);
  assert.equal((await summary()).weakSentences, 0);
  assert.equal((await summary()).ielts.length, 0);
  await plan.getByText("开始复习").click();
  await dialog.getByText("显示答案").click();
  await dialog.getByRole("button", { name: /轻松/ }).click();
  assert.ok(await page.evaluate(() => window.changedKeys.includes("hexin-study-plan:v1")));
  assert.equal((await summary()).completed, 1);
  await page.evaluate(() => {
    window.AccountWorkspace.activateUser("bob");
    window.dispatchEvent(new Event("hexin:auth-changed"));
  });
  assert.equal(await summary(), null, "do not expose plans while the workspace and auth disagree");
  assert.equal(await page.evaluate(() => localStorage.getItem("hexin-study-plan:v1")), null);
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await check(browser, true);
    await check(browser, false);
    assert.deepEqual(errors, []);
    console.log("Study plan mobile and desktop Chrome tests passed.");
  } finally { await browser.close(); }
})().catch(error => { console.error(errors, error); process.exitCode = 1; });
