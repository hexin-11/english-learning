// Optional UI regression test. Run with Playwright and Chrome installed.
const { chromium } = require("playwright");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const url = "https://voice.test/";

async function run(browser, mobile) {
  const tag = mobile ? "mobile" : "desktop";
  const context = await browser.newContext({
    viewport: mobile ? { width: 375, height: 760 } : { width: 1320, height: 910 },
    isMobile: mobile, hasTouch: mobile, serviceWorkers: "block"
  });
  // No server, microphone, account or external model downloads.
  await context.route("**/*", route => {
    const target = new URL(route.request().url());
    if (target.origin !== new URL(url).origin) return route.abort();
    if (target.pathname === "/seed") return route.fulfill({ contentType: "text/html", body: "<!doctype html>" });
    const file = target.pathname.slice(1) || "index.html";
    return route.fulfill({ path: path.join(root, file) });
  });
  await context.addInitScript(() => {
    window.__micAccess = 0;
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => {
      window.__micAccess++;
      throw new Error("unexpected microphone request");
    };
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(4500);
  const get = id => page.locator("#" + id);
  const trigger = get("voice-picker-trigger"), list = get("voice-picker-list"), editor = get("voice-inline-name");
  const selected = get("voice-select");
  const row = id => list.locator('[data-voice-id="' + id + '"]');
  const click = async locator => mobile ? locator.tap() : locator.click();
  const double = async locator => {
    if (!mobile) return locator.dblclick({ delay:50 });
    const box = await locator.boundingBox();
    assert.ok(box);
    const x = box.x + box.width/2, y = box.y + box.height/2;
    await page.touchscreen.tap(x, y);
    await page.waitForTimeout(85);
    await page.touchscreen.tap(x, y);
  };
  const longPress = async locator => {
    const box = await locator.boundingBox();
    assert.ok(box);
    const devtools = await context.newCDPSession(page);
    try {
      await devtools.send("Input.dispatchTouchEvent", { type:"touchStart", touchPoints:[{ x:box.x + box.width/2, y:box.y + box.height/2 }] });
      await page.waitForTimeout(725);
      await devtools.send("Input.dispatchTouchEvent", { type:"touchEnd", touchPoints:[] });
    } finally { await devtools.detach(); }
  };
  const open = async () => {
    if (!await list.isVisible()) await click(trigger);
    await list.waitFor({state:"visible"});
  };
  const dismiss = async () => {
    if (await list.isVisible()) await click(get("speech-status"));
    await list.waitFor({state:"hidden"});
  };
  const checkEditor = async name => {
    await editor.waitFor({ state:"visible" });
    assert.equal(await editor.inputValue(), name);
    assert.equal(await editor.evaluate(el => document.activeElement === el), true);
    assert.equal(await get("custom-voice-dialog").isVisible(), false);
  };
  const verify = async (one, two, active = "custom:one") => {
    await page.waitForFunction(({ name, active }) => document.querySelector("#voice-select").value === active &&
      document.getElementById("voice-current-name").textContent === name, {name:active === "custom:one" ? one : two, active});
    const result = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open("hexin-custom-voices", 1);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const all = await new Promise((resolve, reject) => {
        const req = db.transaction("voices").objectStore("voices").getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return { rows:all.map(v => [v.id, v.name, v.owner, v.reference.samples[0], v.createdAt]),
        active:localStorage.getItem("hexin-custom-voice-selection:guest"), mic:window.__micAccess };
    });
    assert.deepEqual(result, { rows:[["custom:one",one,"guest",0.25,1],["custom:two",two,"guest",0.5,2]], active, mic:0 });
    assert.equal(await selected.inputValue(),active);
  };
  try {
    await page.goto(url+"seed");
    await page.evaluate(async () => {
      localStorage.setItem("hexin-active-workspace:v1", "guest");
      localStorage.setItem("hexin-custom-voice-selection:guest", "custom:one");
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open("hexin-custom-voices", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("voices",{ keyPath:"id" }).createIndex("owner","owner");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction("voices", "readwrite");
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        ["one", "two"].forEach((name,i) => tx.objectStore("voices").put({ id:"custom:"+name, owner:"guest", name:"我的录音 "+(i+1),
          createdAt:i+1, reference:{ sampleRate:24000, samples:Float32Array.of((i+1)*0.25,0) } }));
      });
      db.close();
    });
    await page.goto(url,{waitUntil:"domcontentloaded"});
    await trigger.waitFor();
    assert.equal(await get("rename-custom-voice").count(),0);
    await verify("我的录音 1","我的录音 2");
    await open();
    await double(row("custom:two"));
    await checkEditor("我的录音 2");
    assert.equal(await list.locator("#voice-inline-name").count(),1);
    await editor.fill("周末英语");
    await editor.press("Enter");
    await editor.waitFor({state:"hidden"});
    await verify("我的录音 1","周末英语");
    console.log(tag, "row double-click saves without switching selection");
    await open();
    await double(row("custom:two"));
    await checkEditor("周末英语");
    await editor.fill("周末英文");
    await click(get("speech-status"));
    await editor.waitFor({state:"hidden"});
    await verify("我的录音 1", "周末英文");
    assert.equal(await list.isVisible(), false);
    await open();
    await double(row("custom:two"));
    await editor.fill("周末英语");
    await editor.press("Enter");
    await editor.waitFor({state:"hidden"});
    await verify("我的录音 1","周末英语");
    await open();
    await double(row("custom:one"));
    await checkEditor("我的录音 1");
    await editor.fill("不应保存");
    await editor.press("Escape");
    await editor.waitFor({state:"hidden"});
    await verify("我的录音 1","周末英语");
    await dismiss();
    await double(trigger);
    await checkEditor("我的录音 1");
    await editor.fill("周末英语");
    await editor.press("Enter");
    await page.waitForFunction(()=>document.querySelector("#voice-inline-name")?.getAttribute("aria-invalid")==="true");
    await editor.fill("晨读");
    await click(get("speech-status"));
    await editor.waitFor({state:"hidden"});
    await verify("晨读","周末英语");
    console.log(tag, "escape, trigger edit, duplicate prevention and blur-save passed");
    await open();
    await click(row("custom:two"));
    await list.waitFor({state:"hidden"});
    await verify("晨读","周末英语","custom:two");
    await page.reload({waitUntil:"domcontentloaded"});
    await verify("晨读","周末英语","custom:two");
    await open();
    assert.equal(await row("custom:one").innerText(),"晨读");
    assert.equal(await row("custom:two").innerText(),"周末英语");
    if (mobile) await longPress(row("custom:one"));
    else {
      await row("custom:one").focus();
      await page.keyboard.press("F2");
    }
    await checkEditor("晨读");
    await editor.fill("早安 · English");
    await editor.press("Enter");
    await editor.waitFor({state:"hidden"});
    await verify("早安 · English","周末英语","custom:two");
    await open();
    await click(row("preset:alba"));
    await list.waitFor({state:"hidden"});
    assert.equal(await selected.inputValue(),"preset:alba");
    await open();
    assert.equal(await row("preset:alba").getAttribute("aria-keyshortcuts"),null);
    assert.equal(await editor.isVisible(),false);
    assert.deepEqual(errors,[]);
    console.log(tag, "single click, persistence, " + (mobile ? "long press":"F2") + ", preset and sample integrity passed.");
  } finally { await context.close(); }
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", args: ["--use-fake-device-for-media-stream", "--mute-audio"] });
  try {
    await run(browser, false);
    await run(browser, true);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
