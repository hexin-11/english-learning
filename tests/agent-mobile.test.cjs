"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const loadAgent = require("./agent-graph-vm.cjs");

const worker = "https://xiaohe-english-agent-hexin11.hexin20021111.workers.dev";
const token = "fixture.owner.only";
const ownerEmail = "owner@fixture.test";
const source = (name) => fs.readFileSync(path.join(__dirname, "../js", name), "utf8");

function page(stored = new Map()) {
  const sent = [];
  const listeners = new Map();
  const fixture = {
    owner: "alice", userId: "alice", ownsPrivateLessons: true, roleStatus: "ready",
    provider: "gemini", language: "zh", sessions: 0,
    session: async () => ({ data: { session: { user: { id: "alice", email: fixture.email }, access_token: token } } })
  };
  const window = {
    XiaoHeContext: require("../js/agent-context.js"),
    XiaoHeToolContext: require("../js/agent-tool-context.js"),
    SiteI18n: { current: () => fixture.language },
    APP_CONFIG: { agentApiBase: worker },
    AccountWorkspace: { currentOwner: () => fixture.owner },
    CoursePrivacy: { isOwnerEmail: (email) => email === ownerEmail },
    localStorage: {
      getItem: (key) => stored.get(key) || null,
      setItem: (key, value) => stored.set(key, value),
      removeItem: (key) => stored.delete(key)
    },
    addEventListener: (name, listener) => listeners.set(name, listener),
    dispatchEvent() {}, requestAnimationFrame() {}, setTimeout, clearTimeout
  };
  const elements = new Map();
  const document = {
    readyState: "loading", addEventListener() {}, querySelectorAll: () => [],
    createElement: () => ({ dataset: {}, style: {}, classList: { toggle() {} }, setAttribute() {}, append() {},
      removeAttribute() {}, addEventListener() {},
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
      if (fixture.offline) throw new Error("offline");
      if (fixture.respond) return fixture.respond(options);
      return new Response(JSON.stringify({ type: "done", provider: fixture.provider, reply: "OK" }) + "\n");
    }
  });
  vm.runInContext(source("cloud-sync.js").replace(/\}\)\(\);\s*$/, `
    client = { auth: { getSession: () => { fixture.sessions++; return fixture.session(); } } };
    window.setUser = () => {
      activeUser = fixture.userId ? { id: fixture.userId, email: fixture.email, is_anonymous: fixture.anonymous } : null;
      activeOwnsPrivateLessons = fixture.ownsPrivateLessons;
      roleStatus = fixture.roleStatus;
      legacyOwnerLookup = fixture.legacy;
    };
    window.verifyDesktopVoice = verifyDesktopVoice;
    window.setUser();
  })();`), sandbox);
  loadAgent(source("agent.js").replace(/\}\)\(\);\s*$/, `
    Object.assign(window, { newToolTask, runConversation, requestReply, sendMessage, resumePendingTask,
      endPendingTask, init, conversation: () => state.messages });
  })();`), sandbox);
  const task = () => window.newToolTask("How do I say hello?", [], null);
  const ask = (image = null) => window.requestReply(task(), image, { remaining: 60000 });
  const chat = () => window.runConversation(task(), null);
  function open() {
    document.querySelector("#agent-panel").hidden = true;
    window.setTimeout = () => 0; // Skip the background health check.
    window.init();
    window.setTimeout = setTimeout;
  }
  const emit = (name, event) => listeners.get(name)?.(event);
  return { fixture, window, sent, ask, chat, stored, open, emit, status: document.querySelector("#agent-status") };
}

async function checkModelListAccess() {
  const { window, sent, fixture } = page();
  const { signal } = new AbortController();
  const getModels = window.CloudAuth.getTutorModels;
  assert.equal(await getModels("alice", signal, "https://untrusted.invalid"), null);
  await assert.rejects(getModels("bob", signal, worker), /TASK_OWNER_CHANGED/);
  assert.equal(sent.length, 0);
  await getModels("alice", signal, worker);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, worker + "/api/chat/models");
  const { options } = sent[0];
  assert.equal(options.method, "GET");
  assert.equal(options.headers.Authorization, "Bearer " + token);
  assert.equal(options.redirect, "error");
  assert.equal(options.cache, "no-store");
  fixture.owner = "guest";
  await assert.rejects(getModels("alice", signal, worker), /TASK_OWNER_CHANGED/);
  assert.equal(sent.length, 1);
}

