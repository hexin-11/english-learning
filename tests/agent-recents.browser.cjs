"use strict";

// Real UI, account workspace, task graph and localStorage. No external services.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const root = path.resolve(__dirname, "..");
const site = "https://recents.test";
const original = "解释 cobalt";
const answer = "Cobalt is a blue metal.";
const second = "解释 apricot";
const renamed = "杏子的英文用法";
const paused = "解释 walnut";

function installAuth(question, reply) {
  const workspace = window.AccountWorkspace;
  // Seed only on first load. Reloading must use whatever the application saved.
  if (!workspace.currentOwner()) {
    workspace.activateUser("owner");
    localStorage.setItem("hexin-xiaohe-chat:v1", JSON.stringify([
      { role: "user", content: question, timestamp: Date.now() - 5000 },
      { role: "assistant", content: reply, timestamp: Date.now() - 4000, modelLabel: "Gemini Flash" }
    ]));
  }
  window.CloudAuth = {
    getState() {
      const id = workspace.currentOwner();
      return { signedIn: id !== "guest", userId: id === "guest" ? "" : id };
    },
    async getTutorModels(id, signal) {
      return id === workspace.currentOwner() ? fetch("/api/chat/models", { signal }) : null;
    },
    async postTutorChat(url, id, body, signal) {
      if (id !== workspace.currentOwner() || id === "guest") return null;
      return fetch(url, { method: "POST", body, signal, headers: { "X-Test-Account": id } });
    }
  };
  window.switchTestAccount = id => {
    if (id === "guest") workspace.activateGuest();
    else workspace.activateUser(id);
    window.dispatchEvent(new CustomEvent("hexin:auth-changed", { detail: window.CloudAuth.getState() }));
  };
}

