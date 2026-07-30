const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const agentSource = fs.readFileSync(path.join(root, "js", "agent.js"), "utf8");
const styleSource = fs.readFileSync(path.join(root, "css", "style.css"), "utf8");

assert.match(agentSource, /timestamp:\s*Number\(message\.timestamp\) \|\| 0/);
assert.match(agentSource, /className = "agent-message-copy"/);
assert.match(agentSource, /dataset\.agentMessageCopy = "true"/);
assert.match(agentSource, /navigator\.clipboard\.writeText\(content\)/);
assert.match(agentSource, /className = "agent-message-time"/);
assert.match(agentSource, /new Intl\.DateTimeFormat/);
assert.match(styleSource, /\.agent-message-meta/);
assert.match(styleSource, /\.agent-message-copy/);

console.log("Agent message copy and timestamp tests passed.");
