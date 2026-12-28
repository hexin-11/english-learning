import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { setImmediate as flush } from "node:timers/promises";
import vm from "node:vm";
import worker, { TutorRelay } from "../worker/src/index.mjs";
import { BROWSER_REQUEST_BYTES, BROWSER_TIMEOUT, browserTarget } from "../worker/src/browser-protocol.mjs";
import { startBridge } from "../server/tutor-bridge.js";
import config from "../js/config.js";

const origin = "https://hexin-11.github.io";
const endpoint = "https://worker.test/api/browser";
const bearer = "Bearer example.owner.token";
const key = "0".repeat(64);
const privateUser = { id: "alice", email: "owner@example.test", email_confirmed_at: "2026-01-01" };
const body = { action: "resource", setId: "l01", kind: "pdf" };
const good = { ...body, provider: "playwright", ...browserTarget(body) };
const check = { action: "check", provider: "playwright" };
const headers = { Origin: origin, "Content-Type": "application/json", Authorization: bearer };
const nativeFetch = globalThis.fetch;
let identity = privateUser;
globalThis.fetch = async (url, options) => {
  assert.equal(url, config.supabaseUrl + "/auth/v1/user");
  assert.equal(options.redirect, "manual");
  assert.equal(options.headers.Authorization, bearer);
  return identity ? Response.json(identity) : new Response(null, { status: 401 });
};

