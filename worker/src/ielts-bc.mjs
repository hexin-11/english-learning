// Eiken is the British Council's Japanese partner. Its public schedule page
// links the monthly calendars it renders. Never infer a date from a weekday
// pattern, an unlisted file, another venue, or the UKVI / Life Skills grids.
const schedule = "https://www.eiken.or.jp/ielts/schedule/";
const pad = value => String(value).padStart(2, "0");
const attribute = (tag, name) => new RegExp('\\sdata-' + name + '\\s*=\\s*["\']([^"\']+)["\']', 'i').exec(tag)?.[1];

export function eikenFiles(html, startMonth) {
  const files = new Map();
  for (const [tag] of html.matchAll(/<div\b[^>]{0,1200}>/gi)) {
    const path = attribute(tag, "json");
    const file = /^\/ielts\/(?:inc\/schedule\/)?schedule_(20\d\d)_(0[1-9]|1[0-2])\.json(?:\?v=\d{1,20})?$/.exec(path);
    if (!file || file[1] !== attribute(tag, "year") || Number(file[2]) !== Number(attribute(tag, "month"))) continue;
    const key = file[1] + "-" + file[2];
    if (key >= startMonth) files.set(key, new URL(path, schedule).href);
  }
  return [...files].sort(([a], [b]) => a.localeCompare(b)).slice(0, 6);
}

export function parseEikenMonth(data, month, venue) {
  const calendar = data.months?.find(m => m.year + "-" + pad(m.month) === month);
  const rows = calendar?.cities?.flatMap(city => city.rows || []).filter(row =>
    row.venue === venue && /^IELTS\(AC(?:・GT)?\)$/.test(row.type));
  if (!rows?.length) throw new Error("NO_ACADEMIC_DATES");
  const result = new Set();
  const last = new Date(Date.UTC(Number(calendar.year), Number(calendar.month), 0)).getUTCDate();
  for (const row of rows) {
    for (let day = 1; day <= last; day++) {
      const flag = row.availability?.[day];
      if (flag === "○" || flag === "〇") result.add(month + "-" + pad(day));
      else if (flag !== "-") throw new Error("NO_LISTINGS");
    }
  }
  return [...result].sort();
}

async function read(url, signal) {
  const response = await fetch(url, {
    signal, redirect: "manual", cf: { cacheTtlByStatus: { "200": 1800, "400-599": 0 } },
    headers: { "User-Agent": "XiaoheStudyCalendar/1.0 (+https://hexin-11.github.io/english-learning/)" }
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(response.ok ? "EMPTY_RESPONSE" : "HTTP_" + response.status);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0, text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > 384 * 1024) throw new Error("PAGE_LIMIT");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function loadBritishCouncilDates(place, signal) {
  if (!place?.eikenVenue || place.source !== schedule || !place.live || place.provider !== "bc") {
    throw new Error("NO_LISTINGS");
  }
  const month = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date()).slice(0, 7);
  const files = eikenFiles(await read(schedule, signal), month);
  if (!files.length) throw new Error("NO_LISTINGS");
  const responses = await Promise.allSettled(files.map(async ([key, url]) => ({
    key, days: parseEikenMonth(JSON.parse(await read(url, signal)), key, place.eikenVenue)
  })));
  const valid = responses.filter(row => row.status === "fulfilled").map(row => row.value);
  if (!valid.length) throw responses[0].reason;
  return {
    computer: valid.flatMap(row => row.days), paper: [],
    publishedMonths: valid.map(row => row.key), partial: valid.length < files.length
  };
}
