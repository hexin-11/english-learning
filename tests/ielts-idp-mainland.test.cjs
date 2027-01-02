"use strict";

const assert = require("node:assert/strict");
const { parseCard, summarize, dayAt, venueMap } = require("../scripts/collect-idp-mainland.cjs");
const { venues } = require("../data/ielts-mainland.js");

const start = "2027-01-02", until = dayAt(start, 89);
assert.equal(until, "2027-04-01");
const registry = venueMap();
for (const venue of venues.filter(v => v.provider === "idp" && v.id.startsWith("cn-"))) {
  assert.equal(registry.get(venue.label.replace(/\s+/g, "")), venue.id);
}
const desktop = "Jan 07\nThu\nIELTS on Computer Academic\nIDP雅思武汉武昌区考点\n09:00 AM\n全科尚有考位";
const parse = card => parseCard(card, start, until);
const morning = parse(desktop);
assert.deepEqual(morning, {
  id: "cn-wuhan-idp-wuchang", venue: "IDP雅思武汉武昌区考点", date: "2027-01-07", time: "09:00AM"
});
assert.equal(parse("07 Jan , Thu\n09:00 AM\nIELTS on Computer Academic\nIDP雅思南京秦淮区考点").id, "cn-nanjing-idp-qinhuai");
for (const [label, id] of [
  ["南大", "cn-nanjing-idp-nju"],
  ["三亚崖州湾", "cn-sanya-idp-yazhou-bay"],
  ["郑州郑东新区", "cn-zhengzhou-idp-zhengdong"],
  ["重庆两江新区", "cn-chongqing-idp-liangjiang-new-area"]
]) {
  assert.equal(parse(desktop.replace("武汉武昌区", label)).id, id);
}
assert.equal(parseCard(desktop.replace("Jan 07\nThu", "Jan 01\nFri"), "2026-12-31", "2027-01-10").date, "2027-01-01");
for (const [input, replacement] of [
  ["Thu", "Fri"], ["Jan 07\nThu", "Apr 02\nFri"], ["Jan 07\nThu", "Feb 29\nMon"],
  ["09:00", "14:00"], ["Academic", "General Training"], ["Academic", "Academic UKVI"],
  ["武汉武昌区", "武汉武昌区新校区"], ["武汉武昌区", "郑州郑东区"]
]) {
  assert.throws(() => parse(desktop.replace(input, replacement)), undefined, replacement);
}

const afternoon = parse(desktop.replace("09:00 AM", "02:00 PM"));
const later = parse(desktop.replace("Jan 07\nThu", "Jan 08\nFri"));
assert.deepEqual(summarize([later, morning, afternoon], 3, start, until), {
  asOf: start, until, venues: { "cn-wuhan-idp-wuchang": ["2027-01-07", "2027-01-08"] }
});
assert.throws(() => summarize([morning], 2, start, until), /Incomplete/);
assert.throws(() => summarize([], 0, start, until), /Incomplete/);
assert.throws(() => summarize([{ ...morning, id: undefined }], 1, start, until), /Unmapped/);
console.log("Mainland IDP public card parsing and completeness checks passed.");