async function testWorker() {
  globalThis.WebSocketRequestResponsePair = class {};
  let online = true;
  let result = good;
  const messages = [];
  const socket = {
    readyState: 1,
    send(text) {
      const request = JSON.parse(text);
      messages.push(request);
      const data = JSON.stringify({ id: request.id, result });
      relay.webSocketMessage({}, data);
      relay.webSocketMessage(this, JSON.stringify({ id: "late", result }));
      if (result) relay.webSocketMessage(this, data);
    }
  };
  const relay = new TutorRelay({
    getWebSockets: () => online ? [socket] : [],
    setWebSocketAutoResponse() {}
  });
  const env = {
    TUTOR_RELAY_SECRET: key, TUTOR_OWNER_EMAIL: privateUser.email,
    TUTOR_RELAY: { idFromName: name => name, get: () => ({
      fetch: (url, init) => relay.fetch(new Request(url, init))
    }) }
  };
  const call = (value = body, overrides = {}) => worker.fetch(new Request(endpoint, {
    method: "POST", headers: { ...headers, ...overrides },
    body: typeof value === "string" ? value : JSON.stringify(value)
  }), env);
  const probe = authorization => worker.fetch(new Request("https://worker.test/api/tutor/browser-check", {
    method: "POST", headers: { Authorization: authorization }, body: JSON.stringify(body)
  }), env);
  assert.equal((await worker.fetch(new Request(endpoint), env)).status, 405);
  const options = await worker.fetch(new Request(endpoint, { method: "OPTIONS", headers }), env);
  assert.match(options.headers.get("Access-Control-Allow-Headers"), /Authorization/);
  for (const override of [{ Origin: "null" }, { Origin: "" }, { Origin: "https://other.test" },
    { Authorization: "" }, { Authorization: "Bearer " + key }]) {
    assert.equal((await call(body, override)).status, 403);
  }
  for (identity of [null, { ...privateUser, is_anonymous: true },
    { ...privateUser, email_confirmed_at: null }, { ...privateUser, email: "other@example.test" }]) {
    assert.equal((await call()).status, 403);
  }
  identity = privateUser;
  assert.equal((await call(body, { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await call(" ".repeat(BROWSER_REQUEST_BYTES + 1))).status, 413);
  for (const invalid of ["{", { action: "check" }, { ...body, url: "https://not-allowed.test" },
    { action: "read", page: "unknown" }, { ...body, file: "a.pdf" }]) {
    assert.equal((await call(invalid)).status, 400);
  }
  assert.equal((await probe(bearer)).status, 403);
  assert.equal(messages.length, 0);
  const reply = await call();
  assert.equal(reply.status, 200);
  assert.equal(reply.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await reply.json(), good);
  assert.deepEqual(messages[0], { id: messages[0].id, kind: "browser", body, timeout: BROWSER_TIMEOUT });
  assert.ok(!JSON.stringify(messages).includes("example.owner.token"));
  result = check;
  assert.deepEqual(await (await probe("Bearer " + key)).json(), check);
  assert.deepEqual(messages.at(-1).body, { action: "check" });
  for (result of [check, { ...good, url: "https://elsewhere.test" }, { ...good, extra: true }]) {
    assert.equal((await call()).status, 503);
  }
  online = false;
  assert.equal((await call()).status, 503);
  online = true;
  result = null;
  const waiting = call();
  await flush();
  assert.ok(relay.waiting);
  assert.equal((await call()).status, 503);
  relay.disconnect(socket);
  assert.equal((await waiting).status, 503);
  assert.equal(relay.waiting, null);
}

async function testBridge() {
  let socket;
  class Socket extends EventEmitter {
    constructor() { super(); socket = this; this.readyState = 1; this.sent = []; }
    send(text, done) { this.sent.push(JSON.parse(text)); done(); }
    terminate() { this.readyState = 3; this.emit("close"); }
  }
  let run;
  let calls = 0;
  const stop = await startBridge("TUTOR_RELAY_SECRET=" + key, {
    Socket, voiceService: null, service: { run: assert.fail, stop() {} },
    browserRunner: async (value, options) => { calls++; return run(value, options); }
  });
  const send = async overrides => {
    const payload = { id: randomUUID(), kind: "browser", timeout: BROWSER_TIMEOUT, body, ...overrides };
    socket.emit("message", Buffer.from(JSON.stringify(payload)));
    await flush();
    return socket.sent.find(reply => reply.id === payload.id);
  };
  try {
    for (const change of [{ timeout: 500000 }, { task: "read" }, { body: { ...body, command: "go" } },
      { body: { action: "read", page: "file:///secret" } }]) {
      assert.equal((await send(change)).error, "UNAVAILABLE");
    }
    assert.equal(calls, 0);
    run = () => good;
    assert.deepEqual((await send()).result, good);
    run = () => ({ ...good, filename: "private.pdf" });
    assert.equal((await send()).error, "UNAVAILABLE");
    run = () => { throw new Error("private desktop message"); };
    const error = await send();
    assert.equal(error.error, "UNAVAILABLE");
    assert.ok(!JSON.stringify(error).includes("private"));
    let aborted = false;
    run = (_, { signal }) => new Promise(resolve => signal.addEventListener("abort", () => {
      aborted = true;
      resolve(good);
    }));
    assert.equal(await send(), undefined);
    assert.equal((await send()).error, "UNAVAILABLE");
    socket.terminate();
    await flush();
    assert.ok(aborted);
  } finally { stop(); }
}

async function testLoopback() {
  const require = createRequire(import.meta.url);
  const runner = require("../server/ielts-browser.js");
  const original = runner.runBrowserTask;
  let calls = 0;
  runner.runBrowserTask = async input => { calls++; assert.deepEqual(input, body); return good; };
  process.env.TUTOR_OWNER_EMAIL = privateUser.email;
  process.argv.push("--local-tutor");
  const { server } = require("../server/server.js");
  process.argv.pop();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const local = "http://127.0.0.1:" + server.address().port;
    const call = (overrides = {}, data = body) => nativeFetch(local + "/api/browser", {
      method: "POST", headers: { ...headers, Origin: local, ...overrides }, body: JSON.stringify(data)
    });
    assert.equal((await call({ Origin: origin })).status, 403);
    assert.equal((await call({ Origin: "null" })).status, 403);
    assert.equal((await call({ Origin: "" })).status, 403);
    assert.equal((await call({ Authorization: "" })).status, 403);
    identity = { ...privateUser, email: "other@example.test" };
    assert.equal((await call()).status, 403);
    identity = privateUser;
    assert.equal((await call({}, { action: "check" })).status, 400);
    assert.equal(calls, 0);
    assert.deepEqual(await (await call()).json(), good);
    assert.equal(calls, 1);
  } finally {
    server.close();
    runner.runBrowserTask = original;
  }
}

async function testWeb() {
  for (const local of [false, true]) for (const legacy of [false, true]) {
    const location = new URL(local ? "http://127.0.0.1:8787" : origin);
    const sent = [];
    const fixture = { current: "alice", user: privateUser, legacy };
    const window = {
      location, setTimeout, clearTimeout, APP_CONFIG: { agentApiBase: "https://other.test" },
      CoursePrivacy: { isOwnerEmail: email => email === privateUser.email },
      AccountWorkspace: { currentOwner: () => fixture.current }, localStorage: { getItem: () => null }
    };
    const source = readFileSync(new URL("../js/cloud-sync.js", import.meta.url), "utf8");
    vm.runInNewContext(source.replace(/\}\)\(\);\s*$/, `
      activeOwnsPrivateLessons = true; roleStatus = "ready"; activeUser = fixture.user;
      legacyOwnerLookup = fixture.legacy;
      client = { auth: { getSession: async () => ({ data: { session: { user: fixture.user, access_token: "example.owner.token" } } }) } };
    })();`), {
      window, fixture, document: { readyState: "loading", addEventListener() {}, querySelector: () => local },
      fetch: async (url, opts) => { sent.push({ url, opts }); return Response.json(good); }
    });
    const { postBrowserTask } = window.CloudAuth;
    assert.equal(await postBrowserTask("guest", body), null);
    if (legacy) {
      assert.equal(window.CloudAuth.getState().canUseDesktopVoice, false);
      assert.equal(window.CloudAuth.getState().canUseDesktopBrowser, local);
      assert.equal(await window.CloudAuth.postTutorVoice("alice", "{}"), null);
      if (!local) {
        assert.equal(await postBrowserTask("alice", body), null);
        assert.equal(sent.length, 0);
        continue;
      }
      fixture.user = { ...privateUser, email: "other@example.test" };
      assert.equal(await postBrowserTask("alice", body), null);
      assert.equal(sent.length, 0);
      fixture.user = privateUser;
    }
    assert.deepEqual(await (await postBrowserTask("alice", body)).json(), good);
    assert.equal(sent[0].url, (local ? location.origin : config.agentApiBase) + "/api/browser");
    assert.equal(sent[0].opts.redirect, "error");
    assert.equal(sent[0].opts.headers.Authorization, bearer);
    fixture.current = "bob";
    assert.equal(await postBrowserTask("alice", body), null);
    fixture.current = "alice";
    fixture.user = { id: "bob" };
    await assert.rejects(postBrowserTask("alice", body), /TASK_OWNER_CHANGED/);
    assert.equal(sent.length, 1);
  }
}

try {
  await testWorker();
  await testBridge();
  await testWeb();
  await testLoopback();
} finally { globalThis.fetch = nativeFetch; }
console.log("Playwright private owner, request limits, desktop relay, disconnect and same-origin checks passed.");
