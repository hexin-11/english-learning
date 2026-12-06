const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "agent.js"), "utf8");
const originalUrl = "https://www.bbc.co.uk/learningenglish/test_a_b?part=one_two_three";
const window = {
  APP_CONFIG: { agentApiBase: "https://worker.test" },
  localStorage: { getItem: () => null },
  setTimeout,
  clearTimeout
};
let request;
const sandbox = {
  window,
  document: { readyState: "loading", addEventListener() {}, createElement: () => ({}) },
  AbortController,
  async fetch(url, options) {
    request = { url, body: JSON.parse(options.body) };
    return { ok: true, json: async () => ({ results: [{ title: "BBC Learning English", snippet: "Free English lessons.", url: originalUrl }] }) };
  }
};
const instrumentedSource = source.replace(/\}\)\(\);\s*$/, `
  Object.assign(window, { parseWebSearch, requestWebSearch, cleanAssistantText, renderAssistantContent });
})();`);
vm.runInNewContext(instrumentedSource, sandbox, { filename: "agent.js" });

(async () => {
  const command = window.parseWebSearch("联网搜索：BBC Learning English");
  assert.equal(command.provider, "mwmbl");
  assert.equal(command.query, "BBC Learning English");
  assert.equal(window.parseWebSearch("百度搜索：雅思口语练习").provider, "baidu");
  assert.equal(window.parseWebSearch("搜索我的英语课程"), null);

  const reply = await window.requestWebSearch(command);
  assert.deepEqual(request, { url: "https://worker.test/api/web-search", body: { provider: "mwmbl", query: "BBC Learning English" } });
  assert.match(reply, /Free English lessons\./);

  const rendered = [];
  const body = { replaceChildren() {}, append: (item) => rendered.push(item) };
  const unsafeText = "javascript:alert(1)";
  window.renderAssistantContent(body, window.cleanAssistantText(`${reply}\n${unsafeText}`));
  assert.deepEqual(rendered.filter((item) => typeof item !== "string"), [{
    href: originalUrl,
    target: "_blank",
    rel: "noopener noreferrer",
    textContent: originalUrl
  }]);
  assert.equal(rendered.at(-1), `\n${unsafeText}`);
  console.log("Agent web search tests passed.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
