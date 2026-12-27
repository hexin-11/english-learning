const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const data = new Map();
const window = new EventTarget();
const auth = { signedIn: false, roleStatus: "signed-out" };
window.CloudAuth = { getState: () => auth };
window.crypto = crypto;
window.localStorage = {
  getItem: k => data.get(k) ?? null,
  setItem: (k, v) => data.set(k, v),
  removeItem: k => data.delete(k)
};
const ctx = { window, CustomEvent };
for (const name of ["account-workspace", "sync-core", "calendar-store"]) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../js", name + ".js"), "utf8"), ctx);
}
const store = window.CalendarStore;
const workspace = window.AccountWorkspace;
const sync = window.CloudSyncCore;
let revisions = 0;
const eventKey = "hexin-calendar-events:v1";
assert.ok(workspace.dataKeys.includes(eventKey));
window.addEventListener("hexin:data-changed", e => { assert.equal(e.detail.key, eventKey); revisions++; });
const guest = store.save({ date: "2028-02-29", title: "  IELTS  " });
assert.equal(guest.title, "IELTS");
assert.equal(store.getLocation(), "");
store.setLocation("cn");
for (const date of ["2026-02-29", "2028-02-30", "invalid", "2026-14-10", "2026-1-3"]) {
  assert.throws(() => store.save({ date, title: "bad" }));
}
for (const title of ["   ", "a".repeat(121)]) assert.throws(() => store.save({ date: "2027-01-01", title }));
assert.equal(revisions, 0);
const signIn = userId => {
  workspace.activateUser(userId);
  Object.assign(auth, { signedIn: true, userId, roleStatus: "ready" });
  window.dispatchEvent(new CustomEvent("hexin:auth-changed"));
};
signIn("alice");
assert.equal(store.list().length, 0);
assert.equal(store.getLocation(), "");
store.setLocation("kr-seoul");
const exam = store.save({ date: "2028-02-29", title: "Exam", examKey: "seoul/2028-02-29" });
assert.equal(store.save(exam).id, exam.id);
assert.equal(store.save({ ...exam, id: undefined }).id, exam.id);
assert.equal(store.save({ id: exam.id, date: exam.date, title: "Test" }).examKey, exam.examKey);
assert.equal(store.save({ ...exam, examKey: "" }).examKey, undefined);
const item = store.save({ date: "2027-01-01", title: "早起" });
assert.equal(store.list()[0].id, item.id);
assert.equal(store.remove(item.id), true);
assert.equal(store.remove(item.id), false);
assert.equal(revisions, 6);
const before = { schemaVersion: 1, entries: {} };
const after = { schemaVersion: 1, entries: { [eventKey]: data.get(eventKey) } };
const hash = snapshot => sync.snapshotFingerprint(snapshot, workspace.dataKeys);
assert.equal(hash(before), sync.snapshotFingerprint(before, workspace.dataKeys.filter(k => k !== eventKey)));
assert.notEqual(hash(before), hash(after));
assert.equal(sync.decide({ localSnapshot: before, cloudSnapshot: after, keys: workspace.dataKeys }).action, "download");
assert.equal(sync.decide({ localSnapshot: after, cloudSnapshot: before, keys: workspace.dataKeys,
  meta: { lastCloudFingerprint: hash(before), localRevisionAt: 2, syncedRevisionAt: 1 } }).action, "upload");
workspace.activateUser("bob");
assert.equal(store.list().length, 0);
assert.throws(() => store.save({ date: "2028-01-01", title: "stale tab" }), /ACCOUNT_CHANGED/);
signIn("bob");
assert.equal(store.list().length, 0);
assert.equal(store.getLocation(), "");
data.set(eventKey, "corrupt");
assert.throws(() => store.save({ date: "2028-01-01", title: "keep broken data" }));
assert.equal(data.get(eventKey), "corrupt");
workspace.activateGuest();
Object.assign(auth, { signedIn: false, roleStatus: "signed-out" });
assert.equal(store.list()[0].id, guest.id);
assert.equal(store.getLocation(), "cn");
console.log("Calendar storage, account separation and cloud snapshot tests passed.");
