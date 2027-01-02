// Offline template checks only. No real recovery links or SMTP requests.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const template = fs.readFileSync(path.join(__dirname, "../supabase/templates/recovery.html"), "utf8");
const url = new URL("https://auth.example.test/auth/v1/verify");
url.searchParams.set("token", "example-only");
url.searchParams.set("type", "recovery");
url.searchParams.set("redirect_to", "https://app.example.test/english-learning/?auth=recovery");
const encoded = url.href.replaceAll("&", "&amp;");
const html = template.replaceAll("{{ .ConfirmationURL }}", encoded);
assert.doesNotMatch(html, /{{|}}|<(?:script|img|form|link|iframe)\b|url\s*\(/i);
const links = [...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>(.*?)<\/a>/gis)];
assert.equal(links.length, 2);
assert.deepEqual(links.map(link => link[1]), [encoded, encoded]);
assert.equal(links[0][2], "设置新密码");
assert.match(links[0][0], /background-color:#242424/);
assert.match(links[0][0], /;color:#ffffff/);
assert.equal(links[1][2], encoded);

// Removing all markup must leave the exact URL intact, including the redirect query.
const text = html.replace(/<[^>]*>/g, " ").replaceAll("&amp;", "&");
assert.ok(text.split(/\s+/).includes(url.href));
assert.match(text, /最新一封/);
assert.match(text, /勿转发/);
assert.match(text, /忽略/);
console.log("Password recovery email template checks passed.");
