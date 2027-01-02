const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "lesson-editor.js"), "utf8");
const values = new Map();
const events = [];
const localStorage = {
  getItem(key) { return values.has(key) ? values.get(key) : null; },
  setItem(key, value) { values.set(key, String(value)); },
  removeItem(key) { values.delete(key); }
};

class CustomEvent {
  constructor(type, options = {}) {
    this.type = type;
    this.detail = options.detail;
  }
}

const sandbox = {
  window: {
    localStorage,
    dispatchEvent(event) { events.push(event); }
  },
  CustomEvent
};
vm.runInNewContext(source, sandbox, { filename: "lesson-editor.js" });

const editor = sandbox.window.LessonEditor;
const lesson = (id, number) => ({
  id,
  number,
  title: `Lesson ${number}`,
  words: [],
  sentences: [],
  studyNotes: []
});
const original = [lesson("a", 1), lesson("b", 2), lesson("c", 3)];

assert.deepEqual(Array.from(editor.apply(original), (item) => item.id), ["a", "b", "c"]);

editor.reorder(["c", "a", "b", "c", ""]);
assert.deepEqual(Array.from(editor.apply(original), (item) => item.id), ["c", "a", "b"]);
assert.deepEqual(JSON.parse(values.get("hexin-lesson-edits:v1")).order, ["c", "a", "b"]);

editor.prepend("d");
const withNewLesson = [...original, lesson("d", 4)];
assert.deepEqual(Array.from(editor.apply(withNewLesson), (item) => item.id), ["d", "c", "a", "b"]);

editor.deleteLesson("c", lesson("c", 3));
assert.deepEqual(Array.from(editor.apply(withNewLesson), (item) => item.id), ["d", "a", "b"]);
assert.deepEqual(JSON.parse(values.get("hexin-lesson-edits:v1")).order, ["d", "a", "b"]);
assert.ok(events.some((event) => event.type === "hexin:data-changed"));

console.log("Lesson ordering tests passed.");

// Import, edit, sync and remove against the real data stores. A change event
// must see the new editor state immediately and must not carry course text.
{
  values.clear();
  const window = Object.assign(new EventTarget(), { localStorage });
  const ctx = vm.createContext({ window, CustomEvent: globalThis.CustomEvent });
  for (const file of ["importer", "lesson-editor"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", file + ".js"), "utf8"), ctx);
  }
  const observed = [];
  const imported = window.LessonImporter;
  window.addEventListener("xiaohe:knowledge-changed", event => {
    assert.equal(event.detail, null);
    observed.push(window.LessonEditor.apply(imported.getLessons())[0]?.title);
  });
  const item = imported.saveLesson({ ...lesson("imported-a", 1), manual: true });
  imported.saveLesson(item);
  window.LessonEditor.rename(item, "edited");
  window.LessonEditor.rename(item, "edited");
  const key = "hexin-lesson-edits:v1";
  const update = title => localStorage.setItem(key, JSON.stringify({ overrides: { [item.id]: { title } } }));
  update("another tab");
  window.dispatchEvent(Object.assign(new Event("storage"), { key }));
  update("synced");
  window.dispatchEvent(new globalThis.CustomEvent("hexin:snapshot-restored", { detail: { keys: [key] } }));
  window.dispatchEvent(new globalThis.CustomEvent("hexin:data-changed", { detail: { key: "hexin-english-learning:v1" } }));
  imported.deleteLesson(item.id);
  assert.deepEqual(observed, ["Lesson 1", "edited", "another tab", "synced", undefined]);
  window.dispatchEvent(new Event("hexin:public-lessons-updated"));
  assert.equal(observed.length, 6);
  console.log("Course knowledge notifications passed.");
}
