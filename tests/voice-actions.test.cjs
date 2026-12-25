const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const app = fs.readFileSync(path.join(__dirname, "..", "js", "app.js"), "utf8");
const spoken = [];
const elements = new Map();
function element(selector) {
  if (!elements.has(selector)) {
    elements.set(selector, {
      addEventListener(type, listener) { this[type] = listener; },
      style: { removeProperty() {} },
      removeAttribute() {}
    });
  }
  return elements.get(selector);
}

const document = {
  ...element("document"),
  readyState: "loading",
  querySelector: element,
  querySelectorAll: () => []
};
const window = {
  innerWidth: 375,
  addEventListener() {},
  LearningStorage: { getState: () => ({ favorites: [] }), dictionaryFavoriteId: word => word },
  SiteI18n: { t: key => key === "speech.currentVoice" ? "Current voice" : key },
  SpeechController: { init() {}, speak(...args) { spoken.push(args); } }
};

// Run only the speech controls and dictionary renderer, without starting the rest of the page.
const source = app.replace("window.EnglishLearningApp =", [
  "setupSpeech();",
  "setupWordPopover();",
  "renderOnlineDictionaryResult({ word: 'morning', phonetics: [] });",
  "$&"
].join("\n"));
vm.runInNewContext(source, { document, window }, { filename: "app.js" });

const dictionary = element("#online-dictionary-content").innerHTML;
const actions = dictionary.match(/class="dictionary-speech-actions"[^>]*>([\s\S]*?)<\/div>/)[1];
assert.match(actions, /data-speak="morning">Current voice<\/button>/);
for (const [, speak, speechAccent] of actions.matchAll(/data-speak="([^"]+)"(?: data-speech-accent="([^"]+)")?/g)) {
  const button = { dataset: { speak, speechAccent }, classList: { contains: () => false } };
  document.click({ target: { closest: () => button } });
}
assert.deepEqual(spoken.splice(0), [["morning"], ["morning", "en-US"], ["morning", "en-GB"]]);

const trigger = { dataset: { word: "evening" }, closest: () => null };
element("#lesson-list").click({ target: { closest: () => trigger } });
element("#word-speak-current").click();
element("#word-speak-us").click();
element("#word-speak-uk").click();
element("#popover-scrim").click();
element("#word-speak-current").click();
assert.deepEqual(spoken, [["evening"], ["evening", "en-US"], ["evening", "en-GB"]]);
console.log("Dictionary and popover voice actions passed.");
