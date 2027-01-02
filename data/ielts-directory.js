// The browser and the Worker share the same public location ids. A centre
// without a feed is a booking destination, never a copy of its city's dates.
(function () {
  "use strict";
  const node = typeof module !== "undefined" && module.exports;
  const base = node ? require("./ielts-dates.js") : window.IELTSDates;
  const idp = node ? require("./ielts-idp.js") : window.IELTSIDP;
  const british = node ? require("./ielts-british-council.js") : window.IELTSBritishCouncil;
  const mainland = node ? require("./ielts-mainland.js") : window.IELTSMainland;
  const cities = [...(base?.locations || []), ...(mainland?.cities || []), ...(british?.cities || [])].map(city => ({
    ...city, timeZone: city.timeZone || "Asia/Shanghai",
    provider: city.provider || (city.region === "CN" ? "bc" : "idp"),
    bookingUrl: city.bookingUrl || (city.region === "CN" ? "https://ielts.neea.cn/" : city.source),
    feed: city.id === "cn" ? "bulletin" : city.live ? "idp" : "",
    live: city.live || city.id === "cn"
  }));
  const byId = new Map(cities.map(c => [c.id, c]));
  const venues = [];
  for (const group of [idp, british, mainland]) {
    for (const v of group?.venues || []) {
      const city = byId.get(v.cityId);
      if (!city || byId.has(v.id)) continue;
      const provider = v.provider || "idp";
      const live = !v.bookingOnly && (v.live ?? (group === idp));
      const venue = {
        ...v, scope: "venue", provider, live, feed: live ? (v.feed || provider) : "",
        region: city.region, timeZone: city.timeZone
      };
      if (live) city.live = true;
      venues.push(venue);
      byId.set(v.id, venue);
    }
  }
  const unique = days => [...new Set(days)].sort();
  const members = new Map(cities.map(c => [c.id, venues.filter(v => v.cityId === c.id)]));
  // City views include all its centres, but the original per-source records
  // remain independent so a fresh response can remove withdrawn sittings.
  function combine(city, records) {
    const available = records.filter(r => !r.bookingOnly);
    const merged = { ...city };
    for (const mode of ["computer", "paper"]) {
      merged[mode] = unique(available.flatMap(r => r[mode]));
    }
    const dated = available.filter(r => r.computer.length || r.paper.length);
    const timestamp = dated.map(r => r.asOf).filter(Boolean).sort().at(-1);
    if (timestamp) merged.asOf = timestamp;
    merged.partial = records.some(r => r.bookingOnly || r.partial || r.stale);
    return merged;
  }
  function snapshot(place) {
    if (place.scope !== "city") return place;
    return combine(place, [place, ...members.get(place.id)]);
  }
  const directory = { cities, venues, byId, members, combine, snapshot };
  if (node) module.exports = directory;
  if (typeof window !== "undefined") window.IELTSDirectory = directory;
})();
