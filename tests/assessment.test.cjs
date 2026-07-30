const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const indexSource = fs.readFileSync(path.join(root, "index.html"), "utf8");
const assessmentSource = fs.readFileSync(path.join(root, "js", "assessment.js"), "utf8");
const appSource = fs.readFileSync(path.join(root, "js", "app.js"), "utf8");
const workspaceSource = fs.readFileSync(path.join(root, "js", "account-workspace.js"), "utf8");
const syncSource = fs.readFileSync(path.join(root, "js", "cloud-sync.js"), "utf8");

assert.match(indexSource, /data-nav="assessment"/);
assert.match(indexSource, /data-view="assessment"/);
for (const mode of ["listening", "writing", "reading", "speaking", "grammar"]) {
  assert.match(indexSource, new RegExp(`data-assessment-mode="${mode}"`));
}
assert.match(assessmentSource, /state\.favorites/);
assert.match(assessmentSource, /state\.dictionaryFavorites/);
assert.match(assessmentSource, /assessmentPriority: true/);
assert.match(assessmentSource, /window\.SpeechRecognition \|\| window\.webkitSpeechRecognition/);
assert.match(assessmentSource, /function scoreText\(expected, actual\)/);
assert.match(assessmentSource, /hexin:data-changed/);
assert.match(assessmentSource, /result\.score < 60/);
assert.match(workspaceSource, /hexin-assessment-history:v1/);
assert.match(syncSource, /hexin-assessment-history:v1/);
assert.match(appSource, /if \(activeView === "assessment"\) window\.AssessmentController\?\.activate\?\.\(\);\s*window\.scrollTo/);

console.log("Personal assessment tests passed.");
