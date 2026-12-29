// Run the shipped site and real graph in a new Chrome profile. No outside requests.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright-core");

const root = path.resolve(__dirname, "..");
const site = "https://graph.test";
const headers = { "Access-Control-Allow-Origin": "*" };
const key = "hexin-xiaohe-task:v1";
const command = "请收藏 orchard，再告诉我这个词的意思。";
const remove = "请取消收藏 orchard，再解释这个词。";
const retry = "请比较 late 和 early 的意思。";
const persistent = "请给出 soon 的英文释义。";
const quota = "请翻译晚上好。";
const interrupted = "请解释 afternoon 的意思。";
const action = (id, verb) => ({ id, name: "update_word_state", args: { word: "orchard", action: verb } });

async function check(browser, mobile) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 375, height: 812 } : { width: 1280, height: 900 },
    isMobile: mobile, hasTouch: mobile, locale: "zh-CN", serviceWorkers: "block"
  });
  const calls = [], dialogs = [], errors = [];
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === site) {
      const file = path.resolve(root, url.pathname.slice(1) || "index.html");
      return file.startsWith(root + path.sep) ? route.fulfill({ path: file }) : route.abort();
    }
    if (url.pathname === "/health") return route.fulfill({ headers, json: { ok: true, configured: true } });
    if (url.pathname !== "/api/chat/stream") return route.abort();
    const body = route.request().postDataJSON();
    calls.push(body);
    const attempt = calls.filter(call => call.message === body.message).length;
    const fail = status => route.fulfill({ status, headers, json: { error: "REQUEST_FAILED" } });
    const done = (reply, toolCalls = []) => route.fulfill({
      headers, contentType: "application/x-ndjson", body: JSON.stringify({
        type: "done", reply, provider: "fixture", toolCalls
      }) + "\n"
    });
    switch (body.message) {
      case command:
        if (attempt === 1) return done("", [action("save", "favorite")]);
        if (attempt === 2) return fail(400);
        // A repeated proposal with a fresh call ID must not repeat a completed write.
        if (attempt === 3) return done("", [action("another-id", "favorite")]);
        return done("orchard 的意思是果园。已收藏。");
      case remove:
        if (attempt === 1) return done("", [action("remove", "unfavorite")]);
        return done("已保留原来的收藏。");
      case retry:
        return attempt === 1 ? fail(503) : done("early 指早，late 指晚。");
      case persistent:
        return fail(503);
      case quota:
        return route.fulfill({ status: 503, headers, json: { error: "QUOTA_EXHAUSTED" } });
      case interrupted:
        return route.fulfill({ headers, contentType: "application/x-ndjson",
          body: '{"type":"delta","text":"afternoon"}\n{"type":"error","error":"REQUEST_FAILED"}\n' });
      default:
        return fail(400);
    }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", e => errors.push(e.message));
  page.on("dialog", async dialog => {
    dialogs.push({ type: dialog.type(), message: dialog.message() });
    if (dialogs.length === 1 && dialog.type() === "confirm" && /orchard/i.test(dialog.message())) {
      await dialog.accept();
    } else await dialog.dismiss();
  });
  const open = async () => {
    // One synthetic public lesson. Approval, persistence and verification run in the app.
    await page.evaluate(() => {
      window.ENGLISH_LESSONS = [{ id: "garden", number: 1, title: "Garden", words: [
        { english: "orchard", chinese: "果园" }
      ], sentences: [] }];
    });
    if (await page.locator("#agent-panel").isHidden()) await page.locator("#agent-launcher").click();
  };
  const ask = async message => {
    await page.locator("#agent-input").fill(message);
    await page.locator("#agent-send").click();
  };
  const resume = page.locator("#agent-task-resume");
  const checkpoint = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
  const favorites = () => page.evaluate(() => window.LearningStorage.getState().favorites);
  const waitForReply = reply => page.locator(".agent-message-assistant p").getByText(reply, { exact: true }).waitFor();
  try {
    await page.goto(site);
    assert.equal(await page.evaluate(() => Boolean(typeof window.XiaoHeGraph?.run === "function" &&
      typeof window.XiaoHeLangGraph?.StateGraph === "function")), true, "browser must load LangGraph");
    await open();
    await ask(command);
    await resume.waitFor();
    assert.equal(calls.length, 2, "do not retry HTTP 400");
    assert.equal(dialogs.length, 1);
    const saved = await checkpoint();
    assert.equal(saved.message, command);
    assert.equal(saved.graph.version, 1);
    assert.equal(saved.graph.next, "retrieve");
    const result = saved.trace[0].results[0].result;
    assert.equal(result.ok, true);
    assert.equal(result.verification.verified, true);
    assert.deepEqual(await favorites(), [result.wordId]);
    await page.reload();
    await open();
    await resume.waitFor();
    assert.equal((await checkpoint()).id, saved.id);
    assert.equal(calls.length, 2);
    await resume.click();
    await waitForReply("orchard 的意思是果园。已收藏。");
    assert.equal(calls.length, 4);
    assert.deepEqual(calls[2].trace, calls[1].trace);
    assert.equal(calls[3].trace.at(-1).results[0].result.repeatedCallSkipped, true);
    assert.equal(dialogs.length, 1, "saved approval must not be requested a second time");
    assert.equal(await checkpoint(), null);
    assert.deepEqual(await favorites(), [result.wordId]);

    await ask(remove);
    await waitForReply("已保留原来的收藏。");
    assert.equal(dialogs.length, 2);
    assert.equal(dialogs[1].type, "confirm");
    assert.match(dialogs[1].message, /orchard/i);
    assert.equal(calls.at(-1).trace[0].results[0].result.error, "USER_DENIED");
    assert.deepEqual(await favorites(), [result.wordId]);
    assert.equal(await checkpoint(), null);

    await ask(retry);
    await waitForReply("early 指早，late 指晚。");
    assert.equal(calls.filter(call => call.message === retry).length, 2);
    assert.equal(await checkpoint(), null);
    // Transient upstream failures may retry once. Quota and partial replies must not.
    for (const [message, attempts] of [[persistent, 2], [quota, 1], [interrupted, 1]]) {
      await ask(message);
      await resume.waitFor();
      assert.equal(calls.filter(call => call.message === message).length, attempts);
      assert.equal((await checkpoint()).message, message);
      await page.locator("#agent-task-end").click();
      await resume.waitFor({ state: "hidden" });
      assert.equal(await checkpoint(), null);
    }
    assert.equal(dialogs.length, 2);
    assert.deepEqual(errors, []);
    console.log("LangGraph approval, verified write, reload, resume, deduplication and retry passed", mobile ? "mobile" : "desktop");
  } catch (error) {
    console.error({ mobile, errors, calls: calls.map(c => [c.message, c.trace.length]), dialogs,
      progress: await page.locator("#agent-task-progress").innerText(),
      messages: await page.locator("#agent-messages").innerText() });
    throw error;
  } finally { await context.close(); }
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try { await check(browser, false); await check(browser, true); }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
