import assert from "node:assert/strict";
import { searchPublicWeb } from "../worker/src/web-search.mjs";

const bbcUrl = "https://www.bbc.co.uk/learningenglish/";
const mwmbl = await searchPublicWeb(" BBC Learning English ", {
  async fetchImpl(url, options) {
    assert.equal(url.origin + url.pathname, "https://api.mwmbl.org/api/v2/search/");
    assert.equal(url.searchParams.get("q"), "BBC Learning English");
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.redirect, "manual");
    return Response.json({ results: [
      { url: bbcUrl, title: "BBC Learning English", content: "Free\nEnglish lessons" },
      { url: bbcUrl, title: "Duplicate" },
      { url: "javascript:alert(1)", title: "Unsafe link" },
      ...Array.from({ length: 8 }, (_, index) => ({ url: `https://example.com/${index}`, title: "Other result" }))
    ] });
  }
});
assert.equal(mwmbl.provider, "mwmbl");
assert.equal(mwmbl.results.length, 5);
assert.deepEqual(mwmbl.results[0], { url: bbcUrl, title: "BBC Learning English", snippet: "Free English lessons" });
assert.equal(mwmbl.results[1].url, "https://example.com/0");

const baidu = await searchPublicWeb("雅思口语练习", {
  provider: "baidu",
  baiduApiKey: "fixture-key",
  async fetchImpl(url, options) {
    assert.equal(url.href, "https://qianfan.baidubce.com/v2/ai_search/web_search");
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "manual");
    assert.equal(options.headers.Authorization, "Bearer fixture-key");
    assert.deepEqual(JSON.parse(options.body), {
      messages: [{ role: "user", content: "雅思口语练习" }],
      search_source: "baidu_search_v2",
      resource_type_filter: [{ type: "web", top_k: 5 }]
    });
    return Response.json({ references: [{ url: "https://example.com/ielts", title: "雅思口语", snippet: "练习摘要" }] });
  }
});
assert.deepEqual(baidu, { provider: "baidu", results: [{ url: "https://example.com/ielts", title: "雅思口语", snippet: "练习摘要" }] });

await assert.rejects(searchPublicWeb("", { fetchImpl: assert.fail }), { code: "INVALID_SEARCH_QUERY", status: 400 });
await assert.rejects(searchPublicWeb("BBC", { provider: "invalid", fetchImpl: assert.fail }), { code: "INVALID_SEARCH_PROVIDER", status: 400 });
await assert.rejects(searchPublicWeb("BBC", { provider: "baidu", fetchImpl: assert.fail }), { code: "BAIDU_NOT_CONFIGURED", status: 503 });
await assert.rejects(searchPublicWeb("BBC", { fetchImpl: async () => new Response(null, { status: 429 }) }), { code: "SEARCH_RATE_LIMITED", status: 429 });
await assert.rejects(searchPublicWeb("BBC", { fetchImpl: async () => Response.redirect("https://example.com/") }), { code: "SEARCH_UNAVAILABLE", status: 502 });
await assert.rejects(searchPublicWeb("BBC", { fetchImpl: async () => new Response("invalid json") }), { code: "SEARCH_UNAVAILABLE", status: 502 });

console.log("Web search provider tests passed.");
