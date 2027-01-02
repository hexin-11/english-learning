"use strict";

// Two isolated browsers share only the mock account RPC, never localStorage.
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const site = "https://auto-index.test";
const question = "航班延误";
const delayed = "The flight was delayed.";
const revised = "Our flight was postponed.";
// Large enough to require another batch. A duplicate and a sensitive field
// should never consume a second embedding or a slot in the document index.
const terms = Array.from({ length: 64 }, (_, i) => "term " + i);
const course = { id: "trip", number: 1, title: "Travel", sentences: [{ english: delayed }],
  words: [...terms, terms[0], "password: test-only"].map(english => ({ english })) };
const added = { id: "fruit", number: 2, title: "Fruit", words: [{ english: "apple" }] };
const material = "Listening practice";
const errors = [];
const accounts = {
  learner: { automatic: true, epoch: 0, docs: new Map() },
  other: { automatic: null, epoch: 0, docs: new Map() }
};

function vector(text) {
  const row = Array(1024).fill(0);
  row[[question, delayed, revised].includes(text) ? 0 : 1] = 1;
  return row;
}

async function device(browser, mobile) {
  const ctx = await browser.newContext({
    isMobile: mobile, hasTouch: mobile, serviceWorkers: "block", locale: "zh-CN",
    viewport: mobile ? { width: 375, height: 812 } : { width: 1280, height: 880 }
  });
  const embedded = [];
  const calls = [];
  await ctx.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== site) return route.abort();
    const script = body => route.fulfill({ contentType: "application/javascript", body });
    if (url.pathname === "/js/config.js") return script("window.APP_CONFIG = { agentApiBase: location.origin };");
    if (url.pathname === "/js/cloud-sync.js") return script("");
    if (url.pathname === "/health") return route.fulfill({ json: { ok: true, configured: true } });
    if (url.pathname === "/api/embeddings") {
      const { texts } = route.request().postDataJSON();
      embedded.push(...texts);
      return route.fulfill({ json: { model: "@cf/baai/bge-m3", data: texts.map(vector) } });
    }
    return route.fulfill({ path: path.join(root, url.pathname.slice(1) || "index.html") });
  });
  const page = await ctx.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(12000);
  await page.exposeFunction("fixtureRpc", (name, args) => {
    const { p_owner, p_hashes, p_query, p_limit, p_items, p_epoch, p_enabled } = args;
    const account = accounts[p_owner];
    calls.push(name);
    if (!account || /flight|航班|Travel|Listening practice/.test(JSON.stringify(args))) {
      errors.push("Unauthorized owner or plain text in vector RPC");
      return { error: { message: "INVALID_REQUEST" } };
    }
    const { docs, epoch, automatic } = account;
    if (name === "xiaohe_vector_known") {
      return { data: { epoch, automatic, hashes: p_hashes.filter(key => docs.has(key)) } };
    }
    if (name === "xiaohe_vector_upsert") {
      if (!automatic || p_items.length > 64) errors.push("Unauthorized write or oversized batch");
      if (p_epoch !== epoch || !automatic) return { error: { message: "VECTOR_INDEX_CLEARED" } };
      const before = docs.size;
      for (const item of p_items) docs.set(item.doc_hash, item.embedding);
      return { data: docs.size - before };
    }
    if (name === "xiaohe_vector_match") {
      const hits = p_hashes.filter(key => docs.has(key)).map(doc_hash => ({
        doc_hash, score: docs.get(doc_hash).reduce((sum, val, i) => sum + val * p_query[i], 0)
      }));
      return { data: hits.sort((a, b) => b.score - a.score).slice(0, p_limit) };
    }
    if (name === "xiaohe_vector_auto") {
      account.automatic = p_enabled;
      if (!p_enabled) account.epoch++;
      return { data: account.automatic };
    }
    if (name === "xiaohe_vector_clear") {
      account.automatic = false;
      docs.clear();
      return { data: ++account.epoch };
    }
    errors.push("Unexpected RPC " + name);
    return { error: { message: "UNKNOWN_RPC" } };
  });
  let session = 0;
  const login = async (id, lessons) => {
    await page.goto(site + "/?session=" + ++session + "#ielts", { waitUntil: "load" });
    await page.evaluate(({ id, lessons, material }) => {
      window.ENGLISH_LESSONS = lessons;
      window.LessonEditor = window.LessonImporter = window.CoursePrivacy = undefined;
      window.IELTSKnowledge = { documents: () => [{ text: material, source: "听力" }], has: () => false };
      window.AccountWorkspace = { currentOwner: () => id };
      const detail = { signedIn: id !== "guest", userId: id === "guest" ? "" : id };
      window.written = 0;
      window.CloudAuth = {
        getState: () => detail, vectorBackend: () => "pgvector",
        async vectorRpc(name, params) {
          const result = await window.fixtureRpc(name, params);
          if (name === "xiaohe_vector_known") window.preferenceChecked = true;
          if (name === "xiaohe_vector_upsert") window.written += result.data;
          return result;
        }
      };
      window.dispatchEvent(new CustomEvent("hexin:auth-changed", { detail }));
    }, { id, lessons, material });
  };
  const change = lessons => page.evaluate(lessons => {
    window.ENGLISH_LESSONS = lessons;
    window.dispatchEvent(new Event("xiaohe:knowledge-changed"));
  }, lessons);
  const find = () => page.evaluate(async query =>
    (await window.XiaoHeRetrieval.find(query)).hits.map(hit => hit.text), question);
  const ready = () => page.waitForFunction(() =>
    window.XiaoHeKnowledge.mode() === "cloud" && window.XiaoHeRetrieval.isEnabled());
  return { ctx, page, login, change, find, ready, calls, embedded };
}

