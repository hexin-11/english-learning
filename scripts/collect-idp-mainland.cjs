"use strict";

// Read public, rendered IDP cards only. No login, booking or private endpoints.
// Usage: node scripts/collect-idp-mainland.cjs tmp/ielts-idp-china.json [90]
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { venues } = require("../data/ielts-mainland.js");

const official = "https://www.idpielts.cn/test-dates/";
const zone = "Asia/Shanghai";
const chinaDay = () => new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(new Date());
const month = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const week = "Sun Mon Tue Wed Thu Fri Sat".split(" ");
const oneDay = 86400000;
const maxPages = 300;
const dayAt = (start, offset) => new Date(Date.parse(start) + offset * oneDay).toISOString().slice(0, 10);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function venueMap() {
  const keys = new Map();
  for (const venue of venues.filter(v => v.provider === "idp" && v.id.startsWith("cn-"))) {
    const label = venue.label.replace(/\s+/g, "");
    const labels = [label];
    if (venue.id === "cn-zhengzhou-idp-zhengdong") labels.push("IDP雅思郑州郑东新区考点");
    else if (!/(区|大学|南大|崖州湾)考点$/.test(label)) labels.push(label.replace(/考点$/, "区考点"));
    for (const text of labels) {
      if (keys.has(text)) throw new Error("Duplicate IDP centre name " + text);
      keys.set(text, venue.id);
    }
  }
  return keys;
}
const registry = venueMap();

function parseCard(text, start, until) {
  // Wide screens render the clock after the centre name. Phones put it first.
  const plain = text.replace(/\s+/g, " ").trim().replace(
    /^([A-Za-z]{3})\s+(\d{1,2})\s+([A-Za-z]{3})\s+(IELTS on Computer Academic\s+IDP\s*雅思.{2,40}?考点)\s+(\d{1,2}:\d{2}\s*[AP]M)/u,
    "$2 $1, $3 $5 $4");
  const found = /^(\d{1,2})\s+([A-Za-z]{3})\s*,\s*([A-Za-z]{3})\s+(\d{1,2}:\d{2}\s*[AP]M)\s+IELTS on Computer Academic\s+(IDP\s*雅思.{2,40}?考点)(?:\s|$)/u.exec(plain);
  if (!found) throw new Error("Not an IDP Academic computer card: " + plain.slice(0, 125));
  const [, day, mon, weekday, time, venue] = found;
  const key = venue.replace(/\s+/g, "");
  const id = registry.get(key);
  if (!id) throw new Error("Unmapped IDP venue " + venue);
  if (!/^(?:0?[1-9]|1[0-2]):[0-5]\d\s*[AP]M$/.test(time)) throw new Error("Malformed test time");
  const mm = month.indexOf(mon);
  const matches = [];
  for (let year = Number(start.slice(0, 4)); year <= Number(until.slice(0, 4)); year++) {
    const date = new Date(Date.UTC(year, mm, Number(day)));
    const iso = date.toISOString().slice(0, 10);
    if (mm >= 0 && date.getUTCMonth() === mm && week[date.getUTCDay()] === weekday &&
        iso >= start && iso <= until) matches.push(iso);
  }
  if (matches.length !== 1) throw new Error("Date outside selected range or wrong weekday: " + found[0]);
  return { id, venue: key, date: matches[0], time: time.replace(/\s/g, "") };
}

