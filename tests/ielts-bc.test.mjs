import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import locations from "../data/ielts-dates.js";
import bc from "../data/ielts-british-council.js";
import { eikenFiles, parseEikenMonth, loadBritishCouncilDates } from "../worker/src/ielts-bc.mjs";

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL("../data/ielts-british-council.js", import.meta.url), "utf8"), context);
assert.equal(JSON.stringify(context.window.IELTSBritishCouncil), JSON.stringify(bc));
const cities = new Set([...locations.locations, ...bc.cities].map(c => c.id));
assert.equal(new Set(bc.venues.map(v => v.id)).size, bc.venues.length);
assert.equal(bc.venues.filter(v => v.cityId === "kr-seoul").length, 6);
for (const v of bc.venues) {
  assert.ok(cities.has(v.cityId), v.id);
  assert.equal(v.provider, "bc");
  assert.equal(new URL(v.source).protocol, "https:");
  assert.equal(new URL(v.bookingUrl).origin, "https://ieltsregistration.britishcouncil.org");
  assert.doesNotMatch(v.bookingUrl, /ukvi|examType=gt/i);
  assert.deepEqual(v.computer, [...new Set(v.computer)].sort(), v.id);
  if (v.live) {
    assert.ok(v.eikenVenue && !v.bookingOnly);
    assert.ok(v.computer.every(day => v.publishedMonths.includes(day.substring(0, 7))));
  } else {
    assert.ok(v.bookingOnly);
    assert.deepEqual(v.computer, []);
    assert.deepEqual(v.paper, []);
  }
}

const tokyo = bc.venues.find(v => v.id === "jp-tokyo-bc-station");
const secondTokyo = bc.venues.find(v => v.id === "jp-tokyo-bc-kojimachi");
assert.ok(tokyo.computer.includes("2027-01-07"));
assert.ok(!secondTokyo.computer.includes("2027-01-07"));
assert.ok(bc.venues.find(v => v.cityId === "jp-yokohama").computer.includes("2027-01-16"));

function listing(year, month, prefix = "/ielts/", query = "") {
  const number = String(month).padStart(2, "0");
  return '<div data-month="' + month + '" data-year="' + year + '" data-json="' +
    prefix + "schedule_" + year + "_" + number + '.json' + query + '"></div>';
}
const files = eikenFiles([
  listing(2027, 1), listing(2027, "03", "/ielts/inc/schedule/", "?v=20270112061209"),
  listing(2027, 2), listing(2027, 3), listing(2027, 4, "https://external.test/"),
  listing(2027, 5, "/ielts/../"), listing(2027, 6, "/ielts/", "?v=bad"),
  listing(2027, 7).replace("2027_07", "2027_08"), listing(2027, 13)
].join(""), "2027-02");
assert.deepEqual(files, [
  ["2027-02", "https://www.eiken.or.jp/ielts/schedule_2027_02.json"],
  ["2027-03", "https://www.eiken.or.jp/ielts/schedule_2027_03.json"]
]);
const grid = (days, type = "IELTS(AC・GT)", venue = tokyo.eikenVenue) => ({
  type, venue, availability: Object.fromEntries(Array.from({ length: 31 }, (_, i) =>
    [i + 1, days.includes(i + 1) ? "○" : "-"]))
});
const doc = (year, month, rows) => ({ months: [{ year, month, cities: [{ rows }] }] });
const sample = doc(2028, 2, [grid([1, 2, 29, 30]), grid([2, 4]), grid([3], "IELTS for UKVI"),
  grid([5], "IELTS Life Skills"), grid([6], undefined, secondTokyo.eikenVenue)]);
assert.deepEqual(parseEikenMonth(sample, "2028-02", tokyo.eikenVenue),
  ["2028-02-01", "2028-02-02", "2028-02-04", "2028-02-29"]);
assert.deepEqual(parseEikenMonth(sample, "2028-02", secondTokyo.eikenVenue), ["2028-02-06"]);
assert.throws(() => parseEikenMonth(sample, "2028-03", tokyo.eikenVenue), /NO_ACADEMIC_DATES/);
assert.throws(() => parseEikenMonth(sample, "2028-02", "unknown"), /NO_ACADEMIC_DATES/);
assert.deepEqual(parseEikenMonth(doc(2028, 2, [grid([])]), "2028-02", tokyo.eikenVenue), []);
sample.months[0].cities[0].rows[0].availability[1] = "?";
assert.throws(() => parseEikenMonth(sample, "2028-02", tokyo.eikenVenue), /NO_LISTINGS/);

const original = globalThis.fetch;
try {
  const year = new Date().getUTCFullYear() + 1;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, "manual");
    if (url === tokyo.source) return new Response(listing(year, 2) + listing(year, 3));
    if (url.endsWith("02.json")) return Response.json(doc(year, 2, [grid([4])]));
    return new Response(null, { status: 503 });
  };
  await assert.rejects(loadBritishCouncilDates(bc.venues[0]), /NO_LISTINGS/);
  await assert.rejects(loadBritishCouncilDates({ ...tokyo, source: "https://external.test/" }), /NO_LISTINGS/);
  assert.equal(calls.length, 0);
  const result = await loadBritishCouncilDates(tokyo);
  assert.deepEqual(result, { computer: [year + "-02-04"], paper: [], publishedMonths: [year + "-02"], partial: true });
  assert.equal(calls.length, 3);
  globalThis.fetch = async () => new Response("x".repeat(400 * 1024));
  await assert.rejects(loadBritishCouncilDates(tokyo), /PAGE_LIMIT/);
} finally {
  globalThis.fetch = original;
}
console.log("British Council venue directory and public Academic calendar checks passed.");

if (process.argv.includes("--live")) {
  const data = await loadBritishCouncilDates(tokyo, AbortSignal.timeout(18000));
  assert.ok(data.publishedMonths.length, "No public Eiken months");
  console.log(tokyo.labelEn, data.publishedMonths, data.computer.length, "academic dates");
}
