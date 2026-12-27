// Optional Chrome integration. Set PDFJS_TEST_DIR to a local copy of
// pdfjs-dist@4.10.38/build for a fully offline run.
const { chromium } = require("playwright");
const path = require("node:path");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const origin = "https://viewer.test";
const paper = "https://exam.test/tasks.pdf";

async function run(browser) {
  const writer = await browser.newPage();
  await writer.setContent("<style>p{break-before:page}</style><p>7. Arrival city ____</p>" +
    "<p>Our flight will land in Inverness in the evening.</p><p>Answer key 7 Inverness</p>");
  const pdf = await writer.pdf();
  await writer.close();
  for (const width of [360, 1040]) {
    let attempts = 0;
    const context = await browser.newContext({ viewport: { width, height: 790 }, isMobile: width < 500 });
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.href === origin + "/") return route.fulfill({ contentType: "text/html",
        body: '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
          '<link rel="stylesheet" href="/css/style.css"><link rel="stylesheet" href="/css/ielts-viewer.css">' +
          '<script src="/js/ielts-viewer.js"></script><main style="max-width:650px;margin:0 auto"></main>' });
      if (url.origin === origin) return route.fulfill({ path: path.join(root, url.pathname.slice(1)) });
      if (url.href === paper && ++attempts === 1) return route.abort("connectionclosed");
      if (url.href === paper) return route.fulfill({ contentType: "application/pdf", body: pdf,
        headers: { "access-control-allow-origin": "*" } });
      if (url.origin === "https://cdn.jsdelivr.net" && url.pathname.endsWith(".mjs")) {
        if (!process.env.PDFJS_TEST_DIR) return route.continue();
        return route.fulfill({ contentType: "text/javascript", headers: { "access-control-allow-origin": "*" },
          path: path.join(process.env.PDFJS_TEST_DIR, path.basename(url.pathname)) });
      }
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin);
    await page.evaluate(pdf => {
      window.session = window.IELTSViewer.open(document.querySelector("main"),
        { pdf, page: 1, endPage: 1, answerPage: 3, skill: "listening", questions: [{ number: 7 }] });
    }, paper);
    const canvas = page.locator("canvas");
    await canvas.waitFor();
    assert.equal(attempts, 2, "a dropped connection should retry the official PDF");
    const original = (await canvas.boundingBox()).width;
    assert.ok(original > 280 && original < width);
    const next = page.getByRole("button", { name: "下一页" });
    assert.equal(await next.isDisabled(), true);
    assert.equal(await page.evaluate(() => session.excerpt(7, "Inverness")), "");
    await page.getByRole("button", { name: "放大" }).click();
    await page.waitForFunction(before => document.querySelector("canvas").clientWidth > before + 20, original);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.evaluate(() => session.review());
    await canvas.waitFor();
    assert.equal(await page.locator(".iv-field").inputValue(), "3");
    await page.getByRole("button", { name: "上一页" }).click();
    await canvas.waitFor();
    assert.equal(await page.locator(".iv-field").inputValue(), "2");
    const quote = await page.evaluate(() => session.excerpt("7", ["Inverness"]));
    assert.match(quote, /Arrival city/);
    assert.match(quote, /land in Inverness/);
    assert.doesNotMatch(quote, /Answer key/);
    assert.equal(await page.evaluate(() => session.excerpt("8", "Inverness")), "");
    await page.evaluate(async url => {
      session.destroy();
      const data = await (await fetch(url)).blob();
      window.localPDF = URL.createObjectURL(data);
      window.session = IELTSViewer.open(document.querySelector("main"), { pdf: localPDF });
    }, paper);
    await canvas.waitFor();
    assert.equal(await next.isEnabled(), true);
    await page.evaluate(() => {
      session.destroy();
      URL.revokeObjectURL(localPDF);
      window.session = IELTSViewer.open(document.querySelector("main"), { pdf: "https://exam.test/unavailable.pdf", page: 4 });
    });
    const link = page.locator(".iv-original");
    await link.waitFor();
    assert.equal(await link.getAttribute("href"), "https://exam.test/unavailable.pdf#page=4");
    assert.equal(await link.getAttribute("target"), "_blank");
    await page.evaluate(() => session.destroy());
    assert.equal(await page.locator("main *").count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  }
}
async function test() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try { await run(browser); } finally { await browser.close(); }
}
test().then(() => console.log("IELTS desktop and phone PDF controls, isolation, excerpts and fallback passed."))
  .catch(error => { console.error(error); process.exitCode = 1; });
