// Real markup, catalogues and calendar logic. No account, registration or external requests.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright-core");
const directory = require("../data/ielts-directory.js");
const root = path.resolve(__dirname, "..");
const origin = "https://calendar-venues.test";
const files = new Set(["index.html", "css/style.css", "css/calendar.css", "js/calendar-store.js", "js/calendar.js",
  ...["dates", "idp", "british-council", "mainland", "directory"].map(id => "data/ielts-" + id + ".js")]);

async function test(browser, width) {
  const mobile = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: 844 }, timezoneId: "Asia/Seoul", locale: "zh-CN",
    isMobile: mobile, hasTouch: mobile, serviceWorkers: "block"
  });
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    const file = url.pathname.slice(1) || "index.html";
    if (url.origin !== origin || !files.has(file)) return route.abort();
    return route.fulfill({ path: path.join(root, file) });
  });
  await context.addInitScript(() => {
    window.APP_CONFIG = { agentApiBase: location.origin };
    window.calls = [];
    window.fetch = async (target, options) => {
      const url = new URL(target);
      const id = url.searchParams.get("location");
      window.calls.push([url.href, options.credentials]);
      if (!navigator.onLine) throw new TypeError("Offline");
      const data = { id, asOf: "2027-01-02", checkedAt: "2027-01-02", computer: ["2027-01-03"], paper: [] };
      if (id === "cn-suzhou-idp-wujiang") { data.computer = []; data.stale = true; }
      if (id === "cn") {
        data.computer = window.IELTSDirectory.byId.get(id).computer;
        data.bulletin = { start: "2027-01", end: "2027-03", url: "https://www.chinaielts.org/press-office/jan-to-march-ielts-seats" };
      }
      if (id === "kr-seoul-gangnam-idp") {
        // Intentionally ignore abort. A late valid result must not replace the new venue.
        await new Promise(resolve => { window.releaseOld = resolve; });
        data.computer = ["2027-01-28"];
      }
      if (id === "kr-seoul-gangbuk-idp") {
        data.computer = ["2027-01-24"];
        data.paper = ["2027-01-24", "2027-01-25"];
      }
      return Response.json(data);
    };
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(4000);
  await page.clock.setFixedTime(new Date("2027-01-02T12:00:00+09:00"));
  await page.goto(origin);
  const el = name => page.locator("#cal-" + name);
  const mark = (date, type = "computer") => el("days").locator('[data-date="2027-01-' + date + '"] .cal-' + type);
  const select = (field, value) => el(field).selectOption(value);
  const click = field => mobile ? el(field).tap() : el(field).click();
  const status = async (state, label) => {
    await page.locator('#cal-state[data-state="' + state + '"]').waitFor();
    assert.match(await el("state").innerText(), label);
  };
  async function checkBooking(id) {
    const venue = directory.byId.get(id);
    const link = el("booking").locator("a");
    assert.equal(await link.count(), 1);
    assert.ok(await link.isVisible());
    assert.equal(await link.getAttribute("href"), venue.bookingUrl);
    assert.equal(await link.getAttribute("target"), "_blank");
    assert.match(await link.getAttribute("rel"), /noopener/);
    assert.match(await link.innerText(), venue.provider === "bc" ? /BC/ : /IDP/);
    assert.ok(await page.locator("#study-calendar").evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  }
  assert.ok(await el("state").isHidden());
  assert.ok(await el("venue").isDisabled());
  await select("region", "CN");
  assert.equal(await el("location").inputValue(), "cn");
  assert.equal(await el("location").locator('[value="kr-seoul"]').count(), 0);
  await status("published", /已公布.*25/);
  assert.equal(await el("booking").locator("a").count(), 2);
  for (let i = 0; i < 3; i++) await click("next");
  await status("unpublished", /尚未公布/);
  await click("today");
  await select("location", "cn-suzhou");
  assert.equal(await el("booking").locator("a").count(), 2);
  await select("venue", "cn-suzhou-xjtlu");
  await status("published", /已公布.*25/);
  await checkBooking("cn-suzhou-xjtlu");
  assert.equal(await mark("05").count(), 1);
  await select("venue", "cn-suzhou-idp-wuzhong");
  await status("published", /已公布.*1个考试日/);
  assert.equal(await mark("05").count(), 0);
  assert.equal(await mark("03").count(), 1);
  assert.equal(await el("source").getAttribute("href"), "https://www.idpielts.cn/test-dates/");
  await select("venue", "cn-suzhou-idp-wujiang");
  await status("unsynced", /数据未同步/);
  assert.equal(await el("days").locator(".cal-computer").count(), 0);
  await checkBooking("cn-suzhou-idp-wujiang");
  await click("nearest");
  assert.equal(await el("location").inputValue(), "cn");
  assert.ok(await el("venue").isDisabled());

  await select("region", "KR");
  await select("location", "kr-seoul");
  assert.equal(await el("booking").locator("a").count(), 2);
  assert.equal(await el("venue").locator("optgroup").count(), 2);
  assert.equal(await el("venue").locator('[value="cn-suzhou-xjtlu"]').count(), 0);
  await select("venue", "kr-seoul-bc-city-hall");
  await status("unsynced", /数据未同步/);
  await checkBooking("kr-seoul-bc-city-hall");
  await select("venue", "kr-seoul-gangnam-idp");
  await status("loading", /正在更新/);
  await select("venue", "kr-seoul-gangbuk-idp");
  await status("published", /已公布.*2/);
  await page.evaluate(() => {
    window.releaseOld();
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  assert.equal(await mark("28").count(), 0);
  assert.equal(await mark("24").count(), 1);
  assert.equal(await mark("24", "paper").count(), 1);
  await checkBooking("kr-seoul-gangbuk-idp");
  const requests = await page.evaluate(() => window.calls);
  assert.ok(requests.length >= 3);
  for (const [url, credentials] of requests) {
    assert.equal(credentials, "omit");
    assert.match(url, /^https:\/\/calendar-venues\.test\/api\/ielts-dates\?location=[a-z0-9-]+$/);
  }

  // Keep the local app available, but make schedule updates fail on a fresh page.
  await context.setOffline(true);
  await page.reload();
  await status("unsynced", /数据未同步/);
  assert.equal(await el("region").inputValue(), "KR");
  assert.equal(await el("location").inputValue(), "kr-seoul");
  assert.equal(await el("venue").inputValue(), "kr-seoul-gangbuk-idp");
  assert.match(await el("coverage").innerText(), /暂时无法更新/);
  assert.ok(await el("days").locator(".cal-computer").count() > 0);
  await context.setOffline(false);
  await status("published", /已公布.*2/);
  assert.equal(await mark("25", "paper").count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
  console.log("Calendar venue filters, states, official booking links, stale requests and offline recovery passed at " + width + "px.");
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
  try { for (const width of [1280, 390, 320]) await test(browser, width); }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