async function checkTabRecovery() {
  const historyKey = "hexin-xiaohe-chat:v1";
  const taskKey = "hexin-xiaohe-task:v1";
  const first = "请记住，我在练习一般过去时。";
  const followup = "用刚才的时态给我出一道填空题。";
  for (const action of ["resume", "end", "send"]) {
    const a = page();
    const b = page(a.stored);
    a.open();
    b.open();
    await a.window.sendMessage(first);
    if (action === "send") {
      // A suspended tab can acquire the lock before delayed storage events arrive.
      b.window.navigator = { locks: { request: (_name, _options, callback) => callback({}) } };
      await b.window.sendMessage(followup);
      assert.equal(JSON.parse(b.sent[0].options.body).history[0]?.content, first);
    } else {
      a.fixture.offline = true;
      await a.window.sendMessage(followup);
      assert.ok(a.stored.has(taskKey));
      b.emit("storage", { key: taskKey });
      assert.equal(b.window.conversation().at(-1)?.content, followup);
      if (action === "resume") await b.window.resumePendingTask();
      else await b.window.endPendingTask();
      assert.equal(b.sent.length, action === "resume" ? 1 : 0);
    }
    const history = JSON.parse(a.stored.get(historyKey));
    assert.deepEqual(history.slice(0, 3).map((item) => item.content), [first, "OK", followup], action);
    assert.equal(history.length, 4);
    assert.equal(history[3].role, "assistant");
    assert.equal(a.stored.has(taskKey), false);
    a.emit("pageshow", { persisted: true });
    assert.deepEqual(Array.from(a.window.conversation(), (item) => item.content), history.map((item) => item.content));
    a.fixture.offline = false;
    await a.window.sendMessage("再练一道。");
    assert.equal(JSON.parse(a.stored.get(historyKey)).length, 6);
    b.emit("storage", { key: historyKey });
    assert.equal(b.window.conversation().length, 6);
    a.stored.delete(historyKey);
    b.emit("storage", { key: historyKey });
    assert.equal(b.window.conversation().length, 0, "a cleared chat must stay cleared in the other tab");
  }

  const local = page();
  local.open();
  const write = local.window.localStorage.setItem;
  local.window.localStorage.setItem = (key, value) => {
    if (key === historyKey) throw new Error("storage unavailable");
    write(key, value);
  };
  await local.window.sendMessage(first);
  local.emit("pageshow", { persisted: true });
  await local.window.sendMessage(followup);
  assert.equal(JSON.parse(local.sent.at(-1).options.body).history[0]?.content, first);
  local.fixture.owner = "bob";
  local.stored.set(historyKey, JSON.stringify([{ role: "user", content: "Other workspace" }]));
  local.emit("storage", { key: historyKey });
  assert.equal(local.window.conversation()[0].content, first, "do not load a different owner's chat before the switch");
  local.emit("storage", { key: "hexin-active-workspace:v1" });
  assert.deepEqual(Array.from(local.window.conversation(), (item) => item.content), ["Other workspace"]);
}

async function checkVoiceAccess() {
  const { fixture, window, sent } = page();
  const endpoint = worker + "/api/voice";
  const body = JSON.stringify({ action: "speak", voiceId: "1".repeat(64), text: "Hello." });
  const controller = new AbortController();
  const post = () => window.CloudAuth.postTutorVoice("alice", body, controller.signal);
  assert.equal(window.CloudAuth.getState().canUseDesktopVoice, true);
  await window.verifyDesktopVoice();
  assert.equal(fixture.sessions, 0, "normal owner profiles need no extra network check");
  window.APP_CONFIG.agentApiBase = "https://untrusted.invalid";
  assert.equal(await window.CloudAuth.postTutorChat(endpoint, "alice", body), null);
  await post();
  assert.equal(sent.length, 1);
  const { url, options } = sent.pop();
  assert.equal(url, endpoint);
  assert.equal(options.headers.Authorization, "Bearer " + token);
  assert.equal(options.headers["Content-Type"], "application/json");
  assert.equal(options.credentials, "omit");
  assert.equal(options.redirect, "error");
  assert.equal(options.body, body);
  assert.equal(options.signal, controller.signal);
  fixture.owner = "bob";
  await assert.rejects(post(), /TASK_OWNER_CHANGED/);
  fixture.owner = "alice";
  fixture.roleStatus = "checking";
  window.setUser();
  assert.equal(await post(), null);
  fixture.roleStatus = "ready";
  fixture.ownsPrivateLessons = false;
  window.setUser();
  assert.equal(await post(), null);
  fixture.ownsPrivateLessons = true;
  window.setUser();
  fixture.session = async () => {
    controller.abort();
    return { data: { session: { user: { id: "alice" }, access_token: token } } };
  };
  assert.equal(await post(), null);
  assert.equal(sent.length, 0, "never fall back to an unauthenticated voice request");
}

