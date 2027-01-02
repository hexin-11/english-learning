// Run with node tests/pwa.browser.cjs and an installed Chrome. No account or backend required.
const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { chromium, devices } = require("playwright-core");

const root = path.resolve(__dirname, "..");
const prefix = "/english-learning/";
const mime = {
  ".html": "text/html", ".webmanifest": "application/manifest+json", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg"
};

// Reproduce a Pages subdirectory on loopback, where Chrome allows service workers.
function createSite() {
  let hits = 0;
  return http.createServer(async (req, res) => {
    const pathname = req.url.split("?")[0];
    if (req.method !== "GET" || !pathname.startsWith(prefix)) return res.writeHead(404).end();
    const file = pathname.slice(prefix.length) || "index.html";
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("X-Test-Hit", String(++hits));
    if (req.headers.cookie || req.headers.authorization) res.setHeader("X-Test-Private", "1");
    // Make these return 200 so an overbroad caching rule cannot pass due to a 404.
    if (file === "api/pwa-probe" || file === "js/uncached.js") return res.end("test");
    if (!["index.html", "sw.js", "manifest.webmanifest"].includes(file) &&
        !/^(?:js|css|data|assets|vendor)\/(?:[\w-]+\/)*[\w.-]+\.(?:m?js|css|png|svg|jpg)$/.test(file)) {
      return res.writeHead(404).end();
    }
    try {
      const full = await fs.realpath(path.join(root, file));
      if (path.relative(root, full).split(path.sep).join("/") !== file) return res.writeHead(404).end();
      const body = await fs.readFile(full);
      res.writeHead(200, { "Content-Type": mime[path.extname(file)] }).end(body);
    } catch { res.writeHead(404).end(); }
  });
}

async function checkManifest(page, site) {
  const url = await page.locator('link[rel="manifest"]').evaluate(link => link.href);
  assert.equal(url, site + "manifest.webmanifest");
  const response = await page.request.get(url);
  assert.equal(response.status(), 200);
  const manifest = await response.json();
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.scope, "./");
  assert.equal(manifest.display, "standalone");
  assert.ok(manifest.name && manifest.short_name);
  assert.equal(manifest.background_color, "#ffffff");
  // Check the actual encoded backgrounds, including the separate iOS icon.
  const tiles = await page.evaluate(async sources => {
    const urls = new Set([...sources, ...Array.from(document.querySelectorAll(
      'link[rel="apple-touch-icon"],link[rel="icon"]'), link => link.getAttribute("href"))]);
    return Promise.all(Array.from(urls, async src => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = img.naturalWidth;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const max = img.naturalWidth - 1;
      return [[0, 0], [max, 0], [max, max], [0, max]].every(([x, y]) =>
        ctx.getImageData(x, y, 1, 1).data.every(channel => channel === 255));
    }));
  }, manifest.icons.map(icon => icon.src));
  assert.deepEqual(tiles, [true, true, true, true]);
  for (const [size, purpose] of [[192, "any"], [512, "any"], [512, "maskable"]]) {
    const icon = manifest.icons.find(item => item.sizes === `${size}x${size}` &&
      (item.purpose || "any").split(" ").includes(purpose));
    assert.equal(icon?.type, "image/png", `missing ${size}px ${purpose} icon`);
    const src = new URL(icon.src, url).href;
    assert.ok(src.startsWith(site), src);
    const image = await page.request.get(src);
    assert.equal(image.status(), 200, src);
    const bytes = await image.body();
    assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", src);
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [size, size], src);
  }
}

async function checkWidth(page) {
  const overflow = await page.locator("html, #pwa-dialog[open]").evaluateAll(nodes =>
    nodes.filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.id || node.tagName));
  assert.deepEqual(overflow, [], `horizontal overflow at ${page.viewportSize().width}px`);
}

async function checkInstall(page, mobile) {
  const install = page.locator("#pwa-install");
  const steps = page.locator("#pwa-dialog[open] #pwa-steps li");
  await install.click();
  await steps.first().waitFor();
  assert.match(await steps.first().innerText(), mobile ? /Safari/ : /Chrome/);
  await checkWidth(page);
  await page.keyboard.press("Escape");
  await page.locator("#pwa-dialog").waitFor({ state: "hidden" });
  if (mobile) return;

  // The synthetic event checks the prompt flow without installing anything on the machine.
  await page.evaluate(() => {
    window.promptCount = 0;
    const event = new Event("beforeinstallprompt", { cancelable: true });
    event.prompt = async () => { window.promptCount++; };
    event.userChoice = Promise.resolve({ outcome: "dismissed" });
    window.dispatchEvent(event);
  });
  await install.click();
  assert.equal(await page.evaluate(() => window.promptCount), 0);
  await page.locator("#pwa-confirm").click();
  assert.equal(await page.evaluate(() => window.promptCount), 1);
  await steps.first().waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
  await install.waitFor({ state: "hidden" });
  await page.locator("#pwa-dialog").waitFor({ state: "hidden" });
}

