import catalogue from "../../data/ielts-dates.js";

const locations = new Map(catalogue.locations.map((place) => [place.id, place]));
const cache = new Map();
const lifetime = 30 * 60;
const maxBytes = 384 * 1024;

// The Seoul city page stops at 50 sessions, often just a few days.
// Its individual official venue listings reach further into the term.
export const seoulVenues = [
  "seoul-gangnam-idp", "seoul-gangbuk-idp", "seoul-lexis-computer",
  "seoul-lexis-13-computer", "hongdae-lexis-computer", "prime-hongdae-cd"
].map((slug) => "https://ieltskorea.org/korea/test-centre/" + slug);

function examDay(event, source) {
  if (event?.["@type"] !== "EducationEvent" || event.name !== "IELTS Academic" ||
      event.eventStatus !== "https://schema.org/EventScheduled" ||
      event.organizer?.url !== source || typeof event.startDate !== "string") return;
  // The official start time is local. Turning it into UTC can move a test to yesterday.
  const day = event.startDate.slice(0, 10);
  if (!/^20\d\d-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) ||
      new Date(day).toISOString().slice(0, 10) !== day) return;
  const offer = event.offers?.url;
  if (typeof offer !== "string" || !offer.includes("?")) return;
  const params = new URLSearchParams(offer.slice(offer.indexOf("?") + 1));
  if (params.get("testCategory") !== "IELTS" || params.get("testModule") !== "AC") return;
  const format = params.get("testDeliveryFormat");
  // CDP is computer delivery with handwriting for Writing only.
  if (format === "CD" || format === "CDP") return { mode: "computer", day };
  if (format === "PB") return { mode: "paper", day };
}

export function parseIeltsListings(html, source) {
  const dates = { computer: new Set(), paper: new Set() };
  const scripts = /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi;
  for (const [, content] of html.matchAll(scripts)) {
    let data;
    try {
      data = JSON.parse(content);
    } catch {
      continue;
    }
    if (data?.["@type"] !== "ItemList" || !Array.isArray(data.itemListElement)) continue;
    for (const row of data.itemListElement) {
      const exam = examDay(row?.item, source);
      if (exam) dates[exam.mode].add(exam.day);
    }
  }
  return { computer: [...dates.computer].sort(), paper: [...dates.paper].sort() };
}

async function loadOfficialDates(source, signal) {
  const response = await fetch(source, {
    headers: {
      Accept: "text/html",
      "Accept-Language": source.startsWith("https://ieltskorea.org/") ? "ko-KR,ko;q=0.9" : "en-GB,en;q=0.9",
      "User-Agent": "XiaoheStudyCalendar/1.0 (+https://hexin-11.github.io/english-learning/)"
    },
    redirect: "manual", signal,
    cf: { cacheTtlByStatus: { "200": lifetime, "400-599": 0 } }
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(response.ok ? "EMPTY_RESPONSE" : "HTTP_" + response.status);
  }
  // IDP publishes the structured event list near the beginning of the page.
  // Discard the remaining markup instead of buffering the entire site.
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let html = "";
  let size = 0;
  try {
    while (size < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const previous = html.length;
      html += decoder.decode(value.subarray(0, maxBytes - size), { stream: true });
      size += value.byteLength;
      if (!html.includes("</script>", Math.max(0, previous - 9)) || !html.includes("EducationEvent")) continue;
      const result = parseIeltsListings(html, source);
      if (result.computer.length || result.paper.length) return result;
    }
    if (size >= maxBytes) throw new Error("PAGE_LIMIT");
    if (!html.includes("EducationEvent")) throw new Error("NO_LISTINGS");
    throw new Error("NO_ACADEMIC_DATES");
  } finally {
    try { await reader.cancel(); } catch { /* The upstream stream has already ended. */ }
  }
}

function failureCode(error) {
  if (error?.name === "AbortError") return "TIMEOUT";
  // Do not expose upstream HTML, URLs or exception messages to the browser.
  const code = error?.message;
  if (/^(HTTP_\d{3}|EMPTY_RESPONSE|PAGE_LIMIT|NO_LISTINGS|NO_ACADEMIC_DATES)$/.test(code)) return code;
  return "NETWORK";
}

async function refresh(place) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7500);
  try {
    const sources = place.id === "kr-seoul" ? seoulVenues : [place.source];
    const results = await Promise.allSettled(sources.map((source) => loadOfficialDates(source, controller.signal)));
    const successful = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
    if (!successful.length) throw results[0].reason;
    const unique = (mode) => [...new Set(successful.flatMap((r) => r[mode]))].sort();
    const asOf = new Intl.DateTimeFormat("sv-SE", { timeZone: place.timeZone }).format(new Date());
    return {
      ...place, asOf, computer: unique("computer"), paper: unique("paper"),
      partial: successful.length !== sources.length, stale: false
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function ieltsDatesResponse(request, cors = {}) {
  function reply(payload, status = 200) {
    return Response.json(payload, { status, headers: {
      ...cors,
      "Cache-Control": status === 200 && !payload.stale ? "private, max-age=300" : "no-store"
    } });
  }
  if (request.method !== "GET") return reply({ error: "METHOD_NOT_ALLOWED" }, 405);
  const place = locations.get(new URL(request.url).searchParams.get("location"));
  if (!place) return reply({ error: "UNKNOWN_LOCATION" }, 400);
  if (!place.live) return reply(place);
  const cached = cache.get(place.id);
  if (cached?.expires > Date.now()) return reply(cached.value);
  try {
    const value = await refresh(place);
    cache.set(place.id, { value, expires: Date.now() + (value.partial ? 300 : lifetime) * 1000 });
    return reply(value);
  } catch (error) {
    // A last successful refresh is more useful than the bundled snapshot.
    // Always keep its original timestamp and explicitly mark a stale response.
    const value = { ...(cached?.value || place), stale: true, reason: failureCode(error) };
    cache.set(place.id, { value, expires: Date.now() + 60000 });
    return reply(value);
  }
}
