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
    focus() {}, reset() {}, select() { this.selectedText = this.value; },
    pause() {}, load() {},
    removeAttribute(key) { delete this[key]; },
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
    get(id) {
      const request = { result: records.get(id) };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
    put(voice) { records.set(voice.id, voice); return { result: voice.id }; }
  };
  const database = {
    transaction() {
      const tx = { objectStore: () => store };
      queueMicrotask(() => queueMicrotask(() => tx.oncomplete()));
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
  const rates = [];
  let created = 0;
  const mockEngine = {
    stopVoice() {},
    createVoice() { created++; return { sampleRate: 24000 }; },
    speakVoice(reference, text, options) { rates.push(options.rate); played.push([reference.preset || "custom", text]); }
  };

  async function openPage({ localStorage, indexedDB }, speakOnLoad = false) {
    const nodes = {};
    const get = id => nodes[id] ||= element();
    const document = {
      currentScript: { src: "https://example.invalid/js/custom-voices.js" },
      getElementById: get, createElement: () => element(), addEventListener() {}
    };
    let customVoices;
    const window = {
      localStorage, indexedDB, crypto: { randomUUID: () => "sample" },
      VoicePicker: { init({ custom }) { customVoices = custom; } },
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
    if (speakOnLoad) window.SpeechController.speak("Before storage is ready.");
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
    return { get, select, accents, choose, customVoices, checkGroups, t: window.SiteI18n.t, speech: window.SpeechController };
  }

  const local = browser();
  const page = await openPage(local);
  page.checkGroups(0);
  page.choose("preset:alba");
  assert.equal(await page.customVoices.rename("preset:alba", "Test"), "speech.voiceMissing");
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
  assert.equal(rates.at(-1), 1, "compare with the original recording at natural speed");
  assert.equal(local.records.size, 0, "preview does not save the recording");
  await get("custom-voice-form").emit("submit");
  assert.equal(created, 1, "save reuses the preview");
  page.checkGroups(1);
  assert.equal(page.select.value, "custom:sample");
  assert.equal(get("voice-model-hint").textContent, page.t("speech.qwenLogin"));
  assert.equal(settings.voiceURI, "device0", "local IDs stay out of synced settings");

  (await openPage(browser())).checkGroups(0);
  const restored = await openPage(local, true);
  assert.deepEqual(played.pop(), ["custom", "Before storage is ready."]);
  assert.equal(restored.select.value, "custom:sample");
  restored.choose("preset:alba");
  assert.equal(await restored.customVoices.rename("custom:sample", "  "), "speech.voiceNameRequired");
  assert.equal(await restored.customVoices.rename("custom:sample", "Alba"), "speech.voiceNameTaken");
  const reference = local.records.get("custom:sample").reference;
  assert.equal(await restored.customVoices.rename("custom:sample", "  晚间听力  "), "");
  assert.equal(local.records.get("custom:sample").reference, reference);
  assert.equal(restored.select.value, "preset:alba", "renaming a different row must not switch voices");
  assert.equal(created, 1, "rename must not run synthesis");
  assert.equal(local.records.get("custom:sample").name, "晚间听力");
  assert.equal((await openPage(local)).select.children[0].children[0].textContent, "晚间听力");
  restored.choose("custom:sample");
  restored.speech.speak("Read this lesson.");
  await flush();
  assert.deepEqual(played.pop(), ["custom", "Read this lesson."]);
  assert.equal(rates.at(-1), 0.8);
  assert.equal(restored.get("original-custom-voice").hidden, false);
  assert.equal(await restored.customVoices.rename("custom:sample", "早读"), "");
  assert.equal(restored.select.value, "custom:sample");
  assert.equal(restored.select.children[0].children[0].textContent, "早读");
  restored.choose("device1");
  assert.equal(restored.get("original-custom-voice").hidden, true);
  assert.ok(restored.accents.every(input => !input.disabled));
  restored.get("reload-voices").emit("click");
  await flush();
  restored.checkGroups(1);
  assert.equal(restored.get("speech-status").textContent, restored.get("voice-label").textContent);
  assert.equal((await openPage(local)).select.value, "device1");
});

async function recordingPage(overrides = {}, onStatus = () => {}) {
  const nodes = {};
  const get = id => nodes[id] ||= element();
  const clips = new Map();
  const sessions = [];
  const extracted = [];
  const played = [];
  const mockEngine = {
    stopVoice() {},
    createVoice(file) { extracted.push(file); return { take: extracted.length }; },
    speakVoice(reference, text) { played.push([reference.take, text]); }
  };
  const document = {
    ...element(),
    currentScript: { src: "https://example.invalid/js/custom-voices.js" },
    getElementById: get
  };
  const window = {
    ...browser(), crypto: { randomUUID: () => "sample" }, addEventListener() {},
    AudioContext: class { state = "running"; }, Worker: class {}, WebAssembly,
    URL: class extends URL {
      static createObjectURL(file) {
        const url = "blob:take-" + sessions.length;
        clips.set(url, file);
        return url;
      }
      static revokeObjectURL(url) { clips.delete(url); }
    },
    VoiceRecorder: {
      start(callbacks) {
        const file = new File([String(sessions.length)], "recording.wav", { type: "audio/wav" });
        const session = {
          ...callbacks, file,
          stop() { queueMicrotask(() => callbacks.onFinish(file)); },
          cancel() { session.cancelled = true; }
        };
        sessions.push(session);
        return session;
      }
    },
    ...overrides
  };
  const context = vm.createContext({ window, document, mockEngine, URL: window.URL, AbortController });
  for (const source of [read("i18n.js"), custom]) vm.runInContext(source, context);
  const voices = window.CustomVoices.init({ onChange() {}, onStatus });
  await flush();
  return { document, get, voices, sessions, clips, extracted, played, mockEngine, records: window.records, t: window.SiteI18n.t };
}

test("a remembered Qwen preview waits for a fresh click after login verification", async () => {
  const local = browser();
  const listeners = {};
  const messages = [];
  const state = { signedIn: false, userId: "", roleStatus: "checking", canUseDesktopVoice: false };
  const voice = { id: "custom:old", owner: "one", name: "My recording", reference: {} };
  local.records.set(voice.id, voice);
  local.localStorage.setItem("hexin-custom-voice-selection:one", voice.id);
  local.localStorage.setItem("hexin-custom-voice-desktop:one", "1");
  const { get, voices, mockEngine } = await recordingPage({
    ...local,
    addEventListener(key, listener) { listeners[key] = listener; },
    AccountWorkspace: { currentOwner: () => "one" },
    CloudAuth: { getState: () => state, postTutorVoice() {} }
  }, key => messages.push(key));
  const jobs = [];
  mockEngine.speakVoice = (_, text, { desktop }) => jobs.push(desktop?.requireDesktop ?? "browser");
  const preview = () => voices.speak(voices.selected(), "Hello.", 0.8, true);
  await preview();
  assert.equal(messages.at(-1), "speech.qwenPreviewPending");
  Object.assign(state, { signedIn: true, userId: "one" });
  await listeners["hexin:auth-changed"]();
  await voices.speak(null, "Still restoring.", 0.8, true);
  assert.equal(messages.at(-1), "speech.qwenPreviewPending");
  assert.deepEqual(jobs, [], "no Pocket preview or upload while checking");
  await voices.speak(voice, "Read my lesson.", 0.8);
  await voices.speak(voices.list().find(v => v.reference.preset), "Preset.", 0.8, true);
  assert.deepEqual(jobs, ["browser", "browser"], "lessons and presets still work");
  Object.assign(state, { roleStatus: "ready", canUseDesktopVoice: true });
  await listeners["hexin:auth-changed"]();
  assert.equal(voices.desktopEnabled(), true);
  assert.equal(jobs.length, 2, "auth success must never upload automatically");
  await preview();
  assert.equal(jobs.at(-1), true);
  const toggle = get("voice-desktop-toggle");
  toggle.checked = false;
  toggle.emit("change");
  local.localStorage.setItem("hexin-custom-voice-desktop:two", "1");
  state.canUseDesktopVoice = false;
  await listeners["hexin:auth-changed"]();
  await preview();
  assert.equal(jobs.at(-1), "browser", "respect explicit opt-out and ignore other accounts");
});

test("only an authenticated owner can opt in and an already open recording stays in the browser", async () => {
  const listeners = {};
  const local = browser();
  const state = { signedIn: true, ownsPrivateLessons: false, userId: "one", roleStatus: "ready" };
  const refresh = () => listeners["hexin:auth-changed"]();
  const user = {
    ...local,
    addEventListener(key, listener) { listeners[key] = listener; },
    AccountWorkspace: { currentOwner: () => state.userId },
    CloudAuth: { getState: () => state, postTutorVoice() {} }
  };
  const { get, t, voices, mockEngine } = await recordingPage(user);
  const area = get("voice-desktop"), toggle = get("voice-desktop-toggle");
  assert.equal(area.hidden, true);
  state.ownsPrivateLessons = true;
  state.roleStatus = "checking";
  await refresh();
  assert.equal(area.hidden, true);
  state.roleStatus = "ready";
  await refresh();
  assert.equal(area.hidden, false);
  assert.equal(toggle.checked, false);
  get("add-custom-voice").emit("click");
  const file = get("custom-voice-file");
  file.files = [{ name: "Personal.wav" }];
  file.emit("change");
  get("custom-voice-consent").checked = true;
  local.localStorage.setItem("hexin-custom-voice-desktop:one", "1");
  await listeners.storage();
  assert.equal(voices.desktopEnabled(), true);
  assert.equal(get("custom-voice-audio-hint").textContent, t("speech.audioHint"));
  const jobs = [];
  mockEngine.createVoice = (_, { desktop }) => { jobs.push(desktop); return {}; };
  await get("custom-voice-form").emit("submit");
  assert.deepEqual(jobs, [undefined]);
  const previous = voices.selected();
  mockEngine.speakVoice = (_, text, { desktop }) => { jobs.push(desktop); };
  await voices.speak(previous, "Hello.", 1);
  assert.equal(jobs.at(-1).signal.aborted, false);
  state.userId = "two";
  await refresh();
  assert.equal(toggle.checked, false);
  assert.equal(jobs.at(-1).signal.aborted, true);
  await voices.speak(previous, "Hello.", 1);
  assert.equal(jobs.length, 2, "never play another account's voice");
  state.userId = "one";
  await refresh();
  assert.equal(toggle.checked, true);
  get("add-custom-voice").emit("click");
  assert.equal(get("custom-voice-audio-hint").textContent, t("speech.qwenAudioHint"));
  const inDialog = get("custom-voice-desktop-toggle");
  assert.equal(inDialog.checked, true);
  inDialog.checked = false;
  inDialog.emit("change");
  assert.equal(voices.desktopEnabled(), false);
  assert.equal(get("custom-voice-provider").textContent, t("speech.localHint"));
  inDialog.checked = true;
  inDialog.emit("change");
  assert.equal(voices.desktopEnabled(), true);
  assert.equal(get("custom-voice-provider").textContent, t("speech.qwenPreview"));
  get("custom-voice-dialog").close();
  toggle.checked = false;
  toggle.emit("change");
  await refresh();
  assert.equal(voices.desktopEnabled(), false);
  state.signedIn = false;
  await refresh();
  assert.equal(area.hidden, true);
});

test("record, hear the original, preview a new sentence, retake and save only the chosen voice", async () => {
  const { get, voices, sessions, clips, extracted, played, records, t } = await recordingPage();
  const record = get("custom-voice-record");
  const sample = get("custom-voice-sample");
  const consent = get("custom-voice-consent");
  const preview = get("custom-voice-preview");
  const name = get("custom-voice-name");
  const form = get("custom-voice-form");
  assert.equal(sessions.length, 0);
  get("record-custom-voice").emit("click");
  assert.equal(get("custom-voice-dialog").open, true);
  assert.equal(sessions.length, 1);
  sessions[0].onStart();
  sessions[0].onTick(5);
  assert.equal(get("custom-voice-record-label").textContent, t("speech.stopRecording"));
  assert.equal(get("custom-voice-progress").value, 5);
  assert.equal(preview.disabled, true);
  assert.equal(get("custom-voice-submit").disabled, true);
  record.emit("click");
  await flush();
  assert.equal(get("custom-voice-record-label").textContent, t("speech.recordAgain"));
  assert.equal(clips.get(sample.src), sessions[0].file);
  assert.equal(name.value, t("speech.recordingName"));
  await preview.emit("click");
  await form.emit("submit");
  assert.equal(get("custom-voice-status").textContent, t("speech.voiceConsent"));
  assert.equal(extracted.length, 0);
  name.value = "Reading practice";
  consent.checked = true;
  get("custom-voice-text").value = "How was your day?";
  await preview.emit("click");
  assert.deepEqual(played, [[1, "How was your day?"]]);
  assert.equal(records.size, 0);

  record.emit("click");
  sessions[1].onStart();
  sessions[1].onFinish(sessions[1].file); // Recorder reached its time limit.
  assert.equal(clips.size, 1);
  assert.equal(clips.get(sample.src), sessions[1].file);
  assert.equal(consent.checked, false);
  assert.equal(name.value, "Reading practice");
  consent.checked = true;
  await preview.emit("click");
  await form.emit("submit");
  assert.equal(extracted.length, 2, "saving reuses the preview of the second take");
  assert.equal(extracted[0], sessions[0].file);
  assert.equal(extracted[1], sessions[1].file);
  assert.equal(records.size, 1);
  assert.equal(voices.selected().name, "Reading practice");
  assert.equal(voices.selected().reference.take, 2);
  assert.equal(clips.size, 0, "closing releases the local playback URL");
});

test("denying microphone permission leaves file import usable", async () => {
  const { get, sessions, extracted, voices, t } = await recordingPage();
  get("add-custom-voice").emit("click");
  assert.equal(sessions.length, 0, "import does not request microphone access");
  get("custom-voice-record").emit("click");
  sessions[0].onError("speech.micDenied");
  assert.equal(get("custom-voice-record-hint").textContent, t("speech.micDenied"));
  const input = get("custom-voice-file");
  assert.equal(input.disabled, false);
  input.files = [{ name: "My sample.wav" }];
  input.emit("change");
  get("custom-voice-consent").checked = true;
  await get("custom-voice-form").emit("submit");
  assert.deepEqual(extracted, input.files);
  assert.equal(voices.selected().name, "My sample");
});

test("a name typed during recording or preview survives completion, retakes and saving", async () => {
  const { get, sessions, voices } = await recordingPage();
  const field = get("custom-voice-name");
  get("record-custom-voice").emit("click");
  sessions[0].onStart();
  assert.equal(field.disabled, false);
  field.value = "我的晨读";
  field.emit("input");
  sessions[0].onFinish(sessions[0].file);
  assert.equal(field.value, "我的晨读");
  get("custom-voice-consent").checked = true;
  const preview = get("custom-voice-preview").emit("click");
  assert.equal(field.disabled, false);
  field.value = "清晨";
  field.emit("input");
  await preview;
  get("custom-voice-record").emit("click");
  sessions[1].onStart();
  sessions[1].onFinish(sessions[1].file);
  assert.equal(field.value, "清晨");
  get("custom-voice-consent").checked = true;
  const saving = get("custom-voice-form").emit("submit");
  assert.equal(field.disabled, false);
  field.value = "清晨英语";
  field.emit("input");
  await saving;
  assert.equal(voices.selected().name, "清晨英语");
});

test("a second take in a new voice gets a distinct name and cannot mask an existing voice", async () => {
  const { get, sessions, t, voices } = await recordingPage();
  const first = t("speech.recordingName");
  for (let i = 0; i < 2; i++) {
    get("record-custom-voice").emit("click");
    sessions[i].onStart();
    sessions[i].onFinish(sessions[i].file);
    const field = get("custom-voice-name");
    assert.equal(field.value, i ? first + " 2" : first);
    get("custom-voice-consent").checked = true;
    field.value = first;
    await get("custom-voice-form").emit("submit");
  }
  assert.equal(get("custom-voice-status").textContent, t("speech.voiceNameTaken"));
  assert.equal(voices.selected().name, first);
});

test("closing while waiting or recording cancels the session and ignores late audio", async () => {
  const { get, sessions, clips, records } = await recordingPage();
  for (const started of [false, true]) {
    get("record-custom-voice").emit("click");
    const session = sessions.at(-1);
    if (started) session.onStart();
    get("custom-voice-cancel").emit("click");
    assert.equal(session.cancelled, true);
    get("add-custom-voice").emit("click");
    session.onFinish(session.file);
    assert.equal(clips.size, 0);
    assert.equal(get("custom-voice-name").value, "");
    assert.equal(records.size, 0);
    get("custom-voice-cancel").emit("click");
  }
});

test("leaving the page interrupts a retake without replacing the previous recording", async () => {
  const { document, get, sessions, clips, records, t } = await recordingPage();
  get("record-custom-voice").emit("click");
  sessions[0].onStart();
  sessions[0].onFinish(sessions[0].file);
  get("custom-voice-record").emit("click");
  sessions[1].onStart();
  document.hidden = true;
  document.emit("visibilitychange");
  assert.equal(sessions[1].cancelled, true);
  assert.equal(get("custom-voice-record-hint").textContent, t("speech.micFailed"));
  sessions[1].onFinish(sessions[1].file);
  assert.equal(clips.get(get("custom-voice-sample").src), sessions[0].file);
  assert.equal(records.size, 0);
});
