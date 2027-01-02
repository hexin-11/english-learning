import assert from "node:assert/strict";
import catalogue from "../data/ielts-dates.js";
import directory from "../data/ielts-directory.js";
import { ieltsDatesResponse, parseIeltsListings } from "../worker/src/ielts-dates.mjs";

const all = catalogue.locations;
const places = new Map(all.map((p) => [p.id, p]));
assert.equal(places.size, all.length);
for (const place of all) {
  assert.equal(new URL(place.source).protocol, "https:");
  for (const list of [place.computer, place.paper]) {
    assert.deepEqual(list, [...new Set(list)].sort());
    for (const day of list) assert.equal(new Date(day).toISOString().slice(0, 10), day);
  }
}
assert.equal(places.get("cn").computer.filter((day) => day.startsWith("2027-")).length, 65);
assert(!places.get("cn").computer.includes("2026-10-10"));
assert(places.get("cn").paper.includes("2026-08-29"));
assert(!places.get("cn").paper.some((day) => day >= "2026-09"));
assert(!places.get("cn-beijing").computer.includes("2027-01-05"));
assert(places.get("cn-suzhou").computer.includes("2027-01-07"));
assert(!places.get("cn-guangzhou").computer.includes("2027-01-07"));

const source = places.get("kr-busan").source;
const offer = (mode, category = "IELTS", module = "AC") => ({
  url: `https://example.org/?testCategory=${category}&testDeliveryFormat=${mode}&testModule=${module}`
});
const item = (day, overrides) => ({ item: {
  "@type": "EducationEvent", name: "IELTS Academic", organizer: { url: source },
  startDate: day + "T00:30:00+09:00", eventStatus: "https://schema.org/EventScheduled",
  offers: offer("CD"), ...overrides
} });
function markup(rows) {
  return '<script type="application/ld+json">broken</script><script type="application/ld+json">' +
    JSON.stringify({ "@type": "ItemList", itemListElement: rows }) + "</script>";
}
const html = markup([
  item("2027-01-05"), item("2027-01-05"), item("2027-01-02", { offers: offer("CDP") }),
  item("2027-01-08", { offers: offer("PB") }), item("2027-02-30"), item("2027-01-07", { offers: offer("??") }),
  item("2027-01-06", { name: "IELTS General Training" }), item("2027-01-03", { offers: offer("CD", "UKVI") }),
  item("2027-01-04", { eventStatus: "https://schema.org/EventCancelled" }),
  item("2027-01-01", { offers: offer("CD", "IELTS", "GT") }), null
]);
assert.deepEqual(parseIeltsListings(html, source), { computer: ["2027-01-02", "2027-01-05"], paper: ["2027-01-08"] });
assert.deepEqual(parseIeltsListings(html, places.get("kr-seoul").source), { computer: [], paper: [] });

const original = globalThis.fetch;
let calls = 0;
const request = (id, method = "GET") => ieltsDatesResponse(
  new Request("https://example.com/api/ielts-dates?location=" + encodeURIComponent(id), { method }),
  { "Access-Control-Allow-Origin": "https://example.com" }
);
try {
  globalThis.fetch = async (url, init) => {
    calls++;
    assert.equal(init.redirect, "manual");
    if (url === source) return new Response(html);
    if (url === places.get("kr-daegu").source) return new Response("<html>unexpected page</html>");
    if (url === places.get("tw-taipei").source) return new Response("challenge", { status: 403 });
    throw new Error("network unavailable: internal details");
  };
  assert.equal((await request("https://example.net")).status, 400);
  assert.equal((await request("kr-seoul", "POST")).status, 405);
  const beijing = await (await request("cn-beijing")).json();
  assert.deepEqual(beijing.computer, places.get("cn-beijing").computer);
  assert.equal(beijing.stale,true);
  assert.equal(calls,1); // one shared snapshot of rendered IDP listings
  assert.deepEqual((await (await request("cn-suzhou-xjtlu")).json()).computer, places.get("cn").computer.filter(d => d.startsWith("2027-")));
  assert.equal(calls, 1);
  const mainland = await (await request("cn")).json();
  assert.equal(mainland.stale, true);
  assert.deepEqual(mainland.computer, places.get("cn").computer);
  const beforeBusan = calls;
  const response = await request("kr-busan");
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://example.com");
  assert.deepEqual((await response.json()).paper, ["2027-01-08"]);
  assert.equal(calls - beforeBusan, 2); // city and the independently published Lexis centre
  const afterBusan = calls;
  await request("kr-busan");
  assert.equal(calls, afterBusan);
  for (const [id, reason] of [["kr-daegu", "NO_LISTINGS"], ["jp-tokyo", "NETWORK"], ["tw-taipei", "HTTP_403"]]) {
    const response = await request(id);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const fallback = await response.json();
    assert.equal(fallback.stale, true);
    assert.equal(fallback.reason, reason);
    assert.deepEqual(fallback.computer, directory.snapshot(directory.byId.get(id)).computer);
  }
} finally {
  globalThis.fetch = original;
}
console.log("Official IELTS dates, venue scope, format filtering and failure handling passed.");
