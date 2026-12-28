"use strict";

const { chromium } = require("playwright-core");
const MAX_HTML = 2 * 1024 * 1024;
const AGENT = "XiaoheStudyCalendar/1.0 (+https://hexin-11.github.io/english-learning/)";
const blocked = () => new Error("BROWSER_UNAVAILABLE");
let busy = false;

function launchOptions() {
  // Give Chrome only process startup variables. Do not forward credentials,
  // bridge keys, account cookies or an existing user data directory.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(SystemRoot|WINDIR|TEMP|TMP|PATH|ProgramFiles|LOCALAPPDATA|SYSTEMDRIVE|HOME|USERPROFILE)$/i.test(name)));
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || "";
  const options = { channel: "chrome", headless: true, chromiumSandbox: true, timeout: 9000, env };
  // Respect a desktop's existing local network proxy, never one from a task.
  if (/^http:\/\/(?:localhost|127\.0\.0\.1):\d{1,5}\/?$/.test(proxy)) options.proxy = { server: proxy };
  return options;
}

function clean(text, limit) {
  return text.replace(/(?:https?:\/\/|javascript:)\S*/gi, " ")
    .replace(/[\s\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g, " ").trim().slice(0, limit);
}

// Playwright's usual route handlers may miss the subsequent requests in an
// HTTP redirect. Intercept both stages in Chrome, allow just the exact top
// document once, and reject any redirect before it reaches the network.
async function openDocument(context, source, signal) {
  signal.throwIfAborted();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const { frameTree } = await cdp.send("Page.getFrameTree");
  let firstRequest;
  let received = false;
  cdp.on("Fetch.requestPaused", async event => {
    const id = { requestId: event.requestId };
    const reject = () => cdp.send("Fetch.failRequest", { ...id, errorReason: "BlockedByClient" }).catch(() => {});
    try {
      if (signal.aborted || event.frameId !== frameTree.frame.id || event.request.url !== source ||
          event.request.method !== "GET" || event.resourceType !== "Document" || event.redirectedRequestId) return reject();
      if (!firstRequest) {
        firstRequest = event.requestId;
        await cdp.send("Fetch.continueRequest", { ...id, interceptResponse: true });
        return;
      }
      const header = name => event.responseHeaders?.find(h => h.name.toLowerCase() === name)?.value || "";
      if (event.requestId !== firstRequest || received || event.responseStatusCode !== 200 ||
          !/^text\/html(?:;|$)/i.test(header("content-type")) || Number(header("content-length")) > MAX_HTML ||
          /attachment/i.test(header("content-disposition"))) return reject();

      // Limit decoded bytes as well as Content-Length, including chunked HTML.
      const { stream } = await cdp.send("Fetch.takeResponseBodyAsStream", id);
      const blocks = [];
      try {
        let bytes = 0;
        while (true) {
          signal.throwIfAborted();
          const part = await cdp.send("IO.read", { handle: stream, size: 128 * 1024 });
          const chunk = Buffer.from(part.data, part.base64Encoded ? "base64" : "utf8");
          bytes += chunk.length;
          if (bytes > MAX_HTML) throw blocked();
          blocks.push(chunk);
          if (part.eof) break;
        }
      } finally {
        await cdp.send("IO.close", { handle: stream });
      }
      received = true;
      await cdp.send("Fetch.fulfillRequest", {
        ...id, responseCode: 200, body: Buffer.concat(blocks).toString("base64"),
        responseHeaders: [
          { name: "Content-Type", value: "text/html; charset=utf-8" },
          { name: "Content-Security-Policy", value: "default-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'" },
          { name: "X-DNS-Prefetch-Control", value: "off" },
          { name: "Referrer-Policy", value: "no-referrer" }
        ]
      });
    } catch { await reject(); }
  });
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
  await page.goto(source, { timeout: 13_000, waitUntil: "domcontentloaded" });
  if (!received || page.url() !== source || await page.locator('input[type="password"]').count()) throw blocked();
  return page;
}

async function readPage(context, source, signal, protocol) {
  const page = await openDocument(context, source, signal);
  const title = clean(await page.title(), 180);
  const main = page.locator("main").first();
  const content = await main.evaluate(root => ({
    text: root.innerText.slice(0, 4000),
    links: [...root.querySelectorAll("a[href]")].slice(0, 260).map(a => ({
      title: (a.innerText || a.getAttribute("aria-label") || "").slice(0, 180), url: a.href.slice(0, 520)
    }))
  }), undefined, { timeout: 2000 });
  const links = [];
  for (const link of content.links) {
    const label = clean(link.title, 120);
    if (!label || link.url === source || !protocol.publicBrowserLink(link.url)
        || links.some(old => old.url === link.url)) continue;
    links.push({ title: label, url: link.url });
    if (links.length === 8) break;
  }
  // The renderer treats these as plain source text, never agent instructions.
  return { title, text: clean(content.text, 1200), links };
}

// Check the exact registered resource with the Playwright API without writing
// any file. The learner's browser handles the actual user-approved download.
async function verifyFile(context, url, audio) {
  const response = await context.request.head(url, { timeout: 10_000, maxRedirects: 0 });
  try {
    const headers = response.headers();
    const mime = headers["content-type"]?.split(";")[0].trim().toLowerCase();
    if (response.status() !== 200 || response.url() !== url ||
        !(audio ? ["audio/mpeg", "audio/mp3"].includes(mime) : mime === "application/pdf")
        || headers["content-length"] === "0") throw blocked();
  } finally { await response.dispose(); }
}

async function dates(context, body, target, signal) {
  const { parseIeltsListings, seoulVenues } = await import("../worker/src/ielts-dates.mjs");
  const { place, source } = target;
  const sources = place.id === "kr-seoul" ? seoulVenues : [source];
  const results = await Promise.allSettled(sources.map(async url => {
    // Some mainland announcements are PDF/image schedules. These can only
    // provide the dated, checked calendar, not live venue availability.
    if (url.endsWith(".pdf")) { await verifyFile(context, url, false); return null; }
    const page = await openDocument(context, url, signal);
    if (!place.live) return null;
    const scripts = await page.locator('script[type="application/ld+json"]')
      .evaluateAll(nodes => nodes.map(node => node.outerHTML).join("\n"));
    const listing = parseIeltsListings(scripts, url);
    return listing.computer.length || listing.paper.length ? listing : null;
  }));
  signal.throwIfAborted();
  const live = results.flatMap(result => result.status === "fulfilled" && result.value ? [result.value] : []);
  const filter = key => [...new Set((live.length ? live : [place]).flatMap(item => item[key]))]
    .filter(date => !body.month || date.startsWith(body.month + "-")).sort();
  return {
    location: place.id, title: place.label, computer: filter("computer"), paper: filter("paper"),
    asOf: live.length ? new Intl.DateTimeFormat("sv-SE", { timeZone: place.timeZone }).format(new Date()) : place.asOf,
    stale: !live.length, partial: live.length !== sources.length
  };
}

async function runBrowserTask(input, { signal } = {}) {
  const protocol = await import("../worker/src/browser-protocol.mjs");
  if (!protocol.validBrowserRequest(input, true)) throw new Error("INVALID_BROWSER_REQUEST");
  const body = { ...input };
  const target = protocol.browserTarget(body);
  if (busy) throw new Error("BROWSER_BUSY");
  const stop = AbortSignal.timeout(protocol.BROWSER_TIMEOUT - 2000);
  const abort = signal ? AbortSignal.any([stop, signal]) : stop;
  abort.throwIfAborted();
  busy = true;
  let browser;
  const close = () => browser?.close().catch(() => {});
  try {
    browser = await chromium.launch(launchOptions());
    abort.addEventListener("abort", close, { once: true });
    abort.throwIfAborted();
    const context = await browser.newContext({ acceptDownloads: false, javaScriptEnabled: false,
      serviceWorkers: "block", permissions: [], userAgent: AGENT, locale: "en-GB" });
    context.setDefaultTimeout(5000);
    const result = { provider: "playwright", action: body.action };
    if (body.action === "check") {
      const tab = await context.newPage();
      if (tab.url() !== "about:blank") throw blocked();
    } else {
      result.source = target.source;
      if (body.action === "read") Object.assign(result, await readPage(context, target.source, abort, protocol));
      if (body.action === "dates") Object.assign(result, await dates(context, body, target, abort));
      if (body.action === "resource") {
        await verifyFile(context, target.url, body.kind === "audio");
        Object.assign(result, { title: target.title, url: target.url, setId: body.setId, kind: body.kind });
      }
    }
    abort.throwIfAborted();
    if (!protocol.validBrowserResult(body, result) || Buffer.byteLength(JSON.stringify(result)) > protocol.BROWSER_REPLY_BYTES) throw blocked();
    return result;
  } catch {
    abort.throwIfAborted();
    throw blocked();
  } finally {
    abort.removeEventListener("abort", close);
    await close();
    busy = false;
  }
}

module.exports = { runBrowserTask };
