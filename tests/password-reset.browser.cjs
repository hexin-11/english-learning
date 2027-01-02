// Run with node tests/password-reset.browser.cjs and an installed Chrome. No network or account needed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");

const root = path.resolve(__dirname, "..");
const site = "https://password-reset.test";
const first = "reader@example.test";
const second = "editor@example.test";

async function mockSite(context, cooldown) {
  // Load only the real form, its styles, translations and auth code. Never load js/config.js or the SDK.
  const files = new Set(["index.html", "css/style.css", "js/i18n.js", "js/cloud-sync.js"]);
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    const file = url.pathname.replace(/^\/(?:english-learning\/)?/, "") || "index.html";
    if (url.origin !== site || !files.has(file)) return route.abort();
    return route.fulfill({ path: path.join(root, file) });
  });
  await context.addInitScript(resetEmailCooldownSeconds => {
    window.APP_CONFIG = { supabaseUrl: "https://auth.test", supabasePublishableKey: "fake-key", resetEmailCooldownSeconds };
    window.resetCalls = [];
    window.passwordUpdates = [];
    window.supabase = {
      createClient: () => ({
        from: () => ({
          select() { return this; },
          eq() { return this; },
          upsert() { return this; },
          async single() { return { data: null, error: null }; },
          async limit() { return { data: [], error: null }; },
          async maybeSingle() { return { data: null, error: null }; }
        }),
        channel: () => ({
          on() { return this; },
          subscribe() { return this; },
          send() {}
        }),
        removeChannel() {},
        auth: {
          onAuthStateChange(callback) { window.emitAuth = callback; },
          async getSession() { return { data: { session: window.mockSession || null }, error: null }; },
          async resetPasswordForEmail(email, options) {
            window.resetCalls.push(email);
            window.resetRedirect = options.redirectTo;
            return { data: {}, error: window.resetError || null };
          },
          async updateUser() {
            window.passwordUpdates.push(window.mockSession?.user.id);
            return { data: { user: window.mockSession?.user }, error: null };
          }
        }
      })
    };
  }, cooldown);
}

async function checkResend(page, cooldown) {
  const email = page.locator("#account-reset-email");
  const send = page.locator("#account-send-reset");
  const status = page.locator("#cloud-status");
  const calls = () => page.evaluate(() => window.resetCalls);
  async function openReset() {
    await page.locator("#account-button").click();
    await page.locator("#account-login-email").fill(first);
    await page.locator("#account-forgot-password").click();
    assert.equal(await email.inputValue(), first);
  }
  async function checkCountdown(seconds) {
    assert.ok(await send.isDisabled(), "resending should be disabled during the countdown");
    assert.match(await send.innerText(), new RegExp(`\\b${seconds}\\b`));
  }
  async function checkBlocked(expected) {
    // Explicit form submission bypasses the disabled button and tests the submit handler itself.
    await page.locator("#account-reset-panel").evaluate(form => form.requestSubmit());
    assert.deepEqual(await calls(), expected);
  }

  await page.clock.install({ time: new Date("2027-01-01T00:00:00Z") });
  await page.goto(site + "/?v=test#lessons");
  await page.clock.pauseAt(new Date("2027-01-01T01:00:00Z"));
  await openReset();
  await send.click();
  assert.equal(await page.evaluate(() => window.resetRedirect), site + "/?auth=recovery");
  assert.equal(await status.getAttribute("data-kind"), "success");
  assert.match(await status.innerText(), /垃圾邮件/);
  assert.match(await status.innerText(), /Reset password/);
  await checkCountdown(cooldown);
  await checkBlocked([first]);
  await page.clock.runFor(1000);
  await checkCountdown(cooldown - 1);

  await page.reload();
  await openReset();
  await checkCountdown(cooldown - 1);
  await checkBlocked([]);
  await page.clock.runFor((cooldown - 1) * 1000);
  assert.ok(await send.isEnabled(), "resending should be available after expiry");

  await page.evaluate(() => {
    window.resetError = {
      status: 429, code: "over_email_send_rate_limit",
      message: "For security purposes, you can only request this after 44 seconds."
    };
  });
  await send.click();
  assert.match(await status.innerText(), /44\s*秒/);
  await checkCountdown(44);
  await checkBlocked([first]);
  await page.clock.runFor(1000);
  await checkCountdown(43);
  await email.fill(second);
  assert.ok(await send.isEnabled(), "a different email should have its own countdown");
  await page.evaluate(() => {
    // The word "generated" contains "rate" but does not indicate a rate limit.
    window.resetError = { status: 500, message: "SMTP server generated an error" };
  });
  await send.click();
  assert.equal(await status.getAttribute("data-kind"), "error");
  assert.match(await status.innerText(), /发送失败/);
  assert.doesNotMatch(await status.innerText(), /次数|频繁|过多|上限|\d+\s*秒/);
  assert.ok(await send.isEnabled());
  await email.fill(first);
  await checkCountdown(43);
  await checkBlocked([first, second]);
  await page.clock.runFor(43000);
  assert.ok(await send.isEnabled());
  await page.evaluate(() => { window.resetError = { status: 429, message: "Email rate limit exceeded" }; });
  await send.click();
  assert.match(await status.innerText(), /上限/);
  assert.doesNotMatch(await status.innerText(), /\d+\s*秒/);
}

