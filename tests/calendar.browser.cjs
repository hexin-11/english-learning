// Optional headless check. Playwright and Chrome are provided by the developer runtime.
const { chromium } = require("playwright-core");
const path = require("node:path");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const origin = "https://calendar.test";
const data = {
  id: "kr-city", region: "KR", scope: "city", label: "韩国 · 首尔", labelEn: "Seoul",
  source: "https://ielts.org/", live: true, computer: ["2027-03-22"], paper: [], asOf: "2027-03-10"
};
async function run(browser, width) {
  const mobile = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: 920 }, timezoneId: "America/Los_Angeles",
    isMobile: mobile, hasTouch: mobile, serviceWorkers: "block"
  });
  let offline = false;
  const requests = [];
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/ielts-dates") {
      requests.push(url.search);
      if (offline) return route.abort();
      return route.fulfill({ json: { ...data, computer: ["2027-03-14"], paper: ["2027-03-14", "2027-03-18"] },
        headers: { "access-control-allow-origin": "*" } });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/data/ielts-dates.js") return route.fulfill({
      contentType: "text/javascript", body: "window.IELTSDates=" + JSON.stringify({ locations: [data] })
    });
    return route.fulfill({ path: path.join(root, url.pathname.slice(1) || "index.html") });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  page.setDefaultTimeout(5000);
  const el = id => page.locator("#cal-" + id);
  const day = value => el("days").locator('[data-date="' + value + '"]');
  const click = locator => mobile ? locator.tap() : locator.click();
  const calendar = page.locator("#study-calendar");
  await page.clock.setFixedTime(new Date("2027-03-13T23:45:00-08:00"));
  await page.goto(origin);
  await page.addStyleTag({ content: "html{scroll-behavior:auto!important}" });
  await calendar.scrollIntoViewIfNeeded();
  assert.equal(await el("days").locator('[aria-current="date"]').getAttribute("data-date"), "2027-03-13");
  assert.equal(requests.length, 0);
  await el("location").selectOption(data.id);
  await day("2027-03-14").locator(".cal-paper").waitFor();
  assert.equal(await day("2027-03-14").locator(".cal-computer").count(), 1);
  await click(day("2027-03-14"));
  await click(el("agenda").getByText("加入倒计时").first());
  assert.equal(await el("counts").locator("b").first().textContent(), "1天");
  await click(day("2027-03-15"));
  await click(el("day-add"));
  await el("name").fill("模拟考试");
  await click(el("form").locator('[type="submit"]'));
  assert.equal(await el("counts").locator("b").last().textContent(), "2天");
  await click(el("agenda").getByText("编辑"));
  await el("name").fill("口语模考");
  await el("date").fill("2027-03-21");
  await click(el("form").locator('[type="submit"]'));
  assert.equal(await el("counts").locator("b").last().textContent(), "8天");
  assert.match(await day("2027-03-21").textContent(), /口语模考/);
  assert.ok(await calendar.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  if (process.env.CALENDAR_PREVIEW) {
    await calendar.screenshot({ path: path.join(process.env.CALENDAR_PREVIEW, "calendar-" + width + ".png") });
  }
  if (!mobile) {
    await day("2027-03-21").press("ArrowRight");
    assert.equal(await day("2027-03-22").getAttribute("aria-pressed"), "true");
  }
  await click(el("next"));
  assert.match(await el("month").textContent(), /4月/);
  await click(el("prev"));
  await click(el("today"));
  await click(el("counts").locator("button").last());
  page.once("dialog", d => d.accept());
  await click(el("agenda").getByText("编辑"));
  await click(el("delete"));
  assert.equal(await el("counts").locator("button").count(), 1);
  offline = true;
  await page.reload();
  await el("coverage").getByText(/暂时无法更新/).waitFor();
  assert.equal(await el("location").inputValue(), data.id);
  assert.equal(await day("2027-03-22").locator(".cal-computer").count(), 1);
  assert.equal(await el("counts").locator("button").count(), 1);
  await page.clock.setFixedTime(new Date("2027-03-14T01:00:00-08:00"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  assert.equal(await el("counts").locator("b").first().textContent(), "今天");
  assert.equal(requests.every(url => url === "?location=kr-city"), true);
  assert.deepEqual(errors, []);
  await context.close();
  console.log("Calendar UI tested at " + width + "px.");
}
(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try { for (const width of [1280, 390, 320]) await run(browser, width); }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
