const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "js", "agent.js"), "utf8");

assert.match(source, /document\.addEventListener\("pointerdown"/);
assert.match(source, /if \(panel\.hidden\) return;/);
assert.match(source, /panel\.contains\(event\.target\) \|\| launcher\.contains\(event\.target\)/);
assert.match(source, /setOpen\(false\);/);

console.log("Agent outside-click close tests passed.");
