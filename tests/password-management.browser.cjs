// Run with node tests/password-management.browser.cjs. No external network or real accounts.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright-core");

const site = "https://password-management.test";
const fixtures = {
  email: "reader@example.test",
  old: "Current-example-248!",
  next: "Revised-example-913!",
  wrong: "Incorrect-example-774!"
};

async function mockSite(context) {
  const files = new Set(["index.html", "css/style.css", "js/i18n.js", "js/cloud-sync.js"]);
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    const file = url.pathname.slice(1) || "index.html";
    if (url.origin !== site || !files.has(file)) return route.abort();
    return route.fulfill({ path: path.resolve(__dirname, "..", file) });
  });
  await context.addInitScript(sample => {
    window.APP_CONFIG = { supabaseUrl: "https://auth.test", supabasePublishableKey: "mock-only" };
    const reader = { user: { id: "reader", email: sample.email }, access_token: "mock-only" };
    const report = window.report = { checks: [], updates: [], logouts: [], leaked: false };
    const hasPassword = text => [sample.old, sample.next, sample.wrong].some(value => text.includes(value));
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (hasPassword(String(key) + String(value))) report.leaked = true;
      return setItem.call(this, key, value);
    };
    window.hasStoredPassword = () => report.leaked ||
      hasPassword(JSON.stringify(localStorage) + JSON.stringify(sessionStorage) + location.href);

    let main;
    window.supabase = {
      createClient(_url, _key, { auth }) {
        const primary = !main;
        const state = { session: primary && location.search === "?signed-in" ? reader : null };
        if (primary) main = state;
        return {
          from: () => ({
            select() { return this; }, eq() { return this; },
            upsert(row) {
              if (hasPassword(JSON.stringify(row))) report.leaked = true;
              return this;
            },
            async limit() { return { data: [], error: null }; },
            async maybeSingle() { return { data: null, error: null }; },
            async single() { return { data: null, error: null }; }
          }),
          channel: () => ({ on() { return this; }, subscribe() { return this; }, send() {} }),
          removeChannel() {},
          auth: {
            onAuthStateChange() {},
            async getSession() { return { data: { session: state.session }, error: null }; },
            async signInWithPassword({ email, password }) {
              report.checks.push({
                isolated: Boolean(!primary && auth.storageKey && auth.persistSession === false &&
                  auth.autoRefreshToken === false && auth.detectSessionInUrl === false),
                correct: email === sample.email && password === sample.old
              });
              if (email !== sample.email || password !== sample.old) {
                return { data: { session: null, user: null },
                  error: { code: "invalid_credentials", message: "Invalid login credentials", status: 400 } };
              }
              state.session = reader;
              // Simulate another tab switching the main account during verification.
              if (window.switchAccount) main.session = { user: { id: "editor", email: "editor@example.test" } };
              return { data: { session: reader, user: reader.user }, error: null };
            },
            async updateUser(fields) {
              report.updates.push({
                primary, id: state.session?.user.id, newMatches: fields.password === sample.next,
                currentMatches: fields.current_password === sample.old
              });
              return { data: { user: state.session?.user }, error: null };
            },
            async signOut(options) {
              if (state.session || primary) report.logouts.push({ primary, scope: options?.scope });
              state.session = null;
              return { error: null };
            }
          }
        };
      }
    };
  }, fixtures);
}

async function checkToggle(page, id) {
  const input = page.locator("#" + id);
  const eye = page.locator('button[aria-controls="' + id + '"]');
  assert.equal(await input.getAttribute("type"), "password");
  assert.equal(await input.getAttribute("autocomplete"), "current-password");
  await input.fill(fixtures.old);
  await eye.click();
  assert.equal(await input.getAttribute("type"), "text");
  assert.equal(await eye.getAttribute("aria-pressed"), "true");
  assert.equal(await input.inputValue(), fixtures.old);
  await eye.click();
  assert.equal(await input.getAttribute("type"), "password");
  assert.equal(await eye.getAttribute("aria-pressed"), "false");
}

async function checkLogin(page) {
  await page.clock.install();
  await page.goto(site);
  await page.locator("#account-button").click();
  const ids = await page.locator('#account-dialog input[type="password"]').evaluateAll(nodes => nodes.map(n => n.id));
  for (const id of ids) {
    const eye = page.locator('button[aria-controls="' + id + '"]');
    assert.equal(await eye.count(), 1, id + " needs its own visibility button");
    assert.equal(await eye.getAttribute("type"), "button");
  }
  await checkToggle(page, "account-login-password");
  const eye = page.locator('button[aria-controls="account-login-password"]');
  await eye.click();
  await page.clock.fastForward(15100);
  assert.equal(await page.locator("#account-login-password").getAttribute("type"), "password");
  await eye.click();
  await page.locator("#account-dialog-close").click();
  await page.waitForFunction(() => {
    const input = document.getElementById("account-login-password");
    return input.type === "password" && input.value === "";
  });
  assert.equal(await page.evaluate(() => window.hasStoredPassword()), false);
}