async function check(browser, width) {
  const mobile = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: mobile ? 812 : 900 }, isMobile: mobile, hasTouch: mobile,
    serviceWorkers: "block", locale: "zh-CN", reducedMotion: "reduce"
  });
  const requests = [], errors = [];
  let pauseNext = false;
  await context.route("**/*", route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== site) return route.abort();
    const script = body => route.fulfill({ contentType: "application/javascript", body });
    if (url.pathname === "/js/config.js") return script("window.APP_CONFIG = { agentApiBase: location.origin };");
    if (url.pathname === "/js/cloud-sync.js") return script("(" + installAuth.toString() +
      ")(" + JSON.stringify(original) + "," + JSON.stringify(answer) + ");");
    if (url.pathname === "/health") return route.fulfill({ json: { ok: true, configured: true } });
    if (url.pathname === "/api/chat/models") return route.fulfill({
      json: { models: [{ id: "gemini", model: "gemini-2.5-flash" }] }
    });
    if (url.pathname === "/api/chat/stream" && req.method() === "POST") {
      requests.push({ account: req.headers()["x-test-account"] || "guest", body: req.postDataJSON() });
      if (pauseNext) {
        pauseNext = false;
        return route.fulfill({ status: 503, json: { error: "MODEL_UNAVAILABLE" } });
      }
      return route.fulfill({ contentType: "application/x-ndjson", body: JSON.stringify({
        type: "done", provider: "gemini", model: "gemini-2.5-flash", toolCalls: [], reply: "模拟回答 " + requests.length
      }) + "\n" });
    }
    const file = path.resolve(root, url.pathname.slice(1) || "index.html");
    return file.startsWith(root + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()
      ? route.fulfill({ path: file }) : route.abort();
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(6000);
  const panel = page.locator("#agent-panel");
  const log = panel.locator("#agent-messages");
  const drawer = panel.locator("#agent-recents");
  const toggle = panel.locator("#agent-recent-toggle");
  const create = panel.locator("#agent-new-chat");
  const edit = drawer.locator(".agent-recent-input");
  const input = panel.locator("#agent-input");
  const resume = panel.locator("#agent-task-resume");
  const row = title => drawer.locator(".agent-recent-item").filter({ hasText: title });
  const openButton = title => row(title).locator(".agent-recent-open");
  const click = locator => mobile ? locator.tap() : locator.click();
  const hidden = locator => locator.waitFor({ state: "hidden" });
  const visibleMessage = value => log.getByText(value, { exact: true }).waitFor();
  const history = () => requests.at(-1).body.history.map(item => item.content);

  async function ready() {
    if (await panel.isHidden()) await click(page.locator("#agent-launcher"));
    await toggle.waitFor();
    await page.waitForFunction(() => document.querySelector("#agent-model-select:not(:disabled) option[value=gemini]"));
  }
  async function showDrawer() {
    if (await drawer.isHidden()) await click(toggle);
    await drawer.waitFor();
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  }
  async function select(title) {
    await showDrawer();
    await click(openButton(title));
    await hidden(drawer);
  }
  async function newChat() {
    if (await create.isHidden()) await showDrawer();
    await click(create);
    await hidden(drawer);
    await hidden(log.locator(".agent-message-user").first());
    await hidden(resume);
  }
  async function send(message, { pause = false, account = "owner", continuing = false } = {}) {
    const n = requests.length + 1;
    pauseNext = pause;
    if (continuing) await click(resume);
    else {
      await input.fill(message);
      await click(panel.locator("#agent-send"));
    }
    if (pause) await resume.waitFor();
    else await visibleMessage("模拟回答 " + n);
    assert.equal(requests.length, n);
    assert.equal(requests.at(-1).account, account);
    assert.equal(requests.at(-1).body.message, message);
    return "模拟回答 " + n;
  }
  async function fits(selector) {
    const layout = await page.locator(selector).evaluate(async element => {
      const panel = element.closest("#agent-panel");
      await Promise.all(panel.getAnimations({ subtree: true })
        .filter(a => Number.isFinite(a.effect.getComputedTiming().endTime)).map(a => a.finished.catch(() => {})));
      const box = element.getBoundingClientRect();
      return { left: box.left, right: box.right, width: box.width, overflow: element.scrollWidth - element.clientWidth };
    });
    assert.ok(layout.width > 0 && layout.left >= -1 && layout.right <= width + 1 && layout.overflow <= 1,
      selector + " " + JSON.stringify(layout));
  }
  try {
    await page.goto(site);
    await ready();
    await visibleMessage(original);
    await visibleMessage(answer);
    await fits(".agent-header");
    await fits(".agent-recent-bar");
    await showDrawer();
    await openButton("cobalt").waitFor();
    assert.equal(await openButton("cobalt").getAttribute("aria-current"), "true");
    await fits("#agent-recents");
    await page.keyboard.press("Escape");
    await hidden(drawer);
    assert.ok(await panel.isVisible());
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");

    await newChat();
    await newChat();
    await input.fill("未发出的新话题");
    await showDrawer();
    assert.equal(await drawer.locator(".agent-recent-item").count(), 1, "empty chats stay out of recent history");
    await select("cobalt");
    assert.equal(await input.inputValue(), "");
    await newChat();
    assert.equal(await input.inputValue(), "未发出的新话题");
    const firstReply = await send(second);
    assert.deepEqual(history(), []);
    const followUp = "apricot 的复数呢";
    await send(followUp);
    assert.deepEqual(history(), [second, firstReply]);
    await showDrawer();
    await click(row("apricot").locator(".agent-recent-rename"));
    await edit.fill("取消这个名称");
    await edit.press("Escape");
    await hidden(edit);
    await openButton("apricot").waitFor();
    assert.doesNotMatch(await drawer.innerText(), /取消这个名称/);
    if (mobile) await click(row("apricot").locator(".agent-recent-rename"));
    else await openButton("apricot").dblclick();
    await edit.fill(renamed);
    await edit.press("Enter");
    await openButton(renamed).waitFor();
    await page.reload();
    await ready();
    await showDrawer();
    await openButton(renamed).waitFor();
    assert.equal(await drawer.locator(".agent-recent-item").count(), 2);
    await select("cobalt");
    await visibleMessage(answer);
    assert.doesNotMatch(await log.innerText(), /apricot/);
    await send("cobalt 怎么读");
    assert.deepEqual(history(), [original, answer]);
    const draft = "还未发送的 cobalt 例句";
    await input.fill(draft);

    // A paused task in the second chat must not block the first chat.
    await select(renamed);
    assert.equal(await input.inputValue(), "");
    await visibleMessage(followUp);
    await send(paused, { pause: true });
    const priorHistory = history();
    assert.ok(priorHistory.includes(second));
    await select("cobalt");
    await hidden(resume);
    assert.equal(await input.inputValue(), draft);
    await send("cobalt 的例句");
    assert.doesNotMatch(JSON.stringify(history()), /walnut|apricot/);
    if (!mobile) {
      await send("cobalt 的词源", { pause: true });
      await select(renamed);
      await resume.waitFor();
      await select("cobalt");
      await send("cobalt 的词源", { continuing: true });
      await hidden(resume);
    }
    await page.reload();
    await ready();
    await hidden(resume);
    await showDrawer();
    await row(renamed).locator(".agent-recent-paused").waitFor();
    await select(renamed);
    await resume.waitFor();
    await send(paused, { continuing: true });
    assert.deepEqual(history(), priorHistory);
    await hidden(resume);

    const clear = panel.locator("#agent-clear");
    await click(clear);
    await visibleMessage(second);
    await click(clear);
    await hidden(log.locator(".agent-message-user").first());
    await showDrawer();
    assert.equal(await row(renamed).count(), 0);
    await select("cobalt");
    await visibleMessage(original);
    await visibleMessage(answer);
    await visibleMessage("cobalt 的例句");
    await page.reload();
    await ready();
    await visibleMessage(original);
    assert.doesNotMatch(await page.evaluate(() => localStorage.getItem("hexin-xiaohe-chat:v1")), /apricot|walnut/);

    for (const account of ["reader", "guest"]) {
      await input.fill("私密草稿");
      await showDrawer();
      await page.evaluate(id => window.switchTestAccount(id), account);
      await ready();
      await showDrawer();
      assert.doesNotMatch(await drawer.textContent() + await log.textContent(), /cobalt|杏子|apricot|walnut|reader/i);
      await page.keyboard.press("Escape");
      await hidden(drawer);
      assert.equal(await input.inputValue(), "");
      await send("解释 " + account, { account });
      assert.deepEqual(history(), []);
    }
    assert.deepEqual(errors, []);
    console.log("Recent chats, history isolation, rename, pause, clear and account switch passed", width);
  } catch (error) {
    console.error({ width, errors, recents: await drawer.allTextContents(), messages: await log.allTextContents(),
      requests: requests.map(r => r.body.message) });
    throw error;
  } finally { await context.close(); }
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    for (const width of [320, 390, 1280]) await check(browser, width);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