async function checkVoiceRecovery() {
  const endpoint = worker + "/api/voice";
  const probe = JSON.stringify({ action: "authorize" });
  const audio = JSON.stringify({ action: "prepare", audio: "fixture" });
  const verified = () => Response.json({ action: "authorize", ownerId: "alice" });
  const setup = (options = {}) => {
    const { fixture, window, sent } = page();
    Object.assign(fixture, { email: ownerEmail, ownsPrivateLessons: false, respond: verified }, options);
    window.setUser();
    const post = () => window.CloudAuth.postTutorVoice("alice", audio);
    const enabled = () => window.CloudAuth.getState().canUseDesktopVoice;
    assert.equal(enabled(), false);
    return { fixture, window, sent, post, enabled };
  };
  for (const options of [{}, { roleStatus: "schema-missing" }, { legacy: true, ownsPrivateLessons: true }]) {
    const { fixture, window, sent, enabled, post } = setup(options);
    window.APP_CONFIG.agentApiBase = "https://untrusted.invalid";
    assert.equal(await post(), null);
    await window.verifyDesktopVoice();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, endpoint);
    assert.equal(sent[0].options.body, probe);
    assert.equal(sent[0].options.headers.Authorization, "Bearer " + token);
    assert.equal(enabled(), true);
    assert.equal(window.CloudAuth.getState().ownsPrivateLessons, fixture.ownsPrivateLessons);
    if (!fixture.ownsPrivateLessons) {
      assert.equal(await window.CloudAuth.postTutorChat(worker + "/api/chat/stream", "alice", "{}"), null);
    }
    await window.verifyDesktopVoice();
    await post();
    assert.deepEqual(sent.map(r => r.options.body), [probe, audio]);
    fixture.email = "other@fixture.test";
    window.setUser();
    assert.equal(enabled(), false);
    assert.equal(await post(), null);
    assert.equal(sent.length, 2);
  }
  for (const options of [
    { email: "other@fixture.test" }, { anonymous: true }, { userId: "" }, { owner: "bob" },
    { session: async () => ({ data: { session: { user: { id: "alice", email: "other@fixture.test" }, access_token: token } } }) },
    { session: async () => ({ data: { session: { user: { id: "bob", email: ownerEmail }, access_token: token } } }) }
  ]) {
    const { window, sent, enabled, post } = setup(options);
    await window.verifyDesktopVoice();
    assert.equal(enabled(), false);
    assert.equal(await post(), null);
    assert.equal(sent.length, 0, "unrelated sessions must not trigger a network probe");
  }
  for (const options of [
    { offline: true },
    { respond: () => Response.json({ action: "authorize", ownerId: "bob" }) },
    { respond: () => Response.json({ action: "authorize", ownerId: "alice" }, { status: 403 }) }
  ]) {
    const { window, sent, enabled, post } = setup(options);
    await window.verifyDesktopVoice();
    assert.equal(enabled(), false);
    assert.equal(await post(), null);
    assert.deepEqual(sent.map(r => r.options.body), [probe]);
  }
  const p = setup();
  p.fixture.respond = () => {
    p.fixture.owner = "bob";
    return verified();
  };
  await p.window.verifyDesktopVoice();
  p.fixture.owner = "alice";
  assert.equal(p.enabled(), false, "a late response cannot grant access after a workspace switch");
  assert.equal(await p.post(), null);
  assert.deepEqual(p.sent.map(r => r.options.body), [probe]);
  const revoked = setup();
  await revoked.window.verifyDesktopVoice();
  revoked.fixture.respond = () => new Response(null, { status: 403 });
  assert.equal((await revoked.post()).status, 403);
  assert.equal(revoked.enabled(), false);
  assert.equal(await revoked.post(), null);
  assert.deepEqual(revoked.sent.map(r => r.options.body), [probe, audio], "no further uploads after revocation");
}

(async () => {
  await checkVoiceAccess();
  await checkVoiceRecovery();
  await checkModelListAccess();
  await checkTabRecovery();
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
  console.log("Mobile tutor authorization, model status and cross-tab recovery tests passed.");
})().catch((error) => { console.error(error); process.exitCode = 1; });
