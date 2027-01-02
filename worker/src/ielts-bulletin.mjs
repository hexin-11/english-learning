// Mainland BC announcements can be image-only. Only a checked quarterly
// announcement establishes the published horizon. Never fabricate city dates.
const press = "https://www.chinaielts.org/press-office";
const pad = n => String(n).padStart(2, "0");
const visible = html => html.replace(/<[^>]*>/g, " ").replace(/&nbsp;|\s+/g, " ").trim();

export function latestBulletin(html) {
  const matches = [];
  for (const [, slug, raw] of html.matchAll(/<a\b[^>]*\bhref=["'](?:https:\/\/www\.chinaielts\.org)?\/press-office\/([\w-]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const title = visible(raw).slice(0, 110);
    const range = /(20\d\d)年\s*(\d{1,2})\s*月?\s*[-—至–]\s*(\d{1,2})月.{0,16}雅思.{0,16}(?:公布|开放报名)/.exec(title);
    if (!range || /取消/.test(title)) continue;
    const [, y, start, end] = range;
    if (+start < 1 || +end > 12 || +end - +start !== 2) continue;
    matches.push({ start: y + "-" + pad(start), end: y + "-" + pad(end), url: press + "/" + slug });
  }
  return matches.sort((a, b) => b.end.localeCompare(a.end))[0];
}

export function tableDates(html, period) {
  const text = visible(html);
  const count = Number(/全国共\s*(\d{1,3})\s*个考期/.exec(text)?.[1]);
  if (!count) return [];
  for (const [table] of html.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)) {
    if (/UKVI|生活技能|纸笔/.test(visible(table))) continue;
    const rows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(m =>
      [...m[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell => visible(cell[1])));
    const col = rows[0]?.findIndex(c => /^(?:机考|笔试|考试)(?:日期|时间)$/.test(c)) ?? -1;
    if (col < 0) continue;
    const result = new Set();
    for (const cells of rows.slice(1)) {
      const m = /^(20\d\d)[年./-](\d{1,2})[月./-](\d{1,2})日?(?:\s|$)/.exec(cells[col] || "");
      if (!m) continue;
      const day = m[1] + "-" + pad(m[2]) + "-" + pad(m[3]);
      if (day.slice(0, 7) >= period.start && day.slice(0, 7) <= period.end &&
        Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10) === day) result.add(day);
    }
    if (result.size === count) return [...result].sort();
  }
  return [];
}

async function page(url, signal) {
  const response = await fetch(url, { signal, redirect: "manual", headers: { Accept: "text/html" } });
  if (!response.ok || !response.body) throw new Error("HTTP_" + response.status);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let n = 0, html = "";
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (done) return html + decoder.decode();
      n += value.length;
      if (n > 640 * 1024) throw new Error("PAGE_LIMIT");
      html += decoder.decode(value, { stream: true });
    }
  } finally { await reader.cancel().catch(() => {}); }
}

export async function loadMainlandBulletin(place, signal) {
  const bulletin = latestBulletin(await page(press, signal));
  if (!bulletin || bulletin.end < "2027-03") throw new Error("NO_LISTINGS");
  const article = await page(bulletin.url, signal);
  const html = article.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  const days = tableDates(html, bulletin);
  if (days.length) return { bulletin, computer: days, paper: [], publishedMonths: [...new Set(days.map(d => d.slice(0, 7)))] };
  // The 65 dates in this specific image have been transcribed and checked.
  const known = bulletin.url === place.source && /全国共\s*65\s*个考期/.test(visible(html)) &&
    html.includes("e45bb2a1-a6e7-4f1d-a42f-b890d93fbe12");
  return { bulletin, computer: place.computer, paper: place.paper, partial: !known, asOf: place.asOf };
}
