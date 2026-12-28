"use strict";
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");
const { runBrowserTask } = require("../server/ielts-browser.js");
const { locations } = require("../data/ielts-dates.js");

const academic = { action: "read", page: "academic" };
const resource = { action: "resource", setId: "l01", kind: "pdf" };
const dates = { action: "dates", location: "jp-tokyo", month: "2027-01" };

async function offline(protocol) {
  const { validBrowserRequest: request, validBrowserResult: result, browserTarget, publicBrowserLink } = protocol;
  assert.ok(!request({ action: "check" }));
  assert.ok(request({ action: "check" }, true));
  for (const body of [null, [], {}, { action: "run" }, { ...academic, page: "__proto__" },
    { ...academic, page: "https://ielts.org" }, { ...academic, script: "run" },
    { ...resource, path: "test.pdf" }, { ...resource, kind: "stream" },
    { ...resource, setId: "local-1" }, { ...resource, setId: "a01", kind: "audio" },
    { ...dates, month: "2027-13" }, { ...dates, location: "not-a-location" }]) {
    assert.ok(!request(body, true));
    await assert.rejects(runBrowserTask(body), /INVALID_BROWSER_REQUEST/);
  }
  const valid = { ...resource, provider: "playwright", ...browserTarget(resource) };
  assert.ok(result(resource, valid));
  assert.ok(!result(resource, { ...valid, url: "https://example.org/file.pdf" }));
  assert.ok(!result(resource, { ...valid, html: "not allowed" }));
  for (const url of ["https://ielts.org.example.org/cdn/file.pdf", "javascript:alert(1)",
    "https://ielts.org/sign-in", "https://ielts.org/cdn/file.pdf?test",
    "https://assets.ctfassets.net/other/fake.pdf"]) assert.ok(!publicBrowserLink(url));
  for (const p of require("../data/ielts-practice.js")) {
    for (const kind of ["pdf", "answers", "audio"]) {
      const body = { ...resource, setId: p.id, kind };
      if (kind === "audio" && !p.audio) { assert.ok(!request(body)); continue; }
      const target = browserTarget(body);
      assert.ok(publicBrowserLink(target.url));
      assert.ok(result(body, { provider: "playwright", ...body, ...target }));
    }
  }
  const native = chromium.launch;
  let launches = 0, closes = 0, mode = "normal";
  chromium.launch = async options => {
    launches++;
    assert.ok(options.headless && options.chromiumSandbox && options.channel === "chrome");
    assert.ok(!("TUTOR_RELAY_SECRET" in options.env));
    return {
      async close() { closes++; },
      async newContext(config) {
        assert.equal(config.javaScriptEnabled, false);
        assert.equal(config.acceptDownloads, false);
        assert.equal(config.serviceWorkers, "block");
        assert.equal(config.storageState, undefined);
        const page = {
          url: () => page.href || "about:blank", title: async () => "Official IELTS",
          locator: selector => ({
            count: async () => mode === "login" ? 1 : 0,
            first: () => ({ evaluate: async () => ({
              text: "Reading samples. https://example.org/ad", links: [
                { title: "Sample", url: valid.url }, { title: "Duplicate", url: valid.url },
                { title: "Other", url: "https://example.org/outside" }
              ]
            }) }),
            evaluateAll: async () => {
              assert.ok(selector.includes("ld+json"));
              const item = { "@type": "EducationEvent", eventStatus: "https://schema.org/EventScheduled",
                name: "IELTS Academic", startDate: "2027-01-03", organizer: { url: page.href },
                offers: { url: "https://example.org?testCategory=IELTS&testModule=AC&testDeliveryFormat=CD" } };
              return '<script type="application/ld+json">' + JSON.stringify({
                "@type": "ItemList", itemListElement: [{ item }, { item: { ...item, startDate: "2027-02-02" } }]
              }) + "</script>";
            }
          }),
          async goto(url) {
            page.href = url;
            const base = { frameId: "main", resourceType: "Document", requestId: "1", request: { method: "GET", url } };
            const response = { ...base, responseStatusCode: mode === "redirect" ? 302 : 200,
              responseHeaders: [{ name: "Content-Type", value: "text/html" }] };
            await page.handler({ ...base, requestId: "2", resourceType: "Image" });
            await page.handler({ ...base, requestId: "3", request: { method: "GET", url: "https://example.org" } });
            await page.handler(base);
            await page.handler(response);
            if (!page.delivered) throw Error("Rejected");
          }
        };
        return {
          setDefaultTimeout() {}, newPage: async () => page,
          newCDPSession: async () => ({
            on(name, fn) { assert.equal(name, "Fetch.requestPaused"); page.handler = fn; },
            async send(method, params) {
              if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main" } } };
              if (method === "Fetch.continueRequest") assert.equal(params.requestId, "1");
              if (method === "Fetch.takeResponseBodyAsStream") return { stream: "test" };
              if (method === "IO.read") return { eof: true, data: mode === "oversize" ? "x".repeat(2_100_000) : "<main>sample</main>" };
              if (method === "Fetch.fulfillRequest") {
                assert.match(JSON.stringify(params.responseHeaders), /default-src 'none'/);
                page.delivered = true;
              }
            }
          }),
          request: { head: async (url, init) => {
            assert.equal(init.maxRedirects, 0);
            return { url: () => url, status: () => 200, dispose() {},
              headers: () => ({ "content-type": mode === "badFile" ? "text/html" : "application/pdf" }) };
          } }
        };
      }
    };
  };
  try {
    const read = await runBrowserTask(academic);
    assert.equal(read.links.length, 1);
    assert.ok(!read.text.includes("example.org"));
    assert.deepEqual(await runBrowserTask(resource), valid);
    const live = await runBrowserTask(dates);
    assert.deepEqual(live.computer, ["2027-01-03"]);
    assert.equal(live.stale, false);
    assert.ok(!result(dates, { ...live, computer: ["2027-02-01"] }));
    const beijing = await runBrowserTask({ ...dates, location: "cn-beijing" });
    assert.ok(beijing.stale);
    assert.deepEqual(beijing.computer, locations.find(row => row.id === "cn-beijing").computer.filter(d => d.startsWith(dates.month)));
    for (mode of ["oversize", "redirect", "login"]) await assert.rejects(runBrowserTask(academic), /BROWSER_UNAVAILABLE/);
    const fallback = await runBrowserTask(dates);
    assert.equal(fallback.stale, true);
    mode = "badFile";
    await assert.rejects(runBrowserTask(resource), /BROWSER_UNAVAILABLE/);
    await assert.rejects(runBrowserTask(academic, { signal: AbortSignal.abort() }), /abort/i);
    assert.equal(launches, closes);
  } finally { chromium.launch = native; }
  console.log("IELTS Playwright protocol, isolation, file checks, redirects, date scope and cleanup passed.");
}

async function main() {
  const protocol = await import("../worker/src/browser-protocol.mjs");
  await offline(protocol);
  if (process.argv.includes("--live")) {
    for (const body of [{ action: "check" }, academic, resource, { ...resource, kind: "audio" },
      { action: "dates", location: "jp-tokyo" }]) {
      const value = await runBrowserTask(body);
      assert.ok(protocol.validBrowserResult(body, value));
      if (body.action === "read") assert.ok(value.links.length);
      if (body.action === "dates") assert.ok(!value.stale && value.computer.length);
      console.log("Live Chrome check passed", body.kind || body.action);
    }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
