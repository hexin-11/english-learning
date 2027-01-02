// Run with Chrome and Playwright. All requests are answered locally.
const { chromium } = require("playwright-core");
const path = require("node:path");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const origin = "https://negotiation.test";
const sample = "协作学习：讲解一般过去时，再出两道填空题，不要答案。";
const quiz = "1. I ___ (run) yesterday.\n2. He ___ (walk) last night.";
const explanation = "一般过去时用动词的过去式，表示过去的动作。";

async function check(browser, mobile) {
  const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
    isMobile: mobile, hasTouch: mobile });
  const responses = mobile ? ["BID teacher teacher 64 检查时态", "BID reviewer practice 93 先出题",
    "DELEGATE practice 检查题量", quiz, explanation, "OK"] :
    ["BID teacher teacher 90 讲解", "BID practice practice 67 填空", explanation, quiz, "OK"];
  const calls = [];
  await context.route("**/*", route => {
    const target = new URL(route.request().url());
    if (target.origin === origin) return route.fulfill({ path: path.join(root, target.pathname.slice(1) || "index.html") });
    if (target.pathname === "/health") return route.fulfill({ json: { ok: true, configured: true }, headers: { "Access-Control-Allow-Origin": "*" } });
    if (target.pathname === "/api/chat/stream") {
      const req = route.request().postDataJSON();
      calls.push(req);
      return route.fulfill({ body: JSON.stringify({ type: "delta", text: "DRAFT_SHOULD_STAY_PRIVATE" }) + "\n" +
        JSON.stringify({ type: "done", provider: "fixture", reply: responses.shift(), toolCalls: [] }) + "\n",
        contentType: "application/x-ndjson", headers: { "Access-Control-Allow-Origin": "*" } });
    }
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5500);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(origin);
  await page.locator("#agent-launcher").click();
  await page.locator("#agent-input").fill(sample);
  await page.locator("#agent-send").click();
  const activity = page.locator(".agent-team-activity");
  try { await activity.waitFor(); }
  catch (e) { console.log(calls.map(call => call.teamRole), errors, await page.locator("#agent-messages").innerText()); throw e; }
  assert.equal(responses.length, 0);
  assert.equal(calls.every(call => call.finalOnly && !call.trace.length), true);
  assert.deepEqual(calls.slice(2).map(call => call.teamRole), mobile ?
    ["reviewer", "practice", "teacher", "reviewer"] : ["teacher", "practice", "reviewer"]);
  await activity.locator("summary").click();
  assert.equal(await activity.locator("li").count(), calls.length);
  assert.match(await activity.innerText(), /已复核/);
  if (mobile) assert.match(await activity.innerText(), /转交/);
  assert.doesNotMatch(await activity.innerText(), /检查题量|BID|TAKE/);
  const reply = await page.locator(".agent-message-assistant p").last().innerText();
  assert.match(reply, /一般过去时/);
  assert.doesNotMatch(reply, /BID|DELEGATE|TAKE/);
  if (process.env.TEAM_PREVIEW) await page.locator("#agent-panel").screenshot({
    path: path.join(process.env.TEAM_PREVIEW, "team-" + (mobile ? "mobile" : "desktop") + ".png") });
  await page.reload();
  assert.equal(await activity.locator("li").count(), calls.length);
  // Observe even transient drafts. Checking only the final DOM misses a
  // leak if the next response immediately replaces the streamed message.
  await page.evaluate(() => {
    window.streamedDraft = false;
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.textContent.includes("DRAFT_SHOULD_STAY_PRIVATE")) window.streamedDraft = true;
      }
    }).observe(document.querySelector("#agent-messages"), { childList: true, subtree: true });
  });
  const corrected = "主谓一致要求主语和谓语的数一致。She runs home.";
  responses.push("好的。", "REPLY: " + corrected);
  if (!(await page.locator("#agent-input").isVisible())) await page.locator("#agent-launcher").click();
  await page.locator("#agent-input").fill("请解释主谓一致并举例。");
  await page.locator("#agent-send").click();
  await page.locator(".agent-message-assistant p").filter({ hasText: corrected }).waitFor();
  assert.deepEqual(calls.slice(-2).map(c => c.teamRole), [undefined, "reviewer"]);
  assert.equal(calls.at(-1).finalOnly, true);
  assert.deepEqual(calls.at(-1).trace, []);
  assert.equal(await page.evaluate(() => window.streamedDraft), false);
  const audit = page.locator(".agent-message-assistant .agent-audit").last();
  assert.match(await audit.textContent(), /本次请求 2 次.*复核请求 1 次/);
  assert.deepEqual(errors, []);
  await context.close();
  console.log("Negotiation, saved activity, private drafts and review counts verified on " + (mobile ? "mobile" : "desktop"));
}
(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try { await check(browser, false); await check(browser, true); }
  finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
