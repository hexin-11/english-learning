import assert from "node:assert/strict";
import directory from "../data/ielts-directory.js";
import { ExamSchedule, ieltsDatesResponse, scheduledJobs, syncExamDates } from "../worker/src/ielts-dates.mjs";
import { latestBulletin, tableDates } from "../worker/src/ielts-bulletin.mjs";
import { loadMainlandIdp } from "../worker/src/ielts-idp-cn.mjs";
import worker from "../worker/src/index.mjs";

const { byId, cities, venues } = directory;
assert.equal(byId.size, cities.length + venues.length);
for (const venue of venues) {
  assert.equal(byId.get(venue.cityId).region, venue.region);
  assert.match(venue.id, /^[a-z0-9-]+$/);
  assert.ok(venue.id.length < 150);
  assert.ok(["idp", "bc"].includes(venue.provider));
  assert.equal(new URL(venue.bookingUrl).protocol, "https:");
  if (venue.bookingOnly) {
    assert.equal(venue.live, false);
    assert.deepEqual([venue.computer,venue.paper], [[],[]]);
  }
}
assert.equal(cities.filter(c => c.region === "CN" && c.scope === "city").length, 43);
assert.ok(cities.filter(c => c.scope === "city").every(c => directory.members.get(c.id).length));
const start = Date.UTC(2027,0,2);
const times = Array.from({length:96}, (_,i) => start + i*900000);
const ids = times.flatMap(scheduledJobs);
const feeds = new Set([...byId.values()].filter(p => p.feed).map(p => ["idp","idp-cn"].includes(p.feed) ? p.source : p.id));
assert.equal(ids.length, feeds.size);
assert.equal(new Set(ids).size, ids.length);
assert.deepEqual(times.flatMap(t => scheduledJobs(t + 86400000)), ids);
assert.equal(typeof worker.scheduled, "function");

const links = '<a href="/press-office/spring">2027年1-3月雅思考试考期正式公布</a>';
const next = '<a href="/press-office/summer">2027年4月至6月雅思考试考期正式公布</a>';
const period = latestBulletin(links + next);
assert.equal(period.end, "2027-06");
assert.equal(latestBulletin(links.replace("/press-office/", "https://example.org/press-office/")), undefined);
const table = "全国共2个考期<table><tr><th>考试日期</th><th>截止</th></tr>" +
  "<tr><td>2027年4月1日</td><td>2027年3月29日</td></tr><tr><td>2027年6月1日</td></tr></table>";
assert.deepEqual(tableDates(table, period), ["2027-04-01","2027-06-01"]);
for (const bad of [table.replace("2个","3个"),table.replace("4月1日","4月31日"),table.replace("考试日期","UKVI考试日期")]) {
  assert.deepEqual(tableDates(bad, period), []);
}

