const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const read = name => fs.readFileSync(path.join(__dirname, "..", "js", name), "utf8");
// Substitute only the engine import. Never fetch a model or use a real audio device.
const custom = read("custom-voices.js").replace("import(engineUrl.href)", "Promise.resolve(mockEngine)");
const flush = () => new Promise(resolve => setImmediate(resolve));

function element(value = "") {
  return {
    value, children: [], dataset: {}, classList: { remove() {} },
    focus() {}, reset() {},
    showModal() { this.open = true; },
    close() { this.open = false; this.emit("close"); },
    addEventListener(type, fn) { this["on" + type] = fn; },
    emit(type) { return this["on" + type]({ preventDefault() {} }); },
    replaceChildren() { this.children = []; this.value = ""; },
    append(child) {
      child.parent = this;
      this.children.push(child);
      if (child.selected) (this.parent || this).value = child.value;
    }
  };
}

function browser() {
  const storage = new Map();
  const records = new Map();
  const store = {
    index: () => ({ getAll: owner => ({ result: [...records.values()].filter(v => v.owner === owner) }) }),
    put(voice) { records.set(voice.id, voice); return { result: voice.id }; }
  };
  const database = {
    transaction() {
      const tx = { objectStore: () => store };
      queueMicrotask(() => tx.oncomplete());
      return tx;
    }
  };
  return {
    records,
    localStorage: {
      getItem: key => storage.get(key), setItem: (key, val) => storage.set(key, val), removeItem: key => storage.delete(key)
    },
    indexedDB: { open() {
      const request = { result: database };
      queueMicrotask(() => request.onsuccess());
      return request;
    } }
  };
}

test("device, built-in and local voices stay distinct through import, reload and switching", async () => {
  const settings = { rate: 0.8, accent: "en-US", voiceURI: "device0" };
  const voices = ["en-US", "en-GB", "en-AU"].map((lang, i) => ({ lang, voiceURI: "device" + i, name: lang }));
  const played = [];
  let created = 0;
  const mockEngine = {
    stopVoice() {},
    createVoice() { created++; return { sampleRate: 24000 }; },
    speakVoice(reference, text) { played.push([reference.preset || "custom", text]); }
  };

  async function openPage({ localStorage, indexedDB }) {
    const nodes = {};
    const get = id => nodes[id] ||= element();
    const document = {
      currentScript: { src: "https://example.invalid/js/custom-voices.js" },
      getElementById: get, createElement: () => element(), addEventListener() {}
    };
    const window = {
      localStorage, indexedDB, crypto: { randomUUID: () => "sample" },
      AudioContext: class { state = "running"; }, Worker: class {}, WebAssembly,
      addEventListener() {}, setTimeout: queueMicrotask, clearTimeout() {},
      speechSynthesis: { getVoices: () => voices, cancel() {} },
      LearningStorage: { getState: () => ({ settings }), updateSettings: next => Object.assign(settings, next) }
    };
    const context = vm.createContext({ window, document, mockEngine, URL });
    for (const source of [read("i18n.js"), custom, read("speech.js")]) vm.runInContext(source, context);
    const select = get("voice-select");
    const accents = [element("en-US"), element("en-GB")];
    window.SpeechController.init({
      voiceSelect: select, accentInputs: accents, voiceLabel: get("voice-label"), reloadButton: get("reload-voices"),
      status: get("speech-status"), rateInput: element(), rateOutput: element(), stopButton: element()
    });
    await flush();
    function checkGroups(count) {
      const groups = Object.fromEntries(select.children.map(group => [group.label, group.children.length]));
      const t = window.SiteI18n.t;
      assert.equal(groups[t("speech.systemVoices")], 3);
      assert.equal(groups[t("speech.presetVoices")], 8);
      assert.equal(groups[t("speech.customVoices")] || 0, count);
      assert.deepEqual(get("voice-label").textContent.match(/\d+/g), ["3", "8", String(count)]);
    }
    function choose(value) { select.value = value; select.emit("change"); }
    return { get, select, accents, choose, checkGroups, t: window.SiteI18n.t, speech: window.SpeechController };
  }

  const local = browser();
  const page = await openPage(local);
  page.checkGroups(0);
  page.choose("preset:alba");
  assert.equal(page.get("rename-custom-voice").hidden, true);
  assert.ok(page.accents.every(input => input.disabled));
  page.speech.speak("New words");
  await flush();
  assert.deepEqual(played.pop(), ["alba", "New words"]);

  const get = page.get;
  get("add-custom-voice").emit("click");
  get("custom-voice-file").files = [{ name: "Sample.wav" }];
  get("custom-voice-file").emit("change");
  await get("custom-voice-preview").emit("click");
  await get("custom-voice-form").emit("submit");
  assert.equal(get("custom-voice-status").textContent, page.t("speech.voiceConsent"));
  assert.equal(created, 0);
  get("custom-voice-consent").checked = true;
  get("custom-voice-text").value = "Try another sentence.";
  await get("custom-voice-preview").emit("click");
  assert.deepEqual(played.pop(), ["custom", "Try another sentence."]);
  assert.equal(local.records.size, 0, "preview does not save the recording");
  await get("custom-voice-form").emit("submit");
  assert.equal(created, 1, "save reuses the preview");
  page.checkGroups(1);
  assert.equal(page.select.value, "custom:sample");
  assert.equal(get("rename-custom-voice").hidden, false);
  assert.equal(get("voice-model-hint").textContent, page.t("speech.localHint"));
  assert.equal(settings.voiceURI, "device0", "local IDs stay out of synced settings");

  (await openPage(browser())).checkGroups(0);
  const restored = await openPage(local);
  assert.equal(restored.select.value, "custom:sample");
  restored.choose("preset:alba");
  assert.equal(restored.get("rename-custom-voice").hidden, true);
  restored.choose("custom:sample");
  assert.equal(restored.get("rename-custom-voice").hidden, false);
  restored.speech.speak("Read this lesson.");
  await flush();
  assert.deepEqual(played.pop(), ["custom", "Read this lesson."]);
  restored.choose("device1");
  assert.ok(restored.accents.every(input => !input.disabled));
  assert.equal(restored.get("rename-custom-voice").hidden, true);
  restored.get("reload-voices").emit("click");
  await flush();
  restored.checkGroups(1);
  assert.equal(restored.get("speech-status").textContent, restored.get("voice-label").textContent);
  assert.equal((await openPage(local)).select.value, "device1");
});