async function checkCache(page, site, script) {
  const entries = await page.evaluate(async () => {
    const groups = await Promise.all((await caches.keys()).map(async name => (await caches.open(name)).matchAll()));
    return groups.flat().map(response => ({ url: response.url, private: response.headers.has("X-Test-Private") }));
  });
  assert.ok(entries.some(entry => entry.url === script), "missing installation script in offline cache");
  for (const entry of entries) {
    assert.ok(!entry.private, "cached a credentialed response for " + entry.url);
    assert.ok(entry.url.startsWith(site), entry.url);
    assert.doesNotMatch(entry.url.slice(site.length), /^(api\/|js\/uncached\.js)|[?&](code|token)=/);
  }
}

async function check(browser, site, mobile) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 375, height: 812 } : { width: 1280, height: 900 },
    isMobile: mobile, hasTouch: mobile, locale: "zh-CN",
    userAgent: mobile ? devices["iPhone 13"].userAgent : undefined
  });
  await context.addCookies([{ name: "pwa_test", value: "example", url: site }]);
  const origin = new URL(site).origin;
  await context.route("**/*", route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  // Exercise the manual instructions even on Chrome builds that offer native installation.
  await context.addInitScript(() => window.addEventListener("beforeinstallprompt", event => {
    if (!event.isTrusted) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true));
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("requestfailed", request => {
    if (request.url().startsWith(site) && ["script", "stylesheet"].includes(request.resourceType())) {
      errors.push("missing " + request.url());
    }
  });
  try {
    const firstLoad = await page.goto(site);
    assert.equal(firstLoad.headers()["x-test-private"], "1", "the test cookie should reach the site");
    await checkManifest(page, site);
    await page.waitForFunction(() => navigator.serviceWorker.controller?.state === "activated");
    assert.equal(await page.evaluate(() => navigator.serviceWorker.controller.scriptURL), site + "sw.js");
    assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.ready).scope), site);
    await checkWidth(page);
    await checkInstall(page, mobile);

    const script = await page.locator('script[src^="js/pwa.js"]').evaluate(node => node.src);
    const tokenUrl = new URL(script);
    tokenUrl.searchParams.set("token", "example");
    const probes = [
      ["api/pwa-probe"], ["js/uncached.js"], ["./?code=example"],
      [tokenUrl.href], [script, { Authorization: "Bearer example" }],
      [script, { Range: "bytes=0-3" }]
    ];
    const probe = () => page.evaluate(requests => Promise.all(requests.map(async ([url, headers]) => {
      try { return (await fetch(url, { headers })).ok; } catch { return false; }
    })), probes);
    const onlineHit = async () => (await page.reload()).headers()["x-test-hit"];
    const firstHit = await onlineHit();
    assert.ok(firstHit);
    assert.notEqual(await onlineHit(), firstHit, "online reload must fetch fresh HTML");
    assert.deepEqual(await probe(), probes.map(() => true), "all network probes should succeed online");
    await checkCache(page, site, script);

    // A new navigation avoids relying on the live DOM or a hash-only transition.
    await page.goto("about:blank");
    await context.setOffline(true);
    const callback = await context.newPage();
    await assert.rejects(callback.goto(site + "?code=example"), /net::ERR_/);
    await callback.close();
    const response = await page.goto(site);
    assert.ok(response.ok() && response.fromServiceWorker(), "offline launch should use the service worker");
    await page.locator("#home-title").waitFor();
    await page.locator("#pwa-notice").waitFor();
    await checkWidth(page);
    assert.deepEqual(await probe(), probes.map(() => false), "private and unlisted requests must bypass the cache");
    await page.locator('.main-nav [data-nav="flashcards"]').click();
    await page.locator("#flashcards-title").waitFor();
    assert.equal(page.url(), site + "#flashcards");
    await checkWidth(page);
    await page.goto(site + "?v=release1#lessons");
    await page.locator('[data-view="lessons"]').waitFor();
    // Observe the SDK retry on reconnection. Routing above aborts the request before it leaves Chrome.
    const retry = page.waitForRequest(request =>
      request.resourceType() === "script" && request.url().includes("/@supabase/supabase-js@"));
    await context.setOffline(false);
    await retry;
    await page.locator("#pwa-notice").waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
    console.log(`PWA installation, cache isolation, offline navigation and reconnect passed at ${page.viewportSize().width}px.`);
  } finally { await context.close(); }
}

(async () => {
  const server = createSite();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const site = `http://127.0.0.1:${server.address().port}${prefix}`;
  try {
    const browser = await chromium.launch({
      channel: "chrome", headless: true,
      args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]
    });
    try { await check(browser, site, false); await check(browser, site, true); }
    finally { await browser.close(); }
  } finally { server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