const saved = new Map(), objects = new Map();
const namespace = {
  idFromName: id => id,
  get(id) {
    if (!objects.has(id)) {
      const storage = {
        get: async key => structuredClone(saved.get(id + key)),
        put: async (key,value) => saved.set(id + key,structuredClone(value))
      };
      objects.set(id, new ExamSchedule({storage}));
    }
    return {fetch: (url,options) => objects.get(id).fetch(new Request(url,options))};
  }
};
const query = async id => (await ieltsDatesResponse(new Request("https://calendar.test/?location="+id),{},namespace)).json();
const runDaily = async id => {
  const scheduledTime = times.find(t=>scheduledJobs(t).includes(id));
  assert.ok(Number.isFinite(scheduledTime));
  await syncExamDates({scheduledTime},{EXAM_SCHEDULE:namespace});
};
const nativeFetch = globalThis.fetch;
const cnVenues = venues.filter(v => v.feed === "idp-cn");
const cnFirst = cnVenues[0].id;
assert.ok(cnVenues.length >= 28);
const cnToday = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date());
const shift = n => new Date(Date.parse(cnToday) + n*86400000).toISOString().slice(0,10);
const cnData = { asOf: shift(-1), until: shift(60), venues: { [cnFirst]: [shift(3)] } };
const taipei = byId.get("tw-taipei");
const names = directory.members.get(taipei.id).filter(p => p.locationName);
assert.ok(names.length >= 2);
const event = (venue,day) => ({item:{
  "@type":"EducationEvent",name:"IELTS Academic",organizer:{url:taipei.source},
  eventStatus:"https://schema.org/EventScheduled",startDate:day+"T09:00:00+08:00",
  location:{name:venue.locationName},
  offers:{url:"https://example.test/?testModule=AC&testCategory=IELTS&testDeliveryFormat=CD"}
}});
let calls=0,fail=false;
try {
  for (const invalid of [
    {asOf:shift(-2)}, {asOf:shift(1)}, {until:shift(91)}, {venues:{}},
    {venues:{"cn-unknown":[shift(7)]}}, {venues:{[cnFirst]:["2027-02-30"]}},
    {venues:{[cnFirst]:[shift(2),shift(1)]}}, {venues:{[cnFirst]:[shift(61)]}}
  ]) {
    globalThis.fetch = async () => Response.json({...cnData,...invalid});
    await assert.rejects(loadMainlandIdp(null,cnToday,cnVenues));
  }
  let cnCalls = 0;
  globalThis.fetch=async (url,opts) => {
    assert.equal(opts.redirect,"manual");
    if (url==="https://raw.githubusercontent.com/hexin-11/english-learning/ielts-calendar/idp-cn.json") {
      return Response.json(cnCalls++ ? {...cnData,asOf:shift(-3)} : cnData);
    }
    if (url==="https://www.chinaielts.org/press-office") return new Response(next);
    if (url===period.url) return new Response(table);
    if (url!==taipei.source) return new Response("",{status:404});
    calls++;
    if (fail) return new Response("",{status:503});
    return new Response('<script type="application/ld+json">'+JSON.stringify({
      "@type":"ItemList",itemListElement:[event(names[0],"2030-02-03"),event(names[1],"2030-02-05")]
    })+'</script>');
  };
  await runDaily(taipei.id);
  objects.clear(); // a new isolate must reuse the successful daily run
  const first = await query(names[0].id), second = await query(names[1].id);
  assert.ok(first.computer.includes("2030-02-03") && !first.computer.includes("2030-02-05"));
  assert.ok(second.computer.includes("2030-02-05") && !second.computer.includes("2030-02-03"));
  assert.equal(calls,1);
  fail=true;
  await runDaily(taipei.id);
  const stale=await query(names[0].id);
  assert.equal(stale.stale,true);
  assert.equal(stale.reason,"HTTP_503");
  assert.deepEqual(stale.computer,first.computer);
  assert.equal(stale.asOf,first.asOf);
  assert.equal(calls,2);
  await runDaily("cn");
  const national=await query("cn");
  assert.equal(national.bulletin.end,"2027-06");
  assert.ok(national.computer.includes("2027-04-01") && national.computer.includes("2027-01-05"));
  await runDaily(cnFirst);
  const cnVenue = await query(cnFirst);
  assert.deepEqual(cnVenue.computer,[shift(3)]);
  assert.equal(cnVenue.checkedAt,shift(-1));
  assert.equal((await query(cnVenues[1].id)).stale,true);
  const cnCity = await query("cn-beijing");
  assert.deepEqual(cnCity.computer, [...new Set([...byId.get("cn-beijing").computer,shift(3)])].sort());
  assert.equal(cnCalls,1);
  await runDaily(cnFirst);
  const expired = await query(cnFirst);
  assert.equal(expired.reason,"SNAPSHOT_EXPIRED");
  assert.equal(expired.stale,true);
  assert.deepEqual(expired.computer,cnVenue.computer);
} finally { globalThis.fetch=nativeFetch; }
console.log("Verified daily jobs for",ids.length,"feeds, durable fallback, venue isolation and quarterly announcements.");
