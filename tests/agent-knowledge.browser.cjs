// Exercise the whole page without a learner account, a real course or a paid provider.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const site = "https://knowledge.test";
const headers = { "Access-Control-Allow-Origin": "*" };
const query = "航班延误";
const sentence = "The flight was delayed.";
function vector(text) {
  const row = Array(1024).fill(0);
  row[text === sentence || text === query ? 1 : text === "baking a cake" ? 2 : 3] = 1;
  return row;
}

async function check(browser, mobile) {
  const ctx = await browser.newContext({ isMobile: mobile, hasTouch: mobile,
    viewport: mobile ? { width: 360, height: 812 } : { width: 1300, height: 890 } });
  const errors = [], batches = [], chat = [];
  await ctx.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === site) return route.fulfill({ path: path.join(root, url.pathname.slice(1) || "index.html") });
    if (url.pathname === "/health") return route.fulfill({ headers, json: { configured: true, ok: true } });
    if (url.pathname === "/api/embeddings") {
      const { texts } = route.request().postDataJSON();
      batches.push(texts);
      return route.fulfill({ headers, json: { data: texts.map(vector), model: "@cf/baai/bge-m3" } });
    }
    if (url.pathname === "/api/chat/stream") {
      chat.push(route.request().postDataJSON());
      return route.fulfill({ headers, body: JSON.stringify({ type: "done", provider: "fixture", reply: "测试回复", toolCalls: [] }) + "\n",
        contentType: "application/x-ndjson" });
    }
    return route.abort();
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(6000);
  page.on("pageerror", error => errors.push(error.message));
  const fixture = async () => page.evaluate(sentence => {
    window.ENGLISH_LESSONS = [
      { id: "trip", number: 1, title: "Travel", sentences: [{ english: sentence }] },
      { id: "food", number: 2, title: "Food", words: [{ english: "baking a cake" }] }
    ];
    window.LessonEditor = undefined;
    window.LessonImporter = undefined;
    window.CoursePrivacy = undefined;
  }, sentence);
  await page.goto(site + "/#ielts");
  await fixture();
  const knowledge = page.locator(".ielts-header [data-xh-knowledge]");
  const info = page.locator("#xh-index-status");
  await knowledge.click();
  assert.match(await page.locator("#xh-summary").innerText(), /关键词检索.*2 课/);
  assert.equal(await page.locator('#xh-where option[value="cloud"]').isDisabled(), true);
  assert.equal(batches.length, 0);
  await page.locator("#xh-build").click();
  await page.waitForFunction(() => !document.querySelector("#xh-build").disabled);
  assert.match(await info.innerText(), /本机已收录.*已完成/);
  assert.ok(batches.flat().includes(sentence));
  await page.reload();
  await fixture();
  batches.length = 0;
  await knowledge.click();
  await page.locator("#xh-find").fill(query);
  await page.locator("#xh-find").press("Enter");
  await page.locator("#xh-matches article").first().waitFor();
  assert.match(await page.locator("#xh-matches").innerText(), /The flight was delayed/);
  assert.doesNotMatch(await page.locator("#xh-matches").innerText(), /baking/);
  assert.deepEqual(batches.flat(), [query], "reload must reuse stored vectors");
  const checkWidth = async () => assert.ok(await page.locator("dialog[open]").evaluate(node =>
    node.clientWidth >= node.scrollWidth - 1 && node.getBoundingClientRect().right <= innerWidth));
  await checkWidth();
  if (process.env.XH_PREVIEW) await page.screenshot({ path: path.join(process.env.XH_PREVIEW, "index-" + mobile + ".png") });
  await page.locator("#xh-close").click();
  const checks = await page.evaluate(async query => {
    const search = window.XiaoHeRetrieval;
    const found = await search.search(query);
    const denied = await search.prepare("不要查雅思知识库，解释语法", []);
    const direct = await search.references("雅思听力 l01 要注意什么");
    const team = window.XiaoHeTeam.plan("协作学习：讲解雅思听力错题", window.XiaoHeTools);
    const session = window.XiaoHeKnowledge.open();
    const stored = await session.known([query], {});
    window.ENGLISH_LESSONS = [];
    return { ids: found.map(hit => hit.id), denied: denied.context.ieltsKnowledge, direct, calls: team.calls,
      deleted: (await search.search(query)).length, savedQuery: stored.size };
  }, query);
  assert.deepEqual(checks.ids, ["trip"]);
  assert.equal(checks.savedQuery, 0);
  assert.equal(checks.deleted, 0);
  assert.equal(checks.denied, undefined);
  assert.ok(checks.direct[0].source.includes("听力"));
  assert.deepEqual(checks.calls, []);
  await page.locator(".ielts-header [data-ielts-browser]").click();
  await checkWidth();
  await page.locator("#xh-browser-submit").click();
  await page.locator("#xh-browser-result").getByText(/登录/).waitFor();
  await page.locator("#xh-browser-close").click();
  await knowledge.click();
  page.once("dialog", d => d.accept());
  await page.locator("#xh-erase").click();
  await info.getByText(/已清空/).waitFor();
  assert.equal(await page.evaluate(() => window.XiaoHeKnowledge.mode()), "");
  await page.locator("#xh-close").click();
  await page.goto(site + "/#home");
  await page.evaluate(() => {
    window.AccountWorkspace = { currentOwner: () => "test-user" };
    window.CloudAuth = {
      getState: () => ({ signedIn: true, userId: "test-user" }),
      postBrowserTask: async (owner, body) => Response.json({ action: body.action, provider: "playwright",
        source: window.IELTSPracticeSets[0].source, title: "IELTS", text: "external-document", links: [] })
    };
    window.dispatchEvent(new Event("hexin:auth-changed"));
  });
  await page.locator("#agent-launcher").click();
  const ask = async text => {
    await page.locator("#agent-input").fill(text);
    await page.locator("#agent-send").click();
  };
  await ask("官网查询：雅思听力");
  await page.locator("#agent-messages").getByText(/external-document/).waitFor();
  assert.equal(chat.length, 0);
  await ask("雅思听力 l01 有什么题型？");
  await page.locator("#agent-messages").getByText(/测试回复/).waitFor();
  assert.ok(chat[0].context.ieltsKnowledge?.[0]?.source.includes("听力"));
  await page.locator(".xh-citations summary").click();
  assert.match(await page.locator(".xh-citations").innerText(), /听力/);
  assert.doesNotMatch(JSON.stringify(chat), /external-document/);
  await fixture();
  await page.evaluate(() => {
    const stored = new Map();
    window.vectorChecks = { matched: false, raw: false };
    window.CloudAuth = { ...window.CloudAuth, vectorBackend: () => "cloudflare",
      vectorRpc: async (name, args) => {
        if (JSON.stringify(args).includes("flight")) window.vectorChecks.raw = true;
        if (name.endsWith("_known")) return { data: { epoch: 0, hashes: args.p_hashes.filter(k => stored.has(k)) } };
        if (name.endsWith("_upsert")) {
          for (const entry of args.p_items) stored.set(entry.doc_hash, entry.embedding);
          return { data: args.p_items.length };
        }
        if (name.endsWith("_match")) {
          window.vectorChecks.matched = true;
          return { data: args.p_hashes.map(doc_hash => ({ doc_hash, score: stored.get(doc_hash)[1] })) };
        }
        throw new Error("unexpected request");
      }
    };
  });
  await page.locator(".agent-quick-actions [data-xh-knowledge]").click();
  await page.locator("#xh-where").selectOption("cloud");
  assert.equal(await page.locator("#xh-cloud-info").isVisible(), true);
  await page.locator("#xh-build").click();
  await info.getByText(/Cloudflare 私有库已收录/).waitFor();
  batches.length = 0;
  await page.evaluate(() => window.XiaoHeRetrieval.reset());
  await page.locator("#xh-find").fill(query);
  await page.locator("#xh-find").press("Enter");
  await page.locator("#xh-matches").getByText(sentence).waitFor();
  assert.deepEqual(batches.flat(), [query]);
  assert.deepEqual(await page.evaluate(() => window.vectorChecks), { raw: false, matched: true });
  await page.evaluate(() => {
    window.AccountWorkspace = { currentOwner: () => "other-user" };
    window.dispatchEvent(new Event("hexin:auth-changed"));
  });
  await page.locator("#xh-knowledge").waitFor({ state: "detached" });
  assert.deepEqual(await page.evaluate(() => [window.XiaoHeKnowledge.mode(), window.XiaoHeRetrieval.isEnabled()]), ["", false]);
  assert.deepEqual(errors, []);
  await ctx.close();
  console.log("Knowledge index, reload, search, source visibility, assistant, history and erase passed", mobile ? "mobile" : "desktop");
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try { await check(browser, true); await check(browser, false); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