async function check(browser) {
  const desktop = await device(browser, false);
  const { docs } = accounts.learner;
  await desktop.login("learner", [course]);
  await desktop.ready();
  let expected = 0;
  const saved = async texts => {
    expected += texts.length;
    await desktop.page.waitForFunction(count => window.written >= count, expected);
    const n = await desktop.page.evaluate(async texts =>
      (await window.XiaoHeKnowledge.open().known(texts)).size, texts);
    assert.equal(n, texts.length);
  };
  const initial = [course.title, delayed, material, ...terms];
  await saved(initial);
  assert.deepEqual(desktop.embedded.sort(), initial.sort());
  assert.equal(docs.size, initial.length);

  const phone = await device(browser, true);
  await phone.login("learner", [course]);
  await phone.ready();
  assert.deepEqual(await phone.find(), [delayed]);
  const relevant = await phone.page.evaluate(async query => {
    const history = [{ role: "user", content: "Private chat" }];
    const { context } = await window.XiaoHeRetrieval.prepare(query, history);
    return context.relevantLessons.flatMap(lesson => lesson.sentences.map(sentence => sentence.english));
  }, question);
  assert.deepEqual(relevant, [delayed], "a cloud result must reach the tutor context");
  assert.deepEqual(phone.embedded, [question], "new device needs only the query vector");
  assert.ok(phone.calls.includes("xiaohe_vector_match"));
  assert.equal(docs.size, initial.length, "queries must not enter the index");

  await desktop.page.bringToFront();
  desktop.embedded.length = 0;
  await desktop.change([course, added]);
  await saved([added.title, "apple"]);
  assert.deepEqual(desktop.embedded.sort(), [added.title, "apple"].sort());
  desktop.embedded.length = 0;
  const edited = { ...course, sentences: [{ english: revised }] };
  await desktop.ctx.setOffline(true);
  await desktop.page.waitForFunction(() => !navigator.onLine);
  await desktop.change([edited, added]);
  await desktop.ctx.setOffline(false);
  await desktop.page.waitForFunction(() => navigator.onLine);
  await saved([revised]);
  assert.deepEqual(desktop.embedded, [revised]);
  await phone.page.bringToFront();
  // Simulate the same account's refreshed course snapshot arriving on mobile.
  await phone.change([edited, added]);
  assert.deepEqual(await phone.find(), [revised]);
  await phone.change([added]);
  assert.deepEqual(await phone.find(), [], "removed text must be excluded even if the hash still exists");
  assert.deepEqual(phone.embedded.filter(text => text !== question), []);

  await phone.page.locator(".ielts-header [data-xh-knowledge]").click();
  await phone.page.locator("#xh-pause").click();
  await phone.page.locator("#xh-pause").waitFor({ state: "hidden" });
  assert.equal(accounts.learner.automatic, false);
  const before = docs.size;
  desktop.embedded.length = 0;
  await desktop.page.bringToFront();
  assert.deepEqual(await desktop.find(), [], "an open session must respect a pause on another device");
  await desktop.login("learner", [course, { ...added, title: "Not authorized after pause" }]);
  await desktop.change([added]);
  await phone.login("other", [course]);
  await phone.change([course, added]);
  await Promise.all([desktop, phone].map(d => d.page.waitForFunction(() => window.preferenceChecked)));
  for (const d of [desktop, phone]) {
    assert.equal(await d.page.evaluate(() => window.XiaoHeRetrieval.isEnabled()), false);
  }
  await Promise.all([desktop, phone].map(d => d.page.evaluate(() => window.XiaoHeRetrieval.find("Travel"))));
  assert.equal(docs.size, before);
  assert.equal(accounts.other.docs.size, 0);
  assert.deepEqual(desktop.embedded, []);
  assert.deepEqual(phone.embedded.filter(text => text !== question), []);
  await phone.page.bringToFront();
  await phone.page.locator(".ielts-header [data-xh-knowledge]").click();
  await phone.page.locator("#xh-where").selectOption("cloud");
  await phone.page.locator("#xh-build").click();
  await phone.ready();
  await phone.page.waitForFunction(() => window.written > 0);
  assert.equal(accounts.other.automatic, true);
  assert.equal(docs.size, before);
  phone.page.once("dialog", dialog => dialog.accept());
  await phone.page.locator("#xh-erase").click();
  await phone.page.locator("#xh-index-status").getByText(/已清空/).waitFor();
  assert.equal(accounts.other.automatic, false);
  assert.equal(accounts.other.docs.size, 0);
  assert.equal(docs.size, before, "clearing a different account must leave the first account intact");
  await phone.login("guest", [course]);
  await phone.change([course, added]);
  assert.equal(await phone.page.evaluate(() => window.XiaoHeRetrieval.isEnabled()), false);
  assert.deepEqual(errors, []);
  await Promise.all([desktop.ctx.close(), phone.ctx.close()]);
  console.log("Automatic cloud indexing, cross-device reuse, incremental updates, removal, pause and account isolation passed.");
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try { await check(browser); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