async function checkForgot(page, signedIn, current) {
  const forgot = page.locator(signedIn ? "#account-settings-forgot" : "#account-change-login-forgot");
  await forgot.click();
  const email = page.locator("#account-reset-email");
  assert.ok(await email.isVisible());
  assert.equal(await email.inputValue(), fixtures.email);
  assert.equal(await email.evaluate(input => input.readOnly), signedIn);
  assert.equal(await current.inputValue(), "", "switching to recovery should discard entered passwords");
  await page.locator("#account-reset-back").click();
  assert.ok(await email.isHidden());
  if (!signedIn) {
    assert.ok(await page.locator("#account-login-panel").isVisible());
    assert.equal(await page.locator("#account-login-email").inputValue(), fixtures.email);
    await page.locator("#account-login-change-password").click();
    assert.equal(await page.locator("#account-change-login-email").inputValue(), fixtures.email);
  }
  assert.ok(await current.isVisible());
}

async function checkChange(page, signedIn, switchAccount = false) {
  await page.goto(site + (signedIn ? "/?signed-in" : "/"));
  await page.locator("#account-button").click();
  if (signedIn) {
    await page.locator("#account-open-password").click();
    const email = page.locator("#account-password-email");
    assert.equal(await email.inputValue(), fixtures.email);
    assert.ok(await email.evaluate(node => node.readOnly));
  } else {
    await page.locator("#account-login-email").fill(fixtures.email);
    await page.locator("#account-login-change-password").click();
    await page.locator("#account-change-login-email").fill(fixtures.email);
  }
  const currentId = signedIn ? "account-current-password" : "account-change-login-current";
  const current = page.locator("#" + currentId);
  const next = page.locator(signedIn ? "#account-new-password" : "#account-change-login-new");
  const confirm = page.locator(signedIn ? "#account-new-password-confirm" : "#account-change-login-confirm");
  const save = page.locator(signedIn ? "#account-update-password" : "#account-change-login-submit");
  const status = page.locator("#cloud-status");
  assert.equal(await current.inputValue(), "");
  await checkToggle(page, currentId);
  assert.ok(await page.locator("#account-dialog").evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  if (!switchAccount) await checkForgot(page, signedIn, current);
  async function submit(password, confirmation = fixtures.next) {
    await current.fill(password);
    await next.fill(fixtures.next);
    await confirm.fill(confirmation);
    await save.click();
  }
  await submit(fixtures.old, fixtures.wrong);
  assert.deepEqual(await page.evaluate(() => window.report.checks), [], "reject mismatched passwords locally");
  await submit(fixtures.wrong);
  assert.equal(await status.getAttribute("data-kind"), "error");
  assert.deepEqual(await page.evaluate(() => window.report.updates), []);
  await page.evaluate(value => { window.switchAccount = value; }, switchAccount);
  await submit(fixtures.old);
  const { checks, updates, logouts } = await page.evaluate(() => window.report);
  assert.deepEqual(checks, [{ isolated: true, correct: false }, { isolated: true, correct: true }]);
  assert.deepEqual(logouts, [{ primary: false, scope: "local" }]);
  if (switchAccount) {
    assert.deepEqual(updates, [], "a different active account must block the update");
  } else {
    assert.equal(updates.length, 1);
    assert.equal(updates[0].primary, signedIn);
    assert.equal(updates[0].id, "reader");
    assert.ok(updates[0].newMatches);
    assert.ok(updates[0].currentMatches);
    assert.equal(await status.getAttribute("data-kind"), "success");
    for (const input of [current, next, confirm]) assert.equal(await input.inputValue(), "");
    assert.equal(await page.evaluate(() => window.CloudAuth.getState().userId || ""), signedIn ? "reader" : "");
  }
  assert.equal(await page.evaluate(() => window.hasStoredPassword()), false);
}

(async () => {
  const browser = await chromium.launch({
    channel: "chrome", headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND"]
  });
  try {
    for (const width of [375, 1280]) {
      const context = await browser.newContext({
        serviceWorkers: "block", locale: "zh-CN", viewport: { width, height: 812 }
      });
      await mockSite(context);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.setDefaultTimeout(5000);
      await checkLogin(page);
      await checkChange(page, false);
      await checkChange(page, true);
      await checkChange(page, true, true);
      assert.deepEqual(errors, []);
      await context.close();
      console.log("Password visibility, temporary verification and account isolation passed at " + width + "px.");
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
