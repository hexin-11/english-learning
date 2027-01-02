"use strict";

// Run the actual site, account workspaces and graph with an isolated in-memory
// chat service. Every HTTP request is fulfilled locally or blocked.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const root = path.resolve(__dirname, "..");
const site = "https://model-selector.test";
const publicModels = [
  { id: "gemini", model: "gemini-2.5-flash" },
  { id: "cloudflare-workers-ai", model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" }
];
const gptLabels = {
  "gpt-6.3-astra": "GPT-6.3 Astra", "gpt-6.2-sol": "GPT-6.2 Sol", "gpt-6.1-terra": "GPT-6.1 Terra",
  "gpt-5.4-mini": "GPT-5.4 mini", "gpt-5.4": "GPT-5.4", "gpt-5.4-nano": "GPT-5.4 nano"
};
// Serve the models out of order with a duplicate default alias.
const ownerList = [
  { id: "openai", model: "gpt-5.4-mini" }, ...publicModels, { id: "local", model: "qwen" },
  ...Object.keys(gptLabels).reverse().map(id => ({ id, model: id }))
];

// This replaces cloud-sync.js only. Keep the real account-change event and
// exercise both the authenticated requests and the ordinary public fetch.
function installAuth() {
  const workspace = window.AccountWorkspace;
  if (!workspace.currentOwner()) workspace.activateUser("owner");
  const allowed = owner => owner === "owner" && workspace.currentOwner() === owner;
  const headers = { "X-Fixture-Owner": "owner" };
  window.CloudAuth = {
    getState() {
      const userId = workspace.currentOwner();
      return { signedIn: userId !== "guest", userId: userId === "guest" ? "" : userId };
    },
    async getTutorModels(owner, signal) {
      return allowed(owner) ? fetch("/api/chat/models", { signal, headers }) : null;
    },
    async postTutorChat(url, owner, body, signal) {
      return allowed(owner) ? fetch(url, { method: "POST", body, signal, headers }) : null;
    }
  };
  window.switchTestAccount = owner => {
    if (owner === "guest") workspace.activateGuest();
    else workspace.activateUser(owner);
    window.dispatchEvent(new CustomEvent("hexin:auth-changed", { detail: window.CloudAuth.getState() }));
  };
}

async function check(browser, width) {
  const mobile = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: mobile ? 812 : 900 }, isMobile: mobile, hasTouch: mobile,
    locale: "zh-CN", serviceWorkers: "block", reducedMotion: "reduce"
  });
  const calls = [], lists = [], errors = [];
  let pollutePublicList = false;
  let failNext = false;
  await context.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== site) return route.abort();
    const script = body => route.fulfill({ contentType: "application/javascript", body });
    if (url.pathname === "/js/config.js") return script("window.APP_CONFIG = { agentApiBase: location.origin };");
    if (url.pathname === "/js/cloud-sync.js") return script("(" + installAuth.toString() + ")();");
    if (url.pathname === "/health") return route.fulfill({ json: { ok: true, configured: true } });
    const authorized = request.headers()["x-fixture-owner"] === "owner";
    if (url.pathname === "/api/chat/models" && request.method() === "GET") {
      lists.push(authorized);
      const models = authorized || pollutePublicList ? ownerList : publicModels;
      return route.fulfill({ json: { models } });
    }
    if (url.pathname === "/api/chat/stream" && request.method() === "POST") {
      const body = request.postDataJSON();
      calls.push({ authorized, body });
      if (failNext) {
        failNext = false;
        return route.fulfill({ status: 503, json: { error: "MODEL_UNAVAILABLE" } });
      }
      const provider = body.modelChoice?.startsWith("gpt-") ? "openai"
        : body.modelChoice === "local" ? "local-qwen" : body.modelChoice || "gemini";
      const model = ownerList.find(entry => entry.id === (body.modelChoice || "gemini"))?.model;
      return route.fulfill({ contentType: "application/x-ndjson", body: JSON.stringify({
        type: "done", provider, model, toolCalls: [], reply: "测试回复 " + calls.length
      }) + "\n" });
    }
    const file = path.resolve(root, url.pathname.slice(1) || "index.html");
    return file.startsWith(root + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()
      ? route.fulfill({ path: file }) : route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  page.on("pageerror", error => errors.push(error.message));
  const picker = page.locator("select#agent-model-select");
  const responseModel = page.locator(".agent-message-assistant").last().locator(".agent-model-name");

  async function ready(authorized, expected) {
    if (await page.locator("#agent-panel").isHidden()) await page.locator("#agent-launcher").click();
    await picker.waitFor();
    await page.waitForFunction(() => {
      const select = document.getElementById("agent-model-select");
      return !select.disabled && Array.from(select.options).some(option => option.value === "gemini");
    });
    const expectedOptions = [
      ["auto", "自动选择"], ...(authorized ? Object.entries(gptLabels) : []),
      ["gemini", "Gemini Flash"], ["cloudflare-workers-ai", "Llama 3.3 70B"],
      ...(authorized ? [["local", "本机微调"]] : [])
    ];
    const actual = await picker.evaluate(select => Array.from(select.options, option => [option.value, option.text]));
    assert.deepEqual(actual, expectedOptions);
    assert.equal(await picker.inputValue(), expected);
    assert.equal(lists.at(-1), authorized);
  }

  async function headerFits() {
    const layout = await page.locator(".agent-header").evaluate(async header => {
      await Promise.all(header.closest("#agent-panel").getAnimations().map(animation => animation.finished));
      const box = element => {
        const { left, right, width } = element.getBoundingClientRect();
        return { left, right, width };
      };
      const select = header.querySelector("#agent-model-select");
      const style = getComputedStyle(select);
      const canvas = document.createElement("canvas").getContext("2d");
      canvas.font = [style.fontWeight, style.fontSize, style.fontFamily].join(" ");
      const textWidth = Math.max(...Array.from(select.options, option => canvas.measureText(option.text).width));
      return {
        textWidth, available: select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        ...box(header), viewport: window.innerWidth, overflow: header.scrollWidth - header.clientWidth,
        controls: [".agent-identity", "#agent-model-select", "#agent-clear", "#agent-close"]
          .map(selector => box(header.querySelector(selector)))
      };
    });
    const details = JSON.stringify(layout);
    assert.equal(layout.viewport, width, details);
    assert.ok(layout.textWidth <= layout.available + 1, details);
    assert.ok(layout.left >= -1 && layout.right <= width + 1 && layout.overflow <= 1, details);
    let edge = layout.left;
    for (const control of layout.controls) {
      assert.ok(control.width > 0 && control.left >= edge - 1 && control.right <= layout.right + 1, details);
      edge = control.right;
    }
  }

  async function send(choice, authorized) {
    const next = calls.length + 1;
    const message = "请给出 soon 的英文释义。";
    await page.locator("#agent-input").fill(message);
    await page.locator("#agent-send").click();
    await page.locator(".agent-message-assistant").getByText("测试回复 " + next, { exact: true }).waitFor();
    assert.equal(calls.length, next);
    const call = calls.at(-1);
    assert.equal(call.authorized, authorized);
    assert.equal(call.body.message, message);
    assert.equal(call.body.modelChoice ?? "auto", choice);
    const labels = { ...gptLabels, local: "Qwen", gemini: "Gemini Flash", auto: "Gemini Flash",
      "cloudflare-workers-ai": "Llama 3.3 70B" };
    assert.equal(await responseModel.textContent(), labels[choice]);
  }

  try {
    await page.goto(site);
    await ready(true, "auto");
    await picker.selectOption("gpt-6.3-astra");
    await headerFits();
    await page.reload();
    await ready(true, "gpt-6.3-astra");
    await send("gpt-6.3-astra", true);
    for (const choice of [...Object.keys(gptLabels).slice(1), "local", "cloudflare-workers-ai", "gemini", "auto"]) {
      await picker.selectOption(choice);
      await send(choice, true);
    }
    const before = calls.length;
    const failingModel = mobile ? "gpt-6.3-astra" : "gpt-5.4-nano";
    const recoveryModel = "gpt-6.2-sol";
    await picker.selectOption(failingModel);
    failNext = true;
    await page.locator("#agent-input").fill("请给出 later 的英文释义。");
    await page.locator("#agent-send").click();
    const resume = page.locator("#agent-task-resume");
    await resume.waitFor();
    assert.match(await page.locator("#agent-task-progress-detail").textContent(), /切换模型/);
    assert.equal(calls.length, before + 1);
    assert.equal(calls.at(-1).body.modelChoice, failingModel);
    await picker.selectOption(recoveryModel);
    await resume.click();
    await page.getByText("测试回复 " + (before + 2), { exact: true }).waitFor();
    assert.equal(calls.at(-1).body.modelChoice, recoveryModel);
    assert.equal(calls.at(-1).body.message, "请给出 later 的英文释义。");
    assert.equal(await responseModel.textContent(), gptLabels[recoveryModel]);
    if (!mobile) {
      const image = await picker.screenshot();
      await page.locator("#agent-image-input").setInputFiles({ name: "test.png", mimeType: "image/png", buffer: image });
      const notice = page.locator("#agent-model-notice");
      await notice.waitFor();
      assert.match(await notice.textContent(), /Gemini/);
      await picker.selectOption("gemini");
      await notice.waitFor({ state: "hidden" });
      await page.locator("#agent-attachment-remove").click();
    }
    await picker.selectOption("gpt-6.1-terra");
    await page.evaluate(() => window.switchTestAccount("reader"));
    await ready(false, "auto");
    await picker.selectOption("gemini");
    await send("gemini", false);
    await page.evaluate(() => window.switchTestAccount("owner"));
    await ready(true, "gpt-6.1-terra");
    // Even an incorrectly cached public response must not expose private choices.
    pollutePublicList = true;
    await page.evaluate(() => window.switchTestAccount("guest"));
    await ready(false, "auto");
    await headerFits();
    await send("auto", false);
    pollutePublicList = false;
    await page.evaluate(() => window.switchTestAccount("reader"));
    await ready(false, "gemini");
    assert.deepEqual(errors, []);
    console.log("Model selection, request, reload, workspace isolation and header layout passed", width);
  } catch (error) {
    console.error({ width, errors, lists, choices: calls.map(c => c.body.modelChoice),
      options: await picker.allTextContents(), notice: await page.locator("#agent-model-notice").allTextContents() });
    throw error;
  } finally { await context.close(); }
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    for (const width of [320, 390, 1280]) await check(browser, width);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
