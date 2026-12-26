// Optional Playwright regression. All traffic is intercepted. Uses synthetic
// PCM and a fixture account, never a real recording, model, token or device.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const origin = "https://voice.test";
const endpoint = "https://xiaohe-english-agent-hexin11.hexin20021111.workers.dev/api/voice";
const cloud = fs.readFileSync(path.join(root, "js", "cloud-sync.js"), "utf8")
  .replace(/  if \(document.readyState === "loading"\)[\s\S]*$/, `
    client = { auth: { getSession: async () => ({ data: { session: {
      user: { id: "owner" }, access_token: "fixture.only"
    } } }) } };
    activeUser = { id: "owner" };
    activeOwnsPrivateLessons = true;
    roleStatus = "ready";
  })();`);

function testWave() {
  const bytes = 4 * 24000 * 2;
  const wav = Buffer.alloc(bytes + 44);
  wav.write("RIFF");
  wav.writeUInt32LE(bytes + 36, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(24000, 24);
  wav.writeUInt32LE(48000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(bytes, 40);
  for (let i = 0; i < bytes; i += 2) wav.writeInt16LE(Math.round(4000 * Math.sin(i / 42)), 44 + i);
  return wav;
}

async function run(browser, mobile) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 375, height: 760 } : { width: 1320, height: 910 },
    isMobile: mobile, hasTouch: mobile, serviceWorkers: "block"
  });
  const requests = [], errors = [], downloads = [];
  let offline = false;
  const page = await context.newPage();
  page.setDefaultTimeout(6500);
  page.on("pageerror", error => errors.push(error.message));
  const get = id => page.locator("#" + id);
  const click = el => mobile ? el.tap() : el.click();
  const read = (model = "Qwen3-TTS") => page.waitForFunction(model =>
    document.getElementById("speech-status").textContent === model + " 原速试听完成", model);
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.href === endpoint) {
      assert.equal(request.headers().authorization, "Bearer fixture.only");
      const body = request.postDataJSON();
      requests.push(body.action);
      if (offline) return route.fulfill({ status: 503, json: { error: "VOICE_UNAVAILABLE" } });
      const provider = "local-qwen-voice";
      if (body.action === "prepare") {
        assert.ok(body.audio.length >= 192000 && body.audio.length <= 640000);
        if (requests.length === 1) await page.evaluate(() => window.patchName("Edited elsewhere"));
        return route.fulfill({ json: { action: "prepare", provider, voiceId: "ab".repeat(32), transcript: "This is my sample." } });
      }
      assert.equal(body.voiceId, "ab".repeat(32));
      return route.fulfill({ json: { action: "speak", provider, audio: Buffer.alloc(4800).toString("base64") } });
    }
    if (url.origin !== origin) {
      if (url.hostname === "huggingface.co") downloads.push(url.pathname);
      return route.abort();
    }
    if (url.pathname === "/seed") return route.fulfill({ contentType: "text/html", body: "<!doctype html>" });
    if (url.pathname === "/js/cloud-sync.js") return route.fulfill({ contentType: "text/javascript", body: cloud });
    if (url.pathname === "/vendor/pocket-tts-js/src/index.js") {
      return route.fulfill({ contentType: "text/javascript", body: `
        export class PocketTTS {
          sampleRate = 24000;
          async load() { window.pocketLoaded = true; }
          async cloneVoice(samples) { return samples; }
          async generate(text, { voice, onChunk }) {
            if (!voice?.length || !text) throw new Error("Missing browser reference");
            onChunk(voice.subarray(0, 2400));
          }
        }
      ` });
    }
    return route.fulfill({ path: path.join(root, url.pathname.slice(1) || "index.html") });
  });
  try {
    await page.goto(origin + "/seed");
    await page.evaluate(async () => {
      localStorage.setItem("hexin-active-workspace:v1", "owner");
      localStorage.setItem("hexin-custom-voice-selection:owner", "custom:old");
      const db = await new Promise(resolve => {
        const req = indexedDB.open("hexin-custom-voices", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("voices", { keyPath: "id" }).createIndex("owner", "owner");
        req.onsuccess = () => resolve(req.result);
      });
      await new Promise(resolve => {
        const tx = db.transaction("voices", "readwrite");
        tx.oncomplete = resolve;
        tx.objectStore("voices").put({ id: "custom:old", owner: "owner", name: "Original", createdAt: 1,
          reference: { samples: new Float32Array(96000).fill(0.15), sampleRate: 24000 } });
      });
      db.close();
    });
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      window.patchName = async name => {
        const db = await new Promise(resolve => {
          const req = indexedDB.open("hexin-custom-voices");
          req.onsuccess = () => resolve(req.result);
        });
        await new Promise(resolve => {
          const tx = db.transaction("voices", "readwrite");
          tx.oncomplete = resolve;
          const store = tx.objectStore("voices");
          const req = store.get("custom:old");
          req.onsuccess = () => store.put({ ...req.result, name });
        });
        db.close();
      };
    });
    const toggle = get("voice-desktop-toggle");
    await toggle.waitFor();
    assert.equal(await toggle.isChecked(), false);
    await click(get("original-custom-voice"));
    await click(get("stop-speech"));
    assert.deepEqual(requests, [], "enabling and hearing the original must never send audio");
    await click(get("voice-desktop-try"));
    assert.equal(await toggle.isChecked(), true);
    await read();
    assert.deepEqual(requests, ["prepare", "speak"]);
    assert.match(await get("voice-last-preview").innerText(), /Qwen3-TTS/);
    const match = get("voice-match-toggle");
    assert.equal(await match.isChecked(), true);
    await click(match);
    await click(get("preview-voice"));
    await read();
    assert.deepEqual(requests, ["prepare", "speak"], "replay the same raw clip without another synthesis");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.getElementById("voice-current-name").textContent === "Edited elsewhere");
    assert.equal(await toggle.isChecked(), true);
    assert.equal(await match.isChecked(), false, "matching preference belongs to the individual recording");
    await click(get("preview-voice"));
    await read();
    assert.deepEqual(requests, ["prepare", "speak", "speak"], "cached old voice survives reload");
    await click(get("add-custom-voice"));
    const formToggle = get("custom-voice-desktop-toggle");
    assert.equal(await formToggle.isChecked(), true);
    await click(formToggle);
    assert.equal(await toggle.isChecked(), false);
    assert.match(await get("custom-voice-provider").innerText(), /Pocket TTS/);
    await click(formToggle);
    assert.equal(await toggle.isChecked(), true);
    assert.match(await get("custom-voice-audio-hint").innerText(), /Cloudflare/);
    await get("custom-voice-file").setInputFiles({ name: "New sample.wav", mimeType: "audio/wav", buffer: testWave() });
    await click(get("custom-voice-preview"));
    assert.equal(requests.length, 3, "no upload without consent");
    await click(get("custom-voice-consent"));
    assert.equal(await get("custom-voice-match").isChecked(), true);
    await click(get("custom-voice-preview"));
    await get("custom-voice-transcript-text").waitFor();
    assert.equal(await get("custom-voice-transcript-text").innerText(), "This is my sample.");
    await click(get("custom-voice-submit"));
    await get("custom-voice-dialog").waitFor({ state: "hidden" });
    assert.equal(await match.isChecked(), true);
    await click(get("preview-voice"));
    await read();
    assert.deepEqual(requests.slice(3), ["prepare", "speak", "speak"]);
    assert.equal(await page.evaluate(() => window.pocketLoaded), undefined);
    offline = true;
    // Discard the in-memory preview so that the next click exercises the remote failure.
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.getElementById("voice-current-name").textContent === "New sample");
    await click(get("preview-voice"));
    await page.waitForFunction(() => document.getElementById("speech-status").textContent.includes("Qwen 没有生成声音"));
    assert.equal(await page.evaluate(() => window.pocketLoaded), undefined);
    await page.evaluate(() => window.SpeechController.speak("Lesson text."));
    await page.waitForFunction(() => document.getElementById("speech-status").textContent.includes("已改用浏览器。朗读完成"));
    assert.equal(await page.evaluate(() => window.pocketLoaded), true);
    await click(toggle);
    await click(get("preview-voice"));
    await read("Pocket TTS");
    assert.match(await get("voice-last-preview").innerText(), /Pocket TTS/);
    assert.deepEqual(requests.slice(6), ["speak", "speak"], "no further requests while the switch is off");
    assert.deepEqual(errors, []);
    assert.deepEqual(downloads, []);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    console.log(mobile ? "Mobile" : "Desktop", "opt-in, retained IDs, concurrent rename, import, transcript and playback passed.");
  } finally { await context.close(); }
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", args: ["--mute-audio"] });
  try {
    await run(browser, false);
    await run(browser, true);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