function summarize(rows, total, asOf, until) {
  if (!total || total !== rows.length) throw new Error("Incomplete IDP result " + rows.length + "/" + total);
  const grouped = new Map();
  for (const row of rows) {
    if (!row.id) throw new Error("Unmapped venue");
    if (!grouped.has(row.id)) grouped.set(row.id, new Set());
    grouped.get(row.id).add(row.date);
  }
  if (!grouped.size) throw new Error("No mapped IDP centres");
  return { asOf, until, venues: Object.fromEntries([...grouped.keys()].sort().map(id => [id, [...grouped.get(id)].sort()])) };
}
async function selectOption(page, label, option) {
  const control = page.locator(".filter-item:visible").filter({ has: page.getByText(label, { exact: true }) }).first();
  await control.locator(".el-select").click();
  await page.getByRole("option", { name: option, exact: true }).click();
  await control.locator(".el-select").getByText(option, { exact: true }).waitFor({ state: "visible" });
}
async function readPage(page) {
  const title = await page.locator(".sort-title:visible").innerText();
  const count = Number(title.replace(/\s/g, "").match(/有([\d,]+)场考试数据/)?.[1]?.replaceAll(",", ""));
  const current = Number(await page.locator(".sort-pagination .el-pager .is-active:visible").innerText());
  const list = page.locator(".sort-wrapper:visible").locator("..");
  const raw = await list.innerText();
  const cards = raw.split(/(?=^[A-Za-z]{3}\s+\d{1,2}\s+[A-Za-z]{3}\s+IELTS )/gm).filter(s => /^[A-Za-z]{3}\s+\d{1,2}\s+[A-Za-z]{3}\s+IELTS /.test(s));
  return { count, current, cards, signature: cards.join("\n") };
}
async function waitForPage(page, current, previous, size, eligible = false) {
  const end = Date.now() + 20000;
  let last, stable;
  while (Date.now() < end) {
    last = await readPage(page);
    const expected = Math.min(size, last.count - size * (current - 1));
    // IDP can render the entire list at once even with pagination controls.
    if (last.current === current && last.count > 0 && (last.cards.length === expected || (current === 1 && last.cards.length === last.count)) &&
        last.signature !== previous && (!eligible || last.cards.every(s => s.includes("IELTS on Computer Academic")))) {
      if (stable === last.signature) return last;
      stable = last.signature;
    } else stable = undefined;
    await pause(350);
  }
  throw new Error("IDP list did not settle: " + JSON.stringify({
    page: current, active: last?.current, total: last?.count, cards: last?.cards.length,
    first: last?.cards[0]?.slice(0, 115)
  }));
}
async function collect(page, days) {
  const asOf = chinaDay(), until = dayAt(asOf, days - 1);
  // Some third-party assets on the Chinese site hang on overseas runners.
  // Wait for the public results rather than the whole document.
  await page.route("**/*", route => {
    const request = route.request();
    if (["image","media","font"].includes(request.resourceType())) return route.abort();
    return route.continue();
  });
  const response = await page.goto(official, { waitUntil: "commit", timeout: 60000 });
  if (!response?.ok()) throw new Error("IDP page unavailable: " + response?.status());
  await page.locator(".sort-title:visible").waitFor({ timeout: 75000 });
  const first = await waitForPage(page, 1, "", 10);
  console.log("IDP public list loaded", first.count);
  await selectOption(page, "考试类型", "雅思机考学术类");
  const academic = await waitForPage(page, 1, "", 10, true);
  console.log("Academic", academic.count);
  await selectOption(page, "考试日期", "近" + days + "天内");
  await pause(1100);
  await waitForPage(page, 1, "", 10, true);
  await selectOption(page, "显示", "20");
  const initial = await waitForPage(page, 1, "", 20, true);
  const total = initial.count;
  const allAtOnce = initial.cards.length === total;
  const pages = allAtOnce ? 1 : Math.ceil(total / 20);
  if (!(pages > 0 && pages <= maxPages)) throw new Error("Unexpected number of pages " + pages);
  const rows = [], visited = new Set();
  let data = initial;
  console.log("IDP academic sessions", asOf, until, total, "in", pages, "pages");
  for (let pageNo = 1; pageNo <= pages; pageNo++) {
    if (pageNo > 1) {
      await pause(650);
      await page.locator(".sort-pagination button.btn-next:visible").click();
      data = await waitForPage(page, pageNo, data.signature, 20, true);
    }
    if (data.count !== total || visited.has(data.signature)) throw new Error("Result changed or repeated on page " + pageNo);
    visited.add(data.signature);
    const events = data.cards.map(text => parseCard(text, asOf, until));
    rows.push(...events);
    if (pageNo === 1 || pageNo % 10 === 0 || pageNo === pages) {
      console.log("Page", pageNo, "sessions", rows.length, "centres", new Set(rows.map(r => r.id).filter(Boolean)).size);
    }
  }
  if (!allAtOnce && !(await page.locator(".sort-pagination button.btn-next:visible").isDisabled())) throw new Error("IDP results truncated");
  if (chinaDay() !== asOf) throw new Error("Shanghai date changed while collecting");
  return summarize(rows, total, asOf, until);
}

async function main() {
  const file = process.argv[2];
  const days = Number(process.argv[3] || 90);
  if (!file || !file.endsWith(".json") || ![7, 14, 30, 60, 90].includes(days)) {
    throw new Error("Usage: node scripts/collect-idp-mainland.cjs output.json [7|14|30|60|90]");
  }
  const launch = process.platform === "linux" ? { executablePath: "/usr/bin/google-chrome" } : { channel: "chrome" };
  const browser = await chromium.launch({ headless: true, ...launch });
  try {
    const page = await browser.newPage({ locale: "zh-CN", timezoneId: zone, viewport: { width: 1440, height: 990 } });
    page.setDefaultTimeout(15000);
    const result = await collect(page, days);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = file + "." + process.pid + ".tmp";
    fs.writeFileSync(temporary, JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
    fs.renameSync(temporary, file);
    console.log("Saved", Object.keys(result.venues).length, "centres to", file);
  } finally {
    await browser.close();
  }
}
module.exports = { parseCard, summarize, dayAt, venueMap };
if (require.main === module) main().catch(e => { console.error(e.message.slice(0, 450)); process.exitCode = 1; });
