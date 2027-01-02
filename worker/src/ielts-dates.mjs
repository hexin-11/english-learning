import directory from "../../data/ielts-directory.js";
import { loadBritishCouncilDates } from "./ielts-bc.mjs";
import { loadMainlandBulletin } from "./ielts-bulletin.mjs";
import { loadMainlandIdp } from "./ielts-idp-cn.mjs";

const locations = directory.byId;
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

export function parseIeltsListings(html, source, locationName) {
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
      if (locationName && row?.item?.location?.name !== locationName) continue;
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
      if (result.computer.length || result.paper.length) return html;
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
  if (/^(HTTP_\d{3}|EMPTY_RESPONSE|PAGE_LIMIT|NO_LISTINGS|NO_ACADEMIC_DATES|SNAPSHOT_EXPIRED)$/.test(code)) return code;
  return "NETWORK";
}

// One feed for a shared IDP listing, one per BC centre (different venue
// selectors). Both the daily job and user requests use these same records.
const feeds = new Map();
const feedFor = new Map();
for (const place of locations.values()) {
  if (!place.feed) continue;
  const key = place.feed === "idp" || place.feed === "idp-cn" ? place.source : place.id;
  if (!feeds.has(key)) feeds.set(key, { id: place.id, places: [] });
  const feed = feeds.get(key);
  feed.places.push(place);
  feedFor.set(place.id, feed);
}
const jobs = [...feeds.values()];
const jobById = new Map(jobs.map(job => [job.id, job]));
const localCache = new Map();

function updateDates(place, last, value, today) {
  const record = { ...value, asOf: value.asOf || today, checkedAt: today, stale: false };
  const previous = last || place;
  for (const mode of ["computer", "paper"]) {
    // A returning calendar is authoritative only for the months it actually
    // includes. A partial, paged IDP list cannot confirm future missing months.
    const keep = (previous[mode] || []).filter(day => {
      if (value.publishedMonths) return !value.publishedMonths.includes(day.slice(0, 7)) &&
        (place.feed === "bulletin" || day < today || value.partial);
      if (place.feed === "bulletin") return true;
      return day < today && day.slice(0, 4) >= String(Number(today.slice(0, 4)) - 1);
    });
    record[mode] = [...new Set([...keep, ...value[mode]])].sort();
  }
  return record;
}
async function readFeed(job, previous) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  const root = job.places[0];
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: root.timeZone }).format(new Date());
  const records = {};
  try {
    if (root.feed === "idp-cn") {
      const { asOf, venues } = await loadMainlandIdp(controller.signal, today, job.places);
      for (const place of job.places) {
        const computer = venues[place.id];
        if (!computer?.length) continue;
        records[place.id] = updateDates(place, previous?.[place.id], { computer, paper: [] }, asOf);
      }
    } else if (root.feed === "idp") {
      const html = await loadOfficialDates(root.source, controller.signal);
      for (const place of job.places) {
        const parsed = parseIeltsListings(html, root.source, place.locationName);
        if (!parsed.computer.length && !parsed.paper.length) continue;
        records[place.id] = updateDates(place, previous?.[place.id], parsed, today);
      }
    } else {
      const read = root.feed === "bc" ? loadBritishCouncilDates : loadMainlandBulletin;
      const parsed = await read(root, controller.signal);
      records[root.id] = updateDates(root, previous?.[root.id], parsed, today);
    }
  } catch (error) {
    for (const place of job.places) {
      records[place.id] = { ...previous?.[place.id], stale: true, reason: failureCode(error) };
    }
  } finally { clearTimeout(timeout); }
  for (const place of job.places) {
    if (!records[place.id]) records[place.id] = { ...previous?.[place.id], stale: true, reason: "NO_ACADEMIC_DATES" };
  }
  return records;
}

