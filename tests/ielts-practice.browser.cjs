// Chrome + Playwright integration using the actual app, public IELTS papers and a mock tutor.
// Optional offline resources: PDFJS_TEST_DIR (pdfjs-dist build), IELTS_TEST_CACHE
// (first 12 SHA-256 hex chars of each URL + .pdf/.mp3). No learner data leaves this test.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..");
const site = "https://practice.test";
const cors = { "access-control-allow-origin": "*" };
const reply = "注意定位这道题要求的信息。";

async function exercise(browser, mobile) {
  const viewport = mobile ? { width: 375, height: 812 } : { width: 1320, height: 900 };
  const context = await browser.newContext({
    viewport, isMobile: mobile, hasTouch: mobile, locale: "zh-CN", serviceWorkers: "block"
  });
  const errors = [];
  const messages = [];
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => errors.push(error.message));
  const snap = async name => {
    if (process.env.IELTS_TEST_SCREENSHOTS) await page.screenshot({
      path: path.join(process.env.IELTS_TEST_SCREENSHOTS, "practice-" + viewport.width + "-" + name + ".png")
    });
  };

  await context.route("**/*", async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname === "/api/chat/stream") {
      if (req.method() === "OPTIONS") return route.fulfill({ headers: {
        ...cors, "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type"
      } });
      messages.push(req.postDataJSON());
      return route.fulfill({ contentType: "application/x-ndjson", headers: cors,
        body: JSON.stringify({ type: "delta", text: reply }) + "\n" +
          JSON.stringify({ type: "done", reply }) + "\n" });
    }
    if (url.origin === site) {
      const file = path.resolve(root, url.pathname === "/" ? "index.html" : decodeURI(url.pathname.slice(1)));
      if (file.startsWith(root + path.sep) && fs.existsSync(file)) return route.fulfill({ path: file });
    }
    if (url.origin === "https://cdn.jsdelivr.net" && url.pathname.startsWith("/npm/pdfjs-dist@")) {
      if (!process.env.PDFJS_TEST_DIR) return route.continue();
      const file = path.join(process.env.PDFJS_TEST_DIR, path.basename(url.pathname));
      if (fs.existsSync(file)) return route.fulfill({ contentType: "text/javascript", headers: cors, path: file });
    }
    if (["assets.ctfassets.net", "downloads.ctfassets.net", "ielts.org"].includes(url.hostname) &&
        /\.(pdf|mp3)$/i.test(url.pathname)) {
      if (!process.env.IELTS_TEST_CACHE) return route.continue();
      const name = createHash("sha256").update(url.href).digest("hex").slice(0, 12) + path.extname(url.pathname);
      return route.fulfill({ headers: cors, path: path.join(process.env.IELTS_TEST_CACHE, name) });
    }
    return route.abort();
  });

  const start = page.locator("#ielts-list .ielts-card").filter({ hasText: "国际搬家询价" });
  const byName = (area, name) => area.getByRole("button", { name, exact: true });
  const session = page.locator("#ielts-session");
  const fields = session.locator(".ielts-field input");
  const wrong = page.locator('#ielts-tabs [data-category="wrong"]');
  const submit = () => byName(session, "交卷并核对答案").click();
  const checkFit = async () => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "page overflow");
  };
  const tab = key => page.locator('#ielts-tabs [data-category="' + key + '"]').click();
  try {
    await page.goto(site + "/#ielts");
    await start.waitFor();
    assert.equal(await page.locator("#ielts-list .ielts-card").count(), 9);
    await checkFit();
    await snap("library");
    await byName(start, "开始练习").click();
    await session.locator("canvas").waitFor();
    assert.equal(await byName(session, "下一页").isDisabled(), true, "must hide transcript and key");
    await page.waitForFunction(() => document.querySelector("#ielts-session audio")?.duration > 1);
    const audio = session.locator("audio");
    await session.getByLabel("播放速度").selectOption("1.25");
    assert.equal(await audio.evaluate(a => a.playbackRate), 1.25);
    await audio.evaluate(a => a.play());
    await page.waitForFunction(() => document.querySelector("#ielts-session audio")?.currentTime > 0);
    await audio.evaluate(a => a.pause());
    assert.equal(await fields.count(), 8);
    await checkFit();
    await snap("paper");
    const gold = await page.evaluate(() => window.IELTSPracticeSets.find(s => s.id === "l01")
      .questions.map(q => q.answers[0]));
    const entries = [...gold];
    entries[0] = "wrong-first-only";
    entries[1] = "do-not-send-this-second-attempt";
    [entries[5], entries[6]] = [entries[6], entries[5]]; // either order
    for (let i = 0; i < entries.length; i++) await fields.nth(i).fill(entries[i]);
    await submit();
    assert.match(await session.locator(".ielts-score").innerText(), /6 \/ 8[\s\S]*75%/);
    assert.equal(await session.locator(".is-wrong").count(), 2);
    assert.equal(await session.locator(".is-right").count(), 6);
    await checkFit();
    await snap("result");

    const row = session.locator(".ielts-row").first();
    await byName(row, "小何讲解").click();
    const send = byName(row, "发送给小何");
    await page.waitForFunction(() => document.querySelector(".ielts-tutor button")?.disabled === false);
    assert.equal(messages.length, 0, "opening a question must not upload it");
    const excerpt = await row.getByLabel("本题材料").inputValue();
    assert.match(excerpt, /Jacob|Mkere/i);
    assert.ok(!excerpt.includes(entries[1]));
    await row.getByLabel("本题材料").fill("check-this-single-excerpt");
    await send.click();
    await row.getByText(reply, { exact: true }).waitFor();
    assert.equal(messages.length, 1);
    const payload = messages[0];
    assert.equal(payload.teamRole, "teacher");
    assert.equal(payload.finalOnly, true);
    assert.deepEqual(payload.history, []);
    assert.deepEqual(payload.trace, []);
    assert.equal(payload.image, null);
    assert.match(payload.message, /第 1 题/);
    assert.ok(payload.message.includes(gold[0]) && payload.message.includes(entries[0]));
    assert.match(payload.message, /check-this-single-excerpt/);
    assert.doesNotMatch(JSON.stringify(payload), /do-not-send-this-second-attempt|https:|base64|第 2 题/);
    await snap("explanation");

    const notes = page.locator(".ielts-note-dialog");
    await byName(session, "收录到小何知识库").click();
    await notes.getByText("确认收录").waitFor();
    await notes.locator("input").first().waitFor();
    assert.equal(await page.evaluate(() => IELTSKnowledge.has("l01")), false);
    assert.equal(await notes.locator("input").count(), 8);
    assert.doesNotMatch(await notes.innerText(), /Mkere|Westall|W-E-S-T-A-L-L|do-not-send-this-second-attempt|wrong-first-only/i);
    assert.match(await notes.innerText(), /注意定位这道题要求的信息/);
    await checkFit();
    await snap("knowledge");
    await byName(notes, "取消").click();
    assert.equal(await page.evaluate(() => IELTSKnowledge.has("l01")), false);
    await byName(session, "收录到小何知识库").click();
    for (let i = 1; i < 8; i++) await notes.locator("input").nth(i).uncheck();
    await byName(notes, "确认收录").click();
    await session.getByText("已收录 1 道题的片段。").waitFor();
    assert.equal(await page.evaluate(() => IELTSKnowledge.has("l01")), true);
    assert.equal(messages.length, 1, "saving study notes should make no extra tutor calls");

    await page.reload();
    await start.waitFor();
    assert.match(await start.innerText(), /6 \/ 8/);
    assert.match(await wrong.innerText(), /2/);
    await byName(start, "上次答卷").click();
    assert.match(await session.locator(".ielts-score").innerText(), /6 \/ 8/);
    assert.ok((await session.innerText()).includes(entries[1]));
    const saved = await page.evaluate(() => IELTSKnowledge.documents().filter(d => d.setId === "l01" && d.source.includes("第")));
    assert.ok(saved.length >= 2 && saved.every(d => d.source.includes("第 1 题") && d.wrong));
    assert.ok(saved.some(d => d.text.includes(reply)));
    await byName(session, "返回题库").click();
    await tab("wrong");
    await byName(start, "重练错题").waitFor();
    assert.equal(await page.locator("#ielts-list .ielts-card").count(), 1);
    await snap("wrong");
    await byName(start, "重练错题").click();
    await fields.first().waitFor();
    assert.equal(await page.evaluate(() => IELTSKnowledge.documents().some(d => d.text.includes("注意定位这道题要求的信息"))), false);
    assert.deepEqual(await fields.evaluateAll(nodes => nodes.map(n => n.dataset.number)), ["1", "2"]);
    await fields.first().fill(gold[0].toLowerCase());
    await fields.last().fill(gold[1]);
    await submit();
    assert.match(await session.locator(".ielts-score").innerText(), /2 \/ 2[\s\S]*100%/);
    assert.equal(await page.evaluate(() => IELTSKnowledge.documents().some(d => d.wrong)), false);
    page.once("dialog", dialog => dialog.accept());
    await byName(session, "移除本组资料").click();
    assert.equal(await page.evaluate(() => IELTSKnowledge.has("l01")), false);
    await byName(session, "返回题库").click();
    await page.locator("#ielts-list .ielts-empty").waitFor();
    assert.match(await wrong.innerText(), /0/);
    await page.reload();
    await start.waitFor();
    assert.match(await start.innerText(), /上次重练[\s\S]*2 \/ 2/);
    assert.match(await wrong.innerText(), /0/);

    await tab("reading");
    const reading = page.locator(".ielts-card").filter({ hasText: "十六世纪伦敦" });
    await byName(reading, "开始练习").click();
    await session.locator("canvas").waitFor();
    assert.equal(await session.locator(".iv-count").innerText(), "/ 3");
    await byName(session, "下一页").click();
    await session.locator("canvas").waitFor();
    assert.equal(await session.locator(".iv-field").inputValue(), "2");
    await checkFit();
    await snap("reading");
    const readerAnswers = await page.evaluate(() =>
      window.IELTSPracticeSets.find(s => s.id === "a15").questions.map(q => q.answers[0]));
    for (let i = 0; i < readerAnswers.length; i++) await fields.nth(i).fill(readerAnswers[i]);
    await submit();
    assert.match(await session.locator(".ielts-score").innerText(), /3 \/ 3[\s\S]*100%/);
    await byName(session, "返回题库").click();
    await tab("writing");
    await byName(page.locator(".ielts-card").filter({ hasText: "英国继续教育" }), "开始练习").click();
    await session.locator("canvas").waitFor();
    await session.locator("textarea").fill("Simple draft for review.");
    await byName(session, "对照范例自评").click();
    assert.equal(await session.locator(".ielts-score").count(), 0);
    assert.match(await session.locator(".ielts-essay").innerText(), /Simple draft/);
    assert.ok(await session.getByText("查看参考材料").isVisible());
    assert.equal(messages.length, 1, "no essay should be sent automatically");
    await checkFit();
    await snap("writing");
    assert.deepEqual(errors, []);
  } catch (error) {
    await snap("failure");
    console.error({ viewport, errors });
    throw error;
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await exercise(browser, false);
    await exercise(browser, true);
    console.log("IELTS phone and desktop playback, PDF bounds, grading, retries, persistence and tutor isolation passed.");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