async function checkEmailLinks(context) {
  const page = await context.newPage();
  const base = site + "/english-learning/";
  const template = fs.readFileSync(path.join(root, "supabase/templates/recovery.html"), "utf8");
  const verify = new URL("https://auth.test/auth/v1/verify");
  verify.searchParams.set("type", "recovery");
  verify.searchParams.set("token", "fixture-only");
  verify.searchParams.set("redirect_to", base + "?auth=recovery");
  // Use a new navigation so the fixture also intercepts the return to the site.
  await page.route(verify.href, route => route.fulfill({
    contentType: "text/html",
    body: '<script>location.replace(new URL(location.href).searchParams.get("redirect_to") + "#access_token=fixture-session&type=recovery")</script>'
  }));
  await page.addInitScript(() => {
    if (location.hash === "#access_token=fixture-session&type=recovery") {
      window.mockSession = { access_token: "fixture-session", user: { id: "recipient", email: "reader@example.test" } };
    }
  });
  for (const button of [true, false]) {
    await page.goto("about:blank");
    await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1">' +
      template.replaceAll("{{ .ConfirmationURL }}", verify.href.replaceAll("&", "&amp;")));
    const link = page.getByRole("link", { name: button ? "设置新密码" : verify.href, exact: true });
    assert.equal(await link.getAttribute("href"), verify.href);
    assert.ok(await link.isVisible());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (button) {
      assert.ok((await link.boundingBox()).height >= 44);
      await link.click();
    } else {
      await page.goto(await link.innerText(), { waitUntil: "commit" });
    }
    await page.locator("#account-recovery-password").fill("ExamplePass123!");
    await page.locator("#account-recovery-confirm").fill("ExamplePass123!");
    await page.locator("#account-save-recovery-password").click();
    await page.waitForURL(base);
    assert.deepEqual(await page.evaluate(() => window.passwordUpdates), ["recipient"]);
    assert.ok(await page.locator("#account-recovery").isHidden());
  }
  await page.close();
}

async function checkRecovery(page) {
  const form = page.locator("#account-recovery");
  const password = page.locator("#account-recovery-password");
  const confirm = page.locator("#account-recovery-confirm");
  const save = page.locator("#account-save-recovery-password");
  const status = page.locator("#cloud-status");
  const otherSession = { user: { id: "editor", email: second }, access_token: "mock-session" };
  const sample = "ExamplePass123!";
  async function emit(event) {
    await page.evaluate(({ event, email }) => {
      window.mockSession = { user: { id: "reader", email } };
      window.emitAuth(event, window.mockSession);
    }, { event, email: first });
    // Process the deferred auth callback before asserting form visibility.
    await page.clock.runFor(50);
  }

  // No URL hint. Only the SDK event can initiate this password change.
  await page.goto(site);
  assert.ok(await form.isHidden());
  await emit("PASSWORD_RECOVERY");
  assert.ok(await form.isVisible());
  await password.fill(sample);
  await emit("SIGNED_IN");
  assert.ok(await form.isVisible(), "a repeated sign-in for this user must preserve the recovery form");
  assert.equal(await password.inputValue(), sample);
  await confirm.fill(sample);
  await save.click();
  assert.deepEqual(await page.evaluate(() => window.passwordUpdates), ["reader"]);
  assert.ok(await form.isHidden());

  // A session can change while the user is typing, before the next SDK notification arrives.
  await page.reload();
  await emit("PASSWORD_RECOVERY");
  await password.fill(sample);
  await confirm.fill(sample);
  await page.evaluate(session => { window.mockSession = session; }, otherSession);
  await save.click();
  assert.deepEqual(await page.evaluate(() => window.passwordUpdates), []);
  assert.match(await status.innerText(), /已失效|已过期/);
  assert.ok(await form.isHidden());
  assert.equal(await password.inputValue(), "");

  // An expired link may leave a previous user's session intact. Even a direct form submit must fail.
  await page.addInitScript(session => { window.mockSession = session; }, otherSession);
  await page.goto(site + "/?auth=recovery#error=access_denied&error_code=otp_expired&error_description=Email+link+has+expired");
  await page.clock.runFor(50);
  assert.equal(await page.evaluate(() => window.CloudAuth.getState().userId), "editor");
  assert.ok(await status.isVisible());
  assert.match(await status.innerText(), /已失效|已过期/);
  assert.ok(await form.isHidden(), "an expired link must not open recovery for the signed-in user");
  await form.evaluate((node, value) => {
    node.querySelectorAll('input[type="password"]').forEach(input => { input.value = value; });
    node.requestSubmit();
  }, sample);
  await page.clock.runFor(50);
  assert.deepEqual(await page.evaluate(() => window.passwordUpdates), []);

  // A URL hint or an unrelated token does not prove recovery, even with a saved login.
  for (const fragment of ["", "#access_token=another-session&type=recovery"]) {
    await page.goto(site + "/?auth=recovery" + fragment);
    await page.clock.runFor(50);
    assert.ok(await form.isHidden());
    assert.match(await status.innerText(), /已失效|已过期/);
  }
  // If the SDK processed the link before the listener was attached, match the resulting session.
  await page.goto(site + "/?auth=recovery#access_token=mock-session&type=recovery");
  await page.clock.runFor(50);
  assert.ok(await form.isVisible());
  await page.evaluate(() => window.emitAuth("SIGNED_OUT", null));
  await page.clock.runFor(50);
  assert.ok(await form.isHidden());
}

(async () => {
  const browser = await chromium.launch({
    channel: "chrome", headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND"]
  });
  try {
    for (const [width, cooldown] of [[375, 10], [1280, 60]]) {
      const context = await browser.newContext({
        serviceWorkers: "block", locale: "zh-CN", viewport: { width, height: 812 }
      });
      await mockSite(context, cooldown);
      await checkEmailLinks(context);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.setDefaultTimeout(5000);
      await checkResend(page, cooldown);
      await checkRecovery(page);
      assert.deepEqual(errors, []);
      await context.close();
    }
    console.log("Password reset cooldown, delivery errors, recovery events and expired links passed.");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
