// Requires Playwright and Chrome. Isolated IndexedDB, no login or public uploads.
const { chromium } = require("playwright");
const path = require("node:path");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const pdf = { name: "Test 2024.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") };
const mp3 = { name: "Listening.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("ID3-test") };

async function run(browser, mobile) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 340, height: 640 } : { width: 1160, height: 830 },
    isMobile: mobile, hasTouch: mobile, serviceWorkers: "block"
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await context.route("**/*", route => route.fulfill({
    contentType: "text/html",
    body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">'
  }));
  await page.goto("https://ielts.test/");
  for (const name of ["style", "ielts-import"]) await page.addStyleTag({ path: path.join(root, "css", name + ".css") });
  await page.addScriptTag({ path: path.join(root, "js/ielts-practice-store.js") });
  await page.evaluate(() => {
    window.user = "guest";
    window.AccountWorkspace = { currentOwner: () => window.user };
    window.CloudAuth = { getState: () => ({ signedIn: window.user !== "guest", userId: window.user }) };
    window.store = window.IELTSPracticeStore;
  });
  const open = () => page.evaluate(() => { window.result = window.store.openImport(); });
  const switchOwner = name => page.evaluate(value => {
    window.user = value;
    window.dispatchEvent(new CustomEvent("hexin:auth-changed"));
  }, name);
  const get = name => page.locator('[name="' + name + '"]');
  const submit = () => page.locator('.ielts-import button[type="submit"]').click();
  const alert = page.locator('.ielts-import [role="alert"]');
  const result = () => page.evaluate(() => window.result);
  await open();
  await switchOwner("alice");
  assert.equal(await result(), null);
  await open();
  assert(await page.locator(".ielts-import").evaluate(d => d.scrollWidth === d.clientWidth));
  await get("pdf").setInputFiles(pdf);
  assert.equal(await get("year").inputValue(), "2024");
  assert.equal(await get("title").inputValue(), "Test 2024");
  await get("audio").setInputFiles(mp3);
  await get("answers").fill("1 A\n1 X");
  await submit();
  assert.match(await alert.innerText(), /重复/);
  await get("answers").fill("1 A\n2-3 B,C");
  await get("pdf").setInputFiles({ ...pdf, buffer: Buffer.from("not a PDF") });
  await submit();
  // File signature checks await Blob.text(). The previous error can still
  // be in the hidden alert immediately after clicking submit.
  await alert.filter({ hasText: "PDF" }).waitFor({ state: "visible" });
  assert.match(await alert.innerText(), /PDF/);
  await get("pdf").setInputFiles(pdf);
  await submit();
  const paper = await result();
  assert.match(paper.id, /^local-/);
  assert.equal(paper.questions.length, 3);
  assert.deepEqual(await page.evaluate(() => window.store.list()), [paper]);
  const media = await page.evaluate(async id => {
    const { pdf, audio } = await window.store.files(id);
    return [pdf.type, pdf.size, audio.type, audio.size];
  }, paper.id);
  assert.deepEqual(media, ["application/pdf", pdf.buffer.length, "audio/mpeg", mp3.buffer.length]);
  await switchOwner("bob");
  assert.deepEqual(await page.evaluate(() => window.store.list()), []);
  await assert.rejects(page.evaluate(id => window.store.files(id), paper.id), /找不到/);
  await page.evaluate(id => window.store.remove(id), paper.id);
  await open();
  await get("skill").selectOption("reading");
  assert(!await get("audio").isVisible());
  await get("pdf").setInputFiles(pdf);
  await get("answers").fill("11 TRUE");
  await submit();
  const reading = await result();
  assert.equal(reading.skill, "reading");
  assert.equal(await page.evaluate(async id => (await window.store.files(id)).audio, reading.id), undefined);
  await switchOwner("alice");
  assert.deepEqual(await page.evaluate(() => window.store.list()), [paper]);
  await page.evaluate(id => window.store.remove(id), paper.id);
  assert.deepEqual(await page.evaluate(() => window.store.list()), []);
  await assert.rejects(page.evaluate(id => window.store.files(id), paper.id), /找不到/);
  await switchOwner("bob");
  assert.deepEqual(await page.evaluate(() => window.store.list()), [reading]);
  await context.close();
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await run(browser, false);
    await run(browser, true);
    console.log("IELTS local import and account isolation passed on desktop and mobile.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