// Each source has a persistent, private cache. Cron calls force one refresh
// a day. An interactive visit can also refresh a record older than six hours.
export class ExamSchedule {
  constructor(ctx) { this.storage = ctx.storage; }
  async fetch(request) {
    const job = jobById.get(new URL(request.url).pathname.slice(1));
    if (!job) return new Response(null, { status: 404 });
    if (!this.pending) {
      this.pending = this.read(job, request.method === "POST").finally(() => { this.pending = null; });
    }
    return Response.json(await this.pending);
  }
  async read(job, force) {
    const cached = await this.storage.get("current");
    if (!force && cached?.expires > Date.now()) return cached.records;
    const records = await readFeed(job, cached?.records);
    const retry = job.places[0].feed === "idp-cn" ? Object.values(records).every(r => r.stale)
      : Object.values(records).some(r => r.stale || r.partial);
    await this.storage.put("current", { records, expires: Date.now() + (retry ? 30 : 360) * 60000 });
    return records;
  }
}

async function retrieve(job, namespace, force = false) {
  if (namespace) {
    const stub = namespace.get(namespace.idFromName("dates:v1:" + job.id));
    const response = await stub.fetch("https://schedule.internal/" + job.id, { method: force ? "POST" : "GET" });
    if (!response.ok) throw new Error("CACHE_UNAVAILABLE");
    return response.json();
  }
  const old = localCache.get(job.id);
  if (!force && old?.expires > Date.now()) return old.records;
  const records = await readFeed(job, old?.records);
  localCache.set(job.id, { records, expires: Date.now() + (records[job.id]?.stale ? 60 : lifetime) * 1000 });
  return records;
}

export function scheduledJobs(time) {
  const date = new Date(time);
  const slot = date.getUTCHours() * 4 + Math.floor(date.getUTCMinutes() / 15);
  return jobs.filter((_, index) => index % 96 === slot).map(job => job.id);
}
export async function syncExamDates(controller, env) {
  const batch = scheduledJobs(controller.scheduledTime);
  for (const id of batch) {
    const records = await retrieve(jobById.get(id), env.EXAM_SCHEDULE, true);
    if (records[id]?.stale) console.warn("Exam source unavailable", { id, reason: records[id].reason });
  }
}

async function lookup(place, namespace) {
  const members = place.scope === "city" ? directory.members.get(place.id) : [];
  const items = [place, ...members];
  const lookups = [...new Set(items.map(p => feedFor.get(p.id)).filter(Boolean))];
  const refreshed = {};
  const results = await Promise.allSettled(lookups.map(job => retrieve(job, namespace)));
  for (const result of results) if (result.status === "fulfilled") Object.assign(refreshed, result.value);
  const records = items.map(p => !p.feed ? p : { ...p, ...(refreshed[p.id] || { stale: true, reason: "NETWORK" }) });
  if (!members.length) return records[0];
  const combined = directory.combine(place, records);
  const live = records.filter(p => p.feed);
  const success = live.filter(p => !p.stale);
  combined.stale = !success.length;
  if (combined.stale) combined.reason = live[0]?.reason || "NO_LISTINGS";
  combined.checkedAt = success.map(p => p.checkedAt).filter(Boolean).sort()[0];
  combined.publishedMonths = [...new Set(success.flatMap(p => p.publishedMonths || []))];
  return combined;
}

export async function ieltsDatesResponse(request, cors = {}, namespace) {
  function reply(payload, status = 200) {
    return Response.json(payload, { status, headers: {
      ...cors,
      "Cache-Control": status === 200 && !payload.stale ? "private, max-age=300" : "no-store"
    } });
  }
  if (request.method !== "GET") return reply({ error: "METHOD_NOT_ALLOWED" }, 405);
  const place = locations.get(new URL(request.url).searchParams.get("location"));
  if (!place) return reply({ error: "UNKNOWN_LOCATION" }, 400);
  if (!place.live) return reply(directory.snapshot(place));
  return reply(await lookup(place, namespace));
}
