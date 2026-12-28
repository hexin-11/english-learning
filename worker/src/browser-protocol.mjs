import catalogue from "../../data/ielts-dates.js";
import practice from "../../data/ielts-practice.js";

// A request selects an existing catalogue entry. It can never supply a URL,
// credentials, navigation instructions, a script or a filesystem path.
export const BROWSER_TIMEOUT = 45_000;
export const BROWSER_REQUEST_BYTES = 2_048;
export const BROWSER_REPLY_BYTES = 32_768;

const locations = new Map(catalogue.locations.map(place => [place.id, place]));
const papers = new Map(practice.map(paper => [paper.id, paper]));
const pages = new Map([
  ["academic", "https://ielts.org/take-a-test/preparation-resources/sample-test-questions/academic-test"],
  ["general", "https://ielts.org/take-a-test/preparation-resources/sample-test-questions/general-training-test"],
  ["listening", papers.get("l01").source],
  ["reading", "https://ielts.idp.com/thailand/prepare/article-academic-reading-free-practice-questions"],
  ["writing", "https://ielts.idp.com/thailand/prepare/article-academic-writing-free-practice-questions"],
  ["speaking", papers.get("s01").source]
]);
const fields = new Map([["pdf", "pdf"], ["answers", "answerUrl"], ["audio", "audio"]]);
const links = new Set([...pages.values(), ...practice.flatMap(p => [p.pdf, p.source, p.answerUrl, p.audio]).filter(Boolean)]);

function exact(obj, keys) {
  return obj !== null && typeof obj === "object" && !Array.isArray(obj)
    && keys.length === Object.keys(obj).length && keys.every(key => Object.hasOwn(obj, key));
}
function line(value, limit) {
  return typeof value === "string" && value.length <= limit && value.trim().length > 0
    && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]|https?:\/\/|javascript:/i.test(value);
}
function date(value) {
  return typeof value === "string" && /^20\d\d-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
}

export function validBrowserRequest(body, allowCheck = false) {
  switch (body?.action) {
    case "check":
      return allowCheck === true && exact(body, ["action"]);
    case "read":
      return exact(body, ["action", "page"]) && pages.has(body.page);
    case "dates":
      return locations.has(body.location) && (exact(body, ["action", "location"]) ||
        (exact(body, ["action", "location", "month"]) && typeof body.month === "string"
          && /^20\d\d-(?:0[1-9]|1[0-2])$/.test(body.month)));
    case "resource":
      return exact(body, ["action", "setId", "kind"]) && fields.has(body.kind)
        && Boolean(papers.get(body.setId)?.[fields.get(body.kind)]);
    default: return false;
  }
}

// Metadata for the desktop executor. The relay never accepts a target object.
export function browserTarget(body) {
  if (!validBrowserRequest(body, true)) throw new Error("INVALID_BROWSER_REQUEST");
  if (body.action === "read") return { source: pages.get(body.page) };
  if (body.action === "resource") {
    const paper = papers.get(body.setId);
    return { source: paper.source, url: paper[fields.get(body.kind)], title: [paper.topic, paper.title].filter(Boolean).join(" · ") };
  }
  if (body.action === "dates") {
    const place = locations.get(body.location);
    return { source: place.sources?.[body.month] || place.source, place };
  }
  return {};
}

export function publicBrowserLink(url) {
  // Only display published catalogue links and IELTS's static question files.
  // These links are never automatically opened by the desktop.
  return typeof url === "string" && url.length <= 500 && (links.has(url)
    || /^https:\/\/ielts\.org\/cdn\/(?:[a-z0-9_-]+\/)+[a-z0-9._-]+\.(?:pdf|mp3)$/i.test(url));
}

export function validBrowserResult(body, result) {
  if (!validBrowserRequest(body, true) || result?.provider !== "playwright" || result.action !== body.action) return false;
  if (body.action === "check") return exact(result, ["action", "provider"]);
  const target = browserTarget(body);
  const common = ["action", "provider", "title", "source"];
  if (result.source !== target.source || !line(result.title, 180)) return false;
  if (body.action === "resource") {
    return exact(result, [...common, "url", "kind", "setId"]) && result.setId === body.setId
      && result.kind === body.kind && result.url === target.url && result.title === target.title;
  }
  if (body.action === "read") {
    return exact(result, [...common, "links", "text"]) && line(result.text, 1_200)
      && Array.isArray(result.links) && result.links.length <= 8
      && result.links.every(link => exact(link, ["title", "url"])
        && publicBrowserLink(link.url) && line(link.title, 120));
  }
  const validDates = dates => Array.isArray(dates) && dates.length <= 366 &&
    dates.every((day, i) => date(day) && (!body.month || day.startsWith(body.month + "-"))
      && (!i || dates[i - 1] < day));
  return exact(result, [...common, "location", "computer", "paper", "asOf", "partial", "stale"])
    && result.location === body.location && date(result.asOf) && typeof result.partial === "boolean"
    && typeof result.stale === "boolean" && (target.place.live || result.stale)
    && validDates(result.computer) && validDates(result.paper);
}
