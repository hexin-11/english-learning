"use strict";

// The site runs directly on GitHub Pages. Bundle the official web entry
// locally so that opening a graph never requires a package CDN or Node.
const fs = require("node:fs");
const path = require("node:path");
const { buildSync } = require("esbuild");
const root = path.resolve(__dirname, "..");
const file = "vendor/xiaohe-langgraph.js";
const version = require("../node_modules/@langchain/langgraph/package.json").version;
const result = buildSync({
  absWorkingDir: root,
  stdin: {
    contents: `
      import { StateGraph, Annotation, START, END, MemorySaver, interrupt, Command, Send } from "@langchain/langgraph/web";
      window.XiaoHeLangGraph = Object.freeze({
        StateGraph, Annotation, START, END, MemorySaver, interrupt, Command, Send,
        version: ${JSON.stringify(version)}
      });`,
    resolveDir: root
  },
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "es2022",
  // Encode multi-line literals explicitly so git autocrlf cannot change them.
  supported: { "template-literal": false },
  charset: "utf8",
  minify: true,
  metafile: true,
  write: false,
  outfile: file,
  // Keep this bundle independent of any page-provided tracing environment.
  define: { process: "undefined", Deno: "undefined", "process.env.NODE_ENV": '"production"' },
  banner: { js: `/*! @langchain/langgraph/web ${version} | npm run build:langgraph | See xiaohe-langgraph.LICENSE.txt */` }
});
const output = result.metafile.outputs[file];
if (result.outputFiles.length !== 1 || output.imports.length) {
  throw new Error("LangGraph browser build must be a standalone file");
}

function emit(name, text) {
  const target = path.join(root, name);
  if (process.argv.includes("--check")) {
    if (fs.readFileSync(target, "utf8").replaceAll("\r\n", "\n") !== text) {
      throw new Error("Run npm run build:langgraph and commit " + name);
    }
  } else {
    fs.writeFileSync(target, text);
  }
}

// These two packages omit their MIT license files from the npm archive.
// Both use the same MIT text as zod with the upstream copyright notices.
const missingNotices = {
  // https://github.com/cfworker/cfworker/blob/master/LICENSE.md
  "@cfworker/json-schema@4.2.0": "Copyright (c) 2020 Jeremy Danyow",
  // https://github.com/dqbd/tiktoken/blob/main/LICENSE
  "js-tiktoken@1.0.21": "Copyright (c) 2022 OpenAI, Shantanu Jain"
};

function licenseText(dir, id) {
  if (missingNotices[id]) {
    const mit = fs.readFileSync(path.join(root, "node_modules/zod/LICENSE"), "utf8");
    return mit.replace(/^Copyright [^\r\n]+/m, missingNotices[id]);
  }
  const license = fs.readdirSync(dir).find(name => /^license(?:\.md|\.txt)?$/i.test(name));
  if (!license) throw new Error("Missing license for " + id);
  return fs.readFileSync(path.join(dir, license), "utf8");
}

const notices = new Map();
for (const [name, input] of Object.entries(output.inputs)) {
  if (!input.bytesInOutput) continue;
  const packagePath = name.match(/^(.+?\/)?node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/)?.[0];
  if (!packagePath) continue;
  const dir = path.join(root, packagePath);
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  const id = pkg.name + "@" + pkg.version;
  if (!notices.has(id)) {
    notices.set(id, licenseText(dir, id).replaceAll("\r\n", "\n").replace(/[ \t]+$/gm, "").trim());
  }
}
emit("vendor/xiaohe-langgraph.LICENSE.txt", [...notices.keys()].sort()
  .map(id => id + "\n\n" + notices.get(id)).join("\n\n----------------------------------------\n\n") + "\n");
emit(file, result.outputFiles[0].text);
console.log("LangGraph", version, "bundled with", notices.size, "third-party notices");
