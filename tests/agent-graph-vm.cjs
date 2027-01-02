"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");

// Compile once, then execute the shipped browser scripts in each test tab.
// A fresh realm keeps LangGraph's state separate across reloads and accounts.
const scripts = ["vendor/xiaohe-langgraph.js", "js/agent-grammar.js", "js/agent-quality.js", "js/agent-graph.js"].map(filename =>
  new vm.Script(fs.readFileSync(path.join(__dirname, "..", filename), "utf8"), { filename }));

module.exports = function loadAgent(source, sandbox) {
  const context = vm.isContext(sandbox) ? sandbox : vm.createContext(sandbox);
  Object.assign(context, {
    crypto: webcrypto, TextEncoder, TextDecoder, AbortController, AbortSignal,
    ReadableStream, URL, queueMicrotask, setTimeout, clearTimeout
  });
  for (const script of scripts) script.runInContext(context);
  vm.runInContext(source, context, { filename: "js/agent.js" });
};
