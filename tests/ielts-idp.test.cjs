"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { venues } = require("../data/ielts-idp.js");
const { locations } = require("../data/ielts-dates.js");
const byCity = new Map(locations.map(city => [city.id, city]));
const ids = new Set(), selectors = new Set();
const context = { window: {} };
vm.runInNewContext(fs.readFileSync(require.resolve("../data/ielts-idp.js"), "utf8"), context);
assert.deepEqual(JSON.parse(JSON.stringify(context.window.IELTSIDP)), { venues });

for (const venue of venues) {
  const city = byCity.get(venue.cityId);
  assert.ok(city && city.live, venue.id);
  assert.match(venue.id, /^[a-z0-9]+(?:-[a-z0-9]+)+$/);
  assert.ok(venue.id.startsWith(city.id + "-") && !byCity.has(venue.id));
  assert.ok(!ids.has(venue.id), venue.id);
  ids.add(venue.id);
  assert.ok(venue.label.trim() && venue.labelEn.trim());
  const source = new URL(venue.source);
  assert.equal(source.protocol, "https:");
  assert.equal(source.origin, new URL(city.source).origin);
  assert.equal(venue.bookingUrl, venue.source);
  assert.equal(source.search + source.hash + source.username + source.password, "");
  if (venue.source === city.source) {
    assert.ok(venue.locationName?.trim(), "A shared city page requires an exact venue selector");
  } else {
    assert.match(source.pathname, /\/test-centre\/[\w-]+/);
  }
  const selector = JSON.stringify([venue.source, venue.locationName]);
  assert.ok(!selectors.has(selector), selector);
  selectors.add(selector);
  const valid = day => {
    assert.match(day, /^20\d\d-\d\d-\d\d$/);
    assert.equal(new Date(day).toISOString().slice(0, 10), day);
  };
  valid(venue.asOf);
  for (const dates of [venue.computer, venue.paper]) {
    assert.deepEqual(dates, [...new Set(dates)].sort());
    dates.forEach(valid);
  }
}
const cities = new Set(venues.map(venue => venue.cityId));
for (const city of locations.filter(p => p.live && p.source.includes("/test-dates/"))) {
  assert.ok(cities.has(city.id), "Missing IDP venues for " + city.id);
}
assert.ok(venues.filter(v => v.cityId === "kr-seoul" && !v.locationName).length >= 6);
assert.equal(new Set(venues.filter(v => v.cityId.startsWith("kr-")).map(v => v.cityId)).size, 5);
// Use a real pair of venue selectors but fictional dates. A location may be
// absent in the source's current page, even if its city has listed dates.
async function checkVenueIsolation() {
  const { parseIeltsListings } = await import("../worker/src/ielts-dates.mjs");
  const [a, b] = venues.filter(v => v.cityId === "tw-taipei" && v.locationName);
  assert.ok(a && b && a.source === b.source);
  const item = (name, day) => ({ item: {
    "@type": "EducationEvent", name: "IELTS Academic",
    startDate: day + "T08:00:00+08:00", location: { name },
    eventStatus: "https://schema.org/EventScheduled", organizer: { url: a.source },
    offers: { url: "https://example.test/?testCategory=IELTS&testDeliveryFormat=CD&testModule=AC" }
  } });
  const list = { "@type": "ItemList", itemListElement: [
    item(a.locationName, "2028-02-05"), item(b.locationName, "2028-02-06"),
    item(a.locationName + " 2", "2028-02-07")
  ] };
  const html = '<script type="application/ld+json">' + JSON.stringify(list) + "</script>";
  const dates = name => parseIeltsListings(html, a.source, name).computer;
  assert.deepEqual(dates(a.locationName), ["2028-02-05"]);
  assert.deepEqual(dates(b.locationName), ["2028-02-06"]);
  assert.deepEqual(dates("Not listed"), []);
  assert.deepEqual(dates(), ["2028-02-05", "2028-02-06", "2028-02-07"]);
}
checkVenueIsolation().then(() => {
  console.log("IDP venue sources, name isolation and dates validated for", venues.length, "venues in", cities.size, "cities.");
}).catch(error => { console.error(error); process.exitCode = 1; });
