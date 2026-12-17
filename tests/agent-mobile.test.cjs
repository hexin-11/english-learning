"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const worker = "https://xiaohe-english-agent-hexin11.hexin20021111.workers.dev";
const token = "fixture.owner.only";
const source = (name) => fs.readFileSync(path.join(__dirname, "../js", name), "utf8");

function page() {
  const sent = [];
  const stored = new Map();
  const fixture = {
    owner: "alice", userId: "alice", ownsPrivateLessons: true, roleStatus: "ready",
    provider: "gemini", language: "zh", sessions: 0,
    session: async () => ({ data: { session: { user: { id: "alice" }, access_token: token } } })
  };
  const window = {
    XiaoHeContext: require("../js/agent-context.js"),
    XiaoHeToolContext: require("../js/agent-tool-context.js"),
    SiteI18n: { current: () => fixture.language },
    APP_CONFIG: { agentApiBase: worker },
    AccountWorkspace: { currentOwner: () => fixture.owner },
    localStorage: {
      getItem: (key) => stored.get(key) || null,
      setItem: (key, value) => stored.set(key, value),
      removeItem: (key) => stored.delete(key)
    },
    dispatchEvent() {}, requestAnimationFrame() {}, setTimeout, clearTimeout
  };
  const elements = new Map();
  const document = {
    readyState: "loading", addEventListener() {}, querySelectorAll: () => [],
    createElement: () => ({ dataset: {}, classList: { toggle() {} }, setAttribute() {}, append() {},
      replaceChildren() {}, querySelector: () => null, focus() {} }),
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, this.createElement());
      return elements.get(selector);
    }
  };
  const sandbox = vm.createContext({
    window, document, fixture, AbortController, TextDecoder, CustomEvent: class {},
    async fetch(url, options) {
      sent.push({ url, options });
      return new Response(JSON.stringify({ type: "done", provider: fixture.provider, reply: "OK" }) + "\n");
    }
  });
  vm.runInContext(source("cloud-sync.js").replace(/\}\)\(\);\s*$/, `
    client = { auth: { getSession: () => { fixture.sessions++; return fixture.session(); } } };
    window.setUser = () => {
      activeUser = fixture.userId ? { id: fixture.userId } : null;
      activeOwnsPrivateLessons = fixture.ownsPrivateLessons;
      roleStatus = fixture.roleStatus;
    };
    window.setUser();
  })();`), sandbox);
  vm.runInContext(source("agent.js").replace(/\}\)\(\);\s*$/, `
    Object.assign(window, { newToolTask, runConversation, requestReply });
  })();`), sandbox);
  const task = () => window.newToolTask("How do I say hello?", [], null);
  const ask = (image = null) => window.requestReply(task(), image, { remaining: 60000 });
  const chat = () => window.runConversation(task(), null);
  return { fixture, window, sent, ask, chat, stored, status: document.querySelector("#agent-status") };
}

(async () => {
  const { fixture, window, sent, ask, chat, status, stored } = page();
  fixture.provider = "local-qwen";
  await chat();
  assert.equal(status.textContent, "微调版");
  assert.equal(status.dataset.status, "online");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, worker + "/api/chat/stream");
  assert.equal(sent[0].options.redirect, "error");
  assert.equal(sent[0].options.credentials, "omit");
  assert.equal(sent[0].options.headers.Authorization, "Bearer " + token);
  assert.ok(!sent[0].options.body.includes(token) && !JSON.stringify([...stored]).includes(token));
  assert.ok(!JSON.stringify(window.CloudAuth.getState()).includes(token));
  fixture.provider = "gemini";
  await chat();
  assert.equal(status.textContent, "在线");
  fixture.language = "en";
  fixture.provider = "local-qwen";
  await chat();
  assert.equal(status.textContent, "Fine-tuned");
  const checks = fixture.sessions;
  await ask({ mimeType: "image/jpeg", data: "test" });
  assert.equal(sent.at(-1).options.headers.Authorization, undefined);
  for (const origin of ["http://127.0.0.1:8787", worker + ".example.org", worker + "/proxy", "http://" + worker.slice(8)]) {
    window.APP_CONFIG.agentApiBase = origin;
    await ask();
    assert.equal(sent.at(-1).options.headers.Authorization, undefined);
  }
  window.APP_CONFIG.agentApiBase = worker;
  fixture.ownsPrivateLessons = false;
  window.setUser();
  await ask();
  assert.equal(sent.at(-1).options.headers.Authorization, undefined);
  fixture.userId = "";
  fixture.owner = "guest";
  window.setUser();
  await ask();
  assert.equal(sent.at(-1).options.headers.Authorization, undefined);
  assert.equal(fixture.sessions, checks);

  for (const bad of [
    async () => { throw new Error("refresh unavailable"); },
    async () => ({ error: "refresh unavailable" }),
    async () => ({ data: { session: { user: { id: "alice" }, access_token: token, expires_at: 1 } } })
  ]) {
    const p = page();
    p.fixture.session = bad;
    await p.ask();
    assert.equal(p.sent.length, 1);
    assert.equal(p.sent[0].options.headers.Authorization, undefined);
  }
  for (const change of ["workspace", "session", "logout"]) {
    const p = page();
    p.fixture.session = async () => {
      if (change === "workspace") p.fixture.owner = "bob";
      if (change === "logout") { p.fixture.userId = ""; p.window.setUser(); }
      return { data: { session: { user: { id: change === "session" ? "bob" : "alice" }, access_token: token } } };
    };
    await assert.rejects(p.ask(), /TASK_OWNER_CHANGED/);
    assert.equal(p.sent.length, 0);
  }
  console.log("Mobile tutor authorization and model status tests passed.");
})().catch((error) => { console.error(error); process.exitCode = 1; });
