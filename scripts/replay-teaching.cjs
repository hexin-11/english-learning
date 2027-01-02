"use strict";
// A paired comparison on saved drafts. Do not pass grades or scoring
// criteria to the model. Only run the local reader for flagged answers.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const vm = require("node:vm");
const local = require("../server/local-tutor");
const root = path.resolve(__dirname, "..");
const rows = name => fs.readFileSync(name, "utf8").trim().split(/\r?\n/).map(row => JSON.parse(row));

async function main() {
  const { values: { input, out } } = parseArgs({ options: { input: { type:"string" }, out: { type:"string" } } });
  assert.ok(input?.endsWith(".jsonl") && out?.endsWith(".jsonl"), "Specify --input and --out files");
  const drafts = rows(input);
  assert.ok(drafts.length && ["transfer", "validation"].includes(drafts[0].suite));
  const suite = drafts[0].suite;
  const originals = rows(path.join(root, "training/teaching_checks", suite + "_questions.jsonl"));
  assert.equal(originals.length, drafts.length);
  for (const [i, row] of drafts.entries()) {
    assert.equal(row.suite, suite);
    assert.equal(row.id, originals[i].id);
    assert.equal(row.question, originals[i].question);
    assert.ok(row.reply && row.calls === 1, "Use first-pass drafts only");
  }
  const w = { XiaoHeContext: require("../js/agent-context.js") };
  for (const name of ["agent-tools", "agent-team", "agent-grammar", "agent-quality"]) {
    vm.runInNewContext(fs.readFileSync(path.join(root, "js", name + ".js"), "utf8"), { window: w });
  }
  const profile = local.tutorProfile({ XIAOHE_TUTOR_MODEL: "dual-r7" });
  assert.ok(local.hasTutorAdapters(profile), "Requires the local R7 adapters");
  const tutor = local.pythonService(profile.args);
  const tools = await import("../worker/src/tools.mjs");
  const fd = fs.openSync(out, "wx");
  let reviews = 0, revisions = 0, warnings = 0;
  try {
    for (const row of drafts) {
      const check = w.XiaoHeQuality.assess({ message: row.question, trace: [] }, {}, row.reply, "zh");
      let reply = check.reply;
      let status = reply === row.reply ? "unchanged" : "rule";
      if (check.specialist) {
        reviews++;
        const { role, message, history } = check.specialist;
        const result = await local.tutorReply(tutor, tools, {
          message, history, teamRole: role, finalOnly: true, context: {}, trace: []
        }, message, 90000);
        const accepted = w.XiaoHeQuality.accept(check, result);
        reply = accepted || check.fallback || check.warning + "\n" + check.reply;
        if (!accepted) warnings++;
        status = !accepted ? "warning" : reply === row.reply ? "approved" : "revised";
      }
      if (status === "rule" || status === "revised") revisions++;
      fs.writeFileSync(fd, JSON.stringify({ ...row, reply, status, calls: check.specialist ? 2 : 1, grade: null }) + "\n");
    }
  } finally { fs.closeSync(fd); tutor.stop(); }
  console.log({ suite, count: drafts.length, reviews, revisions, warnings });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
