// IDP's mainland page renders only in a browser. The daily collector publishes
// just the public test days to a separate branch. Never trust a caller's URL,
// copied HTML, a new centre id or the time at which this cache was fetched.
const snapshot = "https://raw.githubusercontent.com/hexin-11/english-learning/ielts-calendar/idp-cn.json";
const day = 86400000;
function isDay(value) {
  return typeof value === "string" && /^20\d\d-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
}

export async function loadMainlandIdp(signal, today, places) {
  const result = await fetch(snapshot, { redirect: "manual", signal, headers: { Accept: "application/json" } });
  if (!result.ok) throw new Error("HTTP_" + result.status);
  const text = await result.text();
  if (text.length > 65536) throw new Error("PAGE_LIMIT");
  const { asOf, until, venues } = JSON.parse(text);
  if (!isDay(asOf) || asOf > today || Date.parse(today) - Date.parse(asOf) > day) throw new Error("SNAPSHOT_EXPIRED");
  if (!isDay(until) || until <= asOf || Date.parse(until) - Date.parse(asOf) > 90 * day ||
      !venues || Array.isArray(venues) || typeof venues !== "object" || !Object.keys(venues).length) {
    throw new Error("NO_LISTINGS");
  }
  const ids = new Set(places.map(p => p.id));
  for (const [id, dates] of Object.entries(venues)) {
    if (!ids.has(id) || !Array.isArray(dates) || !dates.length || dates.length > 91 ||
        dates.some((d, i) => !isDay(d) || d < asOf || d > until || (i && dates[i-1] >= d))) {
      throw new Error("NO_LISTINGS");
    }
  }
  return { asOf, venues };
}
