(function () {
  "use strict";

  const SDK_URL = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2";
  const TABLE_NAME = "user_snapshots";
  const PROFILE_TABLE = "profiles";
  const CONTENT_TABLE = "site_content";
  const PUBLIC_LESSONS_KEY = "official_lessons";
  const WORKSPACE = window.AccountWorkspace;
  const SYNC_CORE = window.CloudSyncCore;
  const META_KEY = WORKSPACE?.metaKey || "hexin-cloud-sync-meta:v1";
  const ROLE_KEY = "hexin-auth-role:v1";
  const PRIVATE_LESSON_OWNERS_KEY = "hexin-private-lesson-owners:v1";
  const REMEMBER_LOGIN_KEY = "hexin-auth-remember:v1";
  const REMEMBER_LOGIN_MS = 30 * 24 * 60 * 60 * 1000;
  const RESET_WAIT_KEY = "hexin-reset-waits:v1";
  const RESET_WAIT_SECONDS = Number(window.APP_CONFIG?.resetEmailCooldownSeconds) || 60;
  const SYNC_KEYS = WORKSPACE?.dataKeys || [
    "hexin-english-learning:v1",
    "hexin-english-imported-lessons:v1",
    "hexin-lesson-edits:v1",
    "hexin-xiaohe-chat:v1",
    "hexin-xiaohe-memory:v1",
    "hexin-profile:v1",
    "hexin-spelling-preferences:v1",
    "hexin-assessment-history:v1",
    "hexin-word-image-choices:v2",
    "hexin-calendar-events:v1",
    "hexin-ielts-results:v1",
    "hexin-study-plan:v1"
  ];
  const UPLOAD_DELAY_MS = 1200;
  const AUTO_SYNC_POLL_MS = 15000;
  const FOREGROUND_SYNC_THROTTLE_MS = 2000;

  let client = null;
  let initializingClient = false;
  let activeUser = null;
  let activeRole = readRoleHint();
  let activeOwnsPrivateLessons = readPrivateLessonOwnerHint();
  let roleStatus = "checking";
  let legacyOwnerLookup = false;
  let verifiedVoiceOwner = "";
  let voiceProbe = null;
  let vectorMode = "";
  let vectorOwner = "";
  let initializedUserId = "";
  let pendingCloudRow = null;
  let recoveryUserId = "";
  let revealedPassword = null;
  let revealTimer = 0;
  let passwordChangePending = false;
  let resetTimer = 0;
  const resetDeadlines = new Map();
  let uploadTimer = 0;
  let backgroundSyncTimer = 0;
  let pollTimer = 0;
  let syncChannel = null;
  let syncInFlight = false;
  let lastBackgroundSyncAt = 0;
  let busy = false;
  let authPersistenceMode = "session";
  let authPersistenceExpiresAt = 0;
  let authPersistenceInitialized = false;
  const authStorageKeys = new Set();

  function $(selector) {
    return document.querySelector(selector);
  }

  function t(key, variables) {
    return window.SiteI18n?.t?.(`cloud.${key}`, variables) || key;
  }

  function storageGet(storage, key) {
    try { return storage?.getItem?.(key) || null; } catch (_error) { return null; }
  }

  function storageSet(storage, key, value) {
    try { storage?.setItem?.(key, value); return true; } catch (_error) { return false; }
  }

  function storageRemove(storage, key) {
    try { storage?.removeItem?.(key); } catch (_error) { /* no-op */ }
  }

  function initializeAuthPersistence() {
    if (authPersistenceInitialized) return;
    authPersistenceInitialized = true;
    try {
      const saved = JSON.parse(window.localStorage.getItem(REMEMBER_LOGIN_KEY) || "null");
      const expiresAt = Number(saved?.expiresAt) || 0;
      if (saved?.enabled === true && expiresAt > Date.now()) {
        authPersistenceMode = "persistent";
        authPersistenceExpiresAt = expiresAt;
        return;
      }
    } catch (_error) {
      // 无效配置会在下面清理，并退回当前浏览器会话。
    }
    storageRemove(window.localStorage, REMEMBER_LOGIN_KEY);
    authPersistenceMode = "session";
    authPersistenceExpiresAt = 0;
  }

  function authPersistenceSnapshot() {
    initializeAuthPersistence();
    return { mode: authPersistenceMode, expiresAt: authPersistenceExpiresAt };
  }

  function prepareAuthPersistence(remember) {
    initializeAuthPersistence();
    authPersistenceMode = remember ? "persistent" : "session";
    authPersistenceExpiresAt = remember ? Date.now() + REMEMBER_LOGIN_MS : 0;
  }

  function migrateAuthStorage(remember) {
    for (const key of authStorageKeys) {
      const localValue = storageGet(window.localStorage, key);
      const sessionValue = storageGet(window.sessionStorage, key);
      const value = remember ? (localValue || sessionValue) : (sessionValue || localValue);
      if (value) {
        storageSet(remember ? window.localStorage : window.sessionStorage, key, value);
      }
      storageRemove(remember ? window.sessionStorage : window.localStorage, key);
    }
  }

  function commitAuthPersistence(remember) {
    prepareAuthPersistence(remember);
    migrateAuthStorage(remember);
    if (remember) {
      storageSet(window.localStorage, REMEMBER_LOGIN_KEY, JSON.stringify({
        enabled: true,
        expiresAt: authPersistenceExpiresAt
      }));
    } else {
      storageRemove(window.localStorage, REMEMBER_LOGIN_KEY);
    }
  }

  function restoreAuthPersistence(snapshot) {
    authPersistenceMode = snapshot?.mode === "persistent" ? "persistent" : "session";
    authPersistenceExpiresAt = Number(snapshot?.expiresAt) || 0;
  }

  function forgetAuthPersistence() {
    authPersistenceMode = "session";
    authPersistenceExpiresAt = 0;
    storageRemove(window.localStorage, REMEMBER_LOGIN_KEY);
    migrateAuthStorage(false);
    for (const key of authStorageKeys) {
      storageRemove(window.localStorage, key);
      storageRemove(window.sessionStorage, key);
    }
  }

  function createAuthStorage() {
    initializeAuthPersistence();
    return {
      getItem(key) {
        authStorageKeys.add(key);
        if (authPersistenceMode === "persistent") {
          if (authPersistenceExpiresAt > Date.now()) {
            return storageGet(window.localStorage, key);
          }
          authPersistenceMode = "session";
          authPersistenceExpiresAt = 0;
          storageRemove(window.localStorage, REMEMBER_LOGIN_KEY);
          storageRemove(window.localStorage, key);
          storageRemove(window.sessionStorage, key);
          return null;
        }

        const sessionValue = storageGet(window.sessionStorage, key);
        if (sessionValue) return sessionValue;

        // 旧版本曾把登录状态永久保存在 localStorage。首次升级时只迁移到
        // 当前标签页，避免用户在未勾选的情况下继续长期自动登录。
        const legacyValue = storageGet(window.localStorage, key);
        if (!legacyValue) return null;
        storageSet(window.sessionStorage, key, legacyValue);
        storageRemove(window.localStorage, key);
        return legacyValue;
      },
      setItem(key, value) {
        authStorageKeys.add(key);
        const persistent = authPersistenceMode === "persistent"
          && authPersistenceExpiresAt > Date.now();
        storageSet(persistent ? window.localStorage : window.sessionStorage, key, value);
        storageRemove(persistent ? window.sessionStorage : window.localStorage, key);
      },
      removeItem(key) {
        authStorageKeys.add(key);
        storageRemove(window.localStorage, key);
        storageRemove(window.sessionStorage, key);
        storageRemove(window.localStorage, REMEMBER_LOGIN_KEY);
      }
    };
  }

  function readRoleHint() {
    try {
      return window.localStorage.getItem(ROLE_KEY) === "admin" ? "admin" : "user";
    } catch (_error) {
      return "user";
    }
  }

  function readPrivateLessonOwners() {
    try {
      const value = JSON.parse(window.localStorage.getItem(PRIVATE_LESSON_OWNERS_KEY) || "[]");
      return Array.isArray(value) ? value.filter((item) => typeof item === "string" && item) : [];
    } catch (_error) {
      return [];
    }
  }

  function readPrivateLessonOwnerHint(userId) {
    const targetUserId = String(userId || WORKSPACE?.currentOwner?.() || "").trim();
    return Boolean(targetUserId && readPrivateLessonOwners().includes(targetUserId));
  }

  function rememberPrivateLessonOwner(userId, ownsPrivateLessons) {
    const targetUserId = String(userId || "").trim();
    if (!targetUserId) return;
    const owners = new Set(readPrivateLessonOwners());
    if (ownsPrivateLessons) owners.add(targetUserId);
    else owners.delete(targetUserId);
    try { window.localStorage.setItem(PRIVATE_LESSON_OWNERS_KEY, JSON.stringify([...owners])); } catch (_error) { /* no-op */ }
  }

  function setRole(role, status) {
    activeRole = role === "admin" ? "admin" : "user";
    roleStatus = status || "ready";
    try { window.localStorage.setItem(ROLE_KEY, activeRole); } catch (_error) { /* no-op */ }
  }

  function dispatchAuthState() {
    window.dispatchEvent(new CustomEvent("hexin:auth-changed", {
      detail: {
        signedIn: Boolean(activeUser),
        userId: activeUser?.id || "",
        email: activeUser?.email || "",
        role: activeRole,
        roleStatus,
        ownsPrivateLessons: activeOwnsPrivateLessons,
        canUseDesktopVoice: canUseDesktop(),
        canUseDesktopBrowser: canUseBrowser()
      }
    }));
  }

  function configured() {
    const config = window.APP_CONFIG || {};
    return Boolean(
      typeof config.supabaseUrl === "string" && config.supabaseUrl.trim() &&
      typeof config.supabasePublishableKey === "string" && config.supabasePublishableKey.trim()
    );
  }

  function reloadWorkspace() {
    if (window.location.hash === "#admin") window.location.hash = "#home";
    window.location.reload();
  }

  function wechatConfigured() {
    const provider = window.APP_CONFIG?.wechatProvider;
    return typeof provider === "string" && provider.trim().startsWith("custom:");
  }

  function readMeta() {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(META_KEY) || "{}");
      return {
        userId: typeof parsed.userId === "string" ? parsed.userId : "",
        localRevisionAt: Number(parsed.localRevisionAt) || 0,
        syncedRevisionAt: Number(parsed.syncedRevisionAt) || 0,
        lastSyncedAt: Number(parsed.lastSyncedAt) || 0,
        lastCloudUpdatedAt: typeof parsed.lastCloudUpdatedAt === "string" ? parsed.lastCloudUpdatedAt : "",
        lastCloudFingerprint: typeof parsed.lastCloudFingerprint === "string" ? parsed.lastCloudFingerprint : ""
      };
    } catch (_error) {
      return { userId: "", localRevisionAt: 0, syncedRevisionAt: 0, lastSyncedAt: 0, lastCloudUpdatedAt: "", lastCloudFingerprint: "" };
    }
  }

  function writeMeta(meta) {
    try {
      window.localStorage.setItem(META_KEY, JSON.stringify(meta));
    } catch (_error) {
      // 同步仍可在当前会话继续，下一次打开时会重新核对云端版本。
    }
  }

  function readSnapshot() {
    const entries = {};
    for (const key of SYNC_KEYS) entries[key] = window.localStorage.getItem(key);
    return { schemaVersion: 1, entries };
  }

  function validSnapshot(value) {
    return SYNC_CORE?.validSnapshot?.(value)
      ?? Boolean(value && value.schemaVersion === 1 && value.entries && typeof value.entries === "object");
  }

  function snapshotFingerprint(snapshot) {
    return SYNC_CORE?.snapshotFingerprint?.(snapshot, SYNC_KEYS) || "";
  }

  function restoreSnapshot(snapshot) {
    if (!validSnapshot(snapshot)) throw new Error("INVALID_CLOUD_DATA");
    const before = readSnapshot();
    try {
      for (const key of SYNC_KEYS) {
        const value = snapshot.entries[key];
        if (typeof value === "string") window.localStorage.setItem(key, value);
        else window.localStorage.removeItem(key);
      }
    } catch (error) {
      for (const key of SYNC_KEYS) {
        const value = before.entries[key];
        if (typeof value === "string") window.localStorage.setItem(key, value);
        else window.localStorage.removeItem(key);
      }
      throw error;
    }
    // Unlike local edits, a cloud restore must not schedule a new upload.
    const keys = SYNC_KEYS.filter(key => before.entries[key] !== (snapshot.entries[key] ?? null));
    if (keys.length) window.dispatchEvent(new CustomEvent("hexin:snapshot-restored", { detail: { keys } }));
  }

  function setStatus(message, kind) {
    const element = $("#cloud-status");
    if (!element) return;
    element.textContent = message || "";
    element.dataset.kind = kind || "info";
    delete element.dataset.resetWait;
    if ((kind === "error" || kind === "success") && $("#account-dialog")?.open) {
      element.scrollIntoView({ block: "nearest" });
    }
  }

  function setIndicator(status) {
    const dot = $("#account-status-dot");
    if (!dot) return;
    // A sync error or offline connection does not end the account session.
    dot.dataset.signedIn = String(Boolean(activeUser));
    dot.dataset.status = status;
  }

  function setBusy(nextBusy) {
    busy = nextBusy;
    [
      "#account-password-sign-in",
      "#account-password-sign-up",
      "#account-save-recovery-password",
      "#account-update-email",
      "#account-update-password",
      "#account-change-login-submit",
      "#account-sign-out",
      "#sync-now",
      "#sync-download",
      "#sync-upload"
    ].forEach((selector) => {
      const button = $(selector);
      if (button) button.disabled = busy;
    });
    updateResetButton();
  }

  function updateLastSync() {
    const element = $("#account-last-sync");
    if (!element) return;
    const meta = readMeta();
    if (!meta.lastSyncedAt) {
      element.textContent = t("notSynced");
      return;
    }
    const formatted = new Intl.DateTimeFormat(document.documentElement.lang || "zh-CN", {
      dateStyle: "medium",
      timeStyle: "short"
    }).format(new Date(meta.lastSyncedAt));
    element.textContent = t("lastSync", { time: formatted });
  }

  function showUnconfigured() {
    $("#cloud-unconfigured").hidden = false;
    $("#account-auth-form").hidden = true;
    $("#account-session").hidden = true;
    $("#account-settings").hidden = true;
    $("#account-recovery").hidden = true;
    $("#account-button-label").textContent = t("localOnly");
    setIndicator("local");
    setStatus(t("localStatus"));
  }

  function showSignedOut() {
    maskPasswords(true);
    $("#cloud-unconfigured").hidden = true;
    $("#account-auth-form").hidden = false;
    $("#account-session").hidden = true;
    $("#account-settings").hidden = true;
    $("#account-recovery").hidden = true;
    $("#sync-choice").hidden = true;
    $("#account-button-label").textContent = t("signIn");
    setIndicator("local");
    setStatus(t("signedOutStatus"));
    recoveryUserId = "";
    const roleBadge = $("#account-role-badge");
    const adminLink = $("#open-admin-console");
    if (roleBadge) roleBadge.hidden = true;
    if (adminLink) adminLink.hidden = true;
    setAuthView("login");
  }

  function showSignedIn() {
    maskPasswords(true);
    $("#cloud-unconfigured").hidden = true;
    $("#account-auth-form").hidden = true;
    $("#account-reset-panel").hidden = true;
    $("#account-session").hidden = false;
    $("#account-settings").hidden = true;
    $("#account-recovery").hidden = true;
    $("#account-user-email").textContent = activeUser?.email || t("account");
    $("#account-button-label").textContent = activeRole === "admin" ? t("admin") : t("account");
    const roleBadge = $("#account-role-badge");
    const adminLink = $("#open-admin-console");
    if (roleBadge) {
      roleBadge.textContent = activeRole === "admin" ? t("adminRole") : t("userRole");
      roleBadge.dataset.role = activeRole;
      roleBadge.hidden = false;
    }
    if (adminLink) adminLink.hidden = activeRole !== "admin";
    setIndicator("online");
    updateLastSync();
  }

  function showConflict(row) {
    pendingCloudRow = row;
    $("#sync-choice").hidden = false;
    $("#sync-now").hidden = true;
    setStatus(t("chooseVersion"));
    const dialog = $("#account-dialog");
    if (dialog && !dialog.open) dialog.showModal();
  }

  function clearConflict() {
    pendingCloudRow = null;
    $("#sync-choice").hidden = true;
    $("#sync-now").hidden = false;
  }

  function isRateLimit(error) {
    return error?.status === 429 || ["over_request_rate_limit", "over_email_send_rate_limit"].includes(error?.code)
      || /\brate[ _-]?limit|too many requests/i.test(error?.message || "");
  }

  function friendlyError(error) {
    const message = String(error?.message || "").toLowerCase();
    if (message.includes("sdk_load_failed")) return t("networkError");
    if (message.includes("invalid login credentials")) return t("invalidLogin");
    if (message.includes("email not confirmed")) return t("confirmEmail");
    if (message.includes("user already registered") || message.includes("user_already_registered")) return t("alreadyRegistered");
    if (message.includes("password") && (message.includes("weak") || message.includes("short"))) return t("passwordTooShort");
    if (message.includes("new password should be different")) return t("passwordMustChange");
    if (message.includes("token") && (message.includes("expired") || message.includes("invalid"))) return t("invalidCode");
    if (isRateLimit(error)) return t("tooManyRequests");
    if (message.includes("custom_provider_not_found") || message.includes("provider is not enabled")) return t("wechatUnavailable");
    if (message.includes("failed to fetch") || message.includes("network")) return t("networkError");
    if (message.includes("user_snapshots") || message.includes("relation")) return t("schemaMissing");
    if (message.includes("admin_required")) return t("adminRequired");
    if (error?.message === "INVALID_CLOUD_DATA") return t("invalidCloudData");
    return error?.message || t("genericError");
  }

  function loadSdk() {
    if (window.supabase?.createClient) return Promise.resolve(window.supabase);
    return new Promise((resolve, reject) => {
      const existing = document.querySelector('script[data-supabase-sdk="true"]');
      if (existing) {
        existing.addEventListener("load", () => resolve(window.supabase), { once: true });
        existing.addEventListener("error", () => reject(new Error("SDK_LOAD_FAILED")), { once: true });
        return;
      }
      const script = document.createElement("script");
      script.src = SDK_URL;
      script.async = true;
      script.dataset.supabaseSdk = "true";
      const failed = () => {
        // A failed script never fires load again when the device comes online.
        script.remove();
        reject(new Error("SDK_LOAD_FAILED"));
      };
      script.onload = () => window.supabase?.createClient ? resolve(window.supabase) : failed();
      script.onerror = failed;
      document.head.append(script);
    });
  }

  async function fetchActiveRole() {
    if (!client || !activeUser) {
      setRole("user", "signed-out");
      activeOwnsPrivateLessons = false;
      return activeRole;
    }
    const user = activeUser;
    let result = await client
      .from(PROFILE_TABLE)
      .select("role, owns_private_lessons")
      .eq("user_id", user.id)
      .maybeSingle();
    if (activeUser !== user) return activeRole;
    const legacy = Boolean(result.error && String(result.error.message || "").includes("owns_private_lessons"));
    if (legacy) {
      const legacyResult = await client
        .from(PROFILE_TABLE)
        .select("role")
        .eq("user_id", user.id)
        .maybeSingle();
      if (activeUser !== user) return activeRole;
      result = legacyResult.error
        ? legacyResult
        : {
            data: {
              ...legacyResult.data,
              owns_private_lessons: String(activeUser.email || "").trim().toLowerCase() === "hexin20021111@gmail.com"
            },
            error: null
          };
    }
    // Old schemas infer lesson access by email. That hint must never enable voice uploads.
    legacyOwnerLookup = legacy;
    if (result.error) {
      setRole("user", "schema-missing");
      activeOwnsPrivateLessons = readPrivateLessonOwnerHint(activeUser.id);
      return activeRole;
    }
    setRole(result.data?.role, "ready");
    activeOwnsPrivateLessons = Boolean(result.data?.owns_private_lessons);
    rememberPrivateLessonOwner(activeUser.id, activeOwnsPrivateLessons);
    return activeRole;
  }

  async function fetchPublicContent() {
    if (!client) return { row: null, error: new Error("CLOUD_NOT_READY") };
    const result = await client
      .from(CONTENT_TABLE)
      .select("content, updated_at, updated_by")
      .eq("content_key", PUBLIC_LESSONS_KEY)
      .maybeSingle();
    return { row: result.data || null, error: result.error || null };
  }

  async function refreshPublicLessons(options) {
    const result = await fetchPublicContent();
    if (result.error) return result;
    if (result.row && window.PublicLessons?.applyRemote) {
      window.PublicLessons.applyRemote(result.row, { reload: options?.reload !== false });
    }
    return result;
  }

  async function publishOfficialLessons(lessons) {
    if (!client || !activeUser || activeRole !== "admin") throw new Error("ADMIN_REQUIRED");
    const publishableLessons = window.CoursePrivacy?.filterPublishable?.(lessons) || lessons;
    if (!Array.isArray(publishableLessons) || !publishableLessons.length) throw new Error("至少选择一节可公开课程后再发布。");
    const publicLessons = JSON.parse(JSON.stringify(publishableLessons.map((lesson) => {
      const { _public, imported, manual, sourceName, importedAt, ...content } = lesson || {};
      return content;
    })));
    const result = await client
      .from(CONTENT_TABLE)
      .upsert({
        content_key: PUBLIC_LESSONS_KEY,
        content: {
          schemaVersion: 1,
          lessons: publicLessons,
          publishedAt: new Date().toISOString()
        }
      }, { onConflict: "content_key" })
      .select("content, updated_at, updated_by")
      .single();
    if (result.error) throw result.error;
    window.PublicLessons?.applyRemote?.(result.data, { reload: false });
    return result.data;
  }

  async function listProfiles() {
    if (!client || !activeUser || activeRole !== "admin") throw new Error("ADMIN_REQUIRED");
    const result = await client
      .from(PROFILE_TABLE)
      .select("user_id, email, role, created_at, updated_at")
      .order("created_at", { ascending: false })
      .limit(200);
    if (result.error) throw result.error;
    return result.data || [];
  }

  async function fetchCloudRow() {
    const result = await client
      .from(TABLE_NAME)
      .select("data, updated_at")
      .eq("user_id", activeUser.id)
      .limit(1);
    if (result.error) throw result.error;
    return result.data?.[0] || null;
  }

  // Tabs share local storage but can have different sessions. Recheck the
  // workspace after network waits before reading or replacing private data.
  function ownsWorkspace(userId) {
    return Boolean(userId && userId === activeUser?.id
      && (!WORKSPACE?.currentOwner || WORKSPACE.currentOwner() === userId));
  }

  async function uploadLocalSnapshot() {
    const userId = activeUser?.id;
    if (!client || !ownsWorkspace(userId)) return false;
    clearTimeout(uploadTimer);
    setBusy(true);
    setIndicator("saving");
    setStatus(t("saving"));
    try {
      const snapshotRevision = readMeta().localRevisionAt;
      const snapshot = readSnapshot();
      const uploadedAt = new Date().toISOString();
      const result = await client
        .from(TABLE_NAME)
        .upsert({ user_id: userId, data: snapshot, updated_at: uploadedAt }, { onConflict: "user_id" })
        .select("data, updated_at")
        .single();
      if (!ownsWorkspace(userId)) return false;
      if (result.error) throw result.error;
      const now = Date.now();
      writeMeta({
        userId: activeUser.id,
        localRevisionAt: readMeta().localRevisionAt,
        syncedRevisionAt: snapshotRevision,
        lastSyncedAt: now,
        lastCloudUpdatedAt: result.data?.updated_at || uploadedAt,
        lastCloudFingerprint: snapshotFingerprint(result.data?.data || snapshot)
      });
      broadcastSnapshotUpdate(result.data?.updated_at || uploadedAt);
      clearConflict();
      updateLastSync();
      setIndicator("online");
      setStatus(t("synced"));
      return true;
    } catch (error) {
      setIndicator("error");
      setStatus(friendlyError(error), "error");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function broadcastSnapshotUpdate(updatedAt) {
    if (!syncChannel || !activeUser) return;
    Promise.resolve(syncChannel.send({
      type: "broadcast",
      event: "snapshot-updated",
      payload: { updatedAt: String(updatedAt || "") }
    })).catch(() => {
      // Realtime is an acceleration layer. The polling fallback will still
      // discover this update if the websocket is temporarily unavailable.
    });
  }

  function scheduleBackgroundSync(delay = 0) {
    if (!client || !activeUser || pendingCloudRow) return;
    clearTimeout(backgroundSyncTimer);
    backgroundSyncTimer = window.setTimeout(() => {
      backgroundSyncTimer = 0;
      lastBackgroundSyncAt = Date.now();
      syncNow({ background: true, source: "automatic" });
    }, Math.max(0, Number(delay) || 0));
  }

  function stopContinuousSync() {
    clearTimeout(backgroundSyncTimer);
    clearInterval(pollTimer);
    backgroundSyncTimer = 0;
    pollTimer = 0;
    if (client && syncChannel) {
      try { client.removeChannel(syncChannel); } catch (_error) { /* no-op */ }
    }
    syncChannel = null;
  }

  function startContinuousSync() {
    stopContinuousSync();
    if (!client || !activeUser) return;

    syncChannel = client
      .channel(`snapshot-sync:${activeUser.id}`, {
        config: { broadcast: { self: false } }
      })
      .on("broadcast", { event: "snapshot-updated" }, () => {
        scheduleBackgroundSync(120);
      })
      .subscribe();

    pollTimer = window.setInterval(() => {
      if (document.visibilityState === "hidden" || !navigator.onLine) return;
      scheduleBackgroundSync(0);
    }, AUTO_SYNC_POLL_MS);
  }

  function applyCloudRow(row) {
    if (!ownsWorkspace(activeUser?.id)) return;
    try {
      restoreSnapshot(row.data);
      const now = Date.now();
      writeMeta({
        userId: activeUser.id,
        localRevisionAt: now,
        syncedRevisionAt: now,
        lastSyncedAt: now,
        lastCloudUpdatedAt: row.updated_at || new Date(now).toISOString(),
        lastCloudFingerprint: snapshotFingerprint(row.data)
      });
      setStatus(t("downloaded"));
      window.location.reload();
    } catch (error) {
      setIndicator("error");
      setStatus(friendlyError(error), "error");
    }
  }

  async function syncNow(options) {
    const background = options?.background === true;
    const userId = activeUser?.id;
    if (!client || !ownsWorkspace(userId) || busy || syncInFlight) return;
    syncInFlight = true;
    if (!background) {
      setBusy(true);
      setIndicator("saving");
      setStatus(t("checking"));
    }
    try {
      const row = await fetchCloudRow();
      if (!ownsWorkspace(userId)) return;
      if (!row) {
        setBusy(false);
        await uploadLocalSnapshot();
        return;
      }

      const meta = readMeta();
      if (meta.userId && meta.userId !== activeUser.id) {
        showConflict(row);
        setIndicator("error");
        return;
      }
      const localSnapshot = readSnapshot();
      const decision = SYNC_CORE?.decide?.({
        meta,
        localSnapshot,
        cloudSnapshot: row.data,
        cloudUpdatedAt: row.updated_at,
        keys: SYNC_KEYS
      });

      if (!decision || decision.action === "invalid") {
        throw new Error("INVALID_CLOUD_DATA");
      }

      if (decision.action === "conflict") {
        showConflict(row);
        setIndicator("error");
      } else if (decision.action === "upload") {
        if (!background) setBusy(false);
        await uploadLocalSnapshot();
        return;
      } else if (decision.action === "download") {
        applyCloudRow(row);
        return;
      } else {
        const now = Date.now();
        writeMeta({
          ...meta,
          userId: activeUser.id,
          syncedRevisionAt: meta.localRevisionAt,
          lastSyncedAt: now,
          lastCloudUpdatedAt: row.updated_at || meta.lastCloudUpdatedAt || new Date(now).toISOString(),
          lastCloudFingerprint: decision.cloudFingerprint
        });
        setIndicator("online");
        if (!background) setStatus(t("synced"));
        updateLastSync();
      }
    } catch (error) {
      setIndicator("error");
      setStatus(friendlyError(error), "error");
    } finally {
      syncInFlight = false;
      if (!background) setBusy(false);
    }
  }

  async function reconcileFirstSession() {
    const userId = activeUser?.id;
    if (!ownsWorkspace(userId)) return;
    setBusy(true);
    setIndicator("saving");
    setStatus(t("checking"));
    try {
      const row = await fetchCloudRow();
      if (!ownsWorkspace(userId)) return;
      const meta = readMeta();
      if (!row) {
        setBusy(false);
        await uploadLocalSnapshot();
        return;
      }
      if (!meta.lastSyncedAt || (meta.userId && meta.userId !== activeUser.id)) {
        // A freshly activated account may already have harmless default UI
        // settings written by speech/theme initialization. Its cloud snapshot
        // is still authoritative and must not be mixed with guest data.
        applyCloudRow(row);
        return;
      }
      setBusy(false);
      await syncNow();
    } catch (error) {
      setIndicator("error");
      setStatus(friendlyError(error), "error");
    } finally {
      setBusy(false);
    }
  }

  async function adoptSession(session) {
    if (recoveryUserId) return;
    const nextUser = session?.user || null;
    if (!nextUser || nextUser.id !== activeUser?.id || nextUser.email !== activeUser?.email) {
      resetVoiceAuthorization();
      vectorOwner = vectorMode = "";
    }
    if (!nextUser) {
      stopContinuousSync();
      activeUser = null;
      activeOwnsPrivateLessons = false;
      setRole("user", "signed-out");
      initializedUserId = "";
      clearConflict();
      clearTimeout(uploadTimer);
      const workspaceChanged = WORKSPACE?.activateGuest?.() || false;
      showSignedOut();
      dispatchAuthState();
      if (workspaceChanged) reloadWorkspace();
      return;
    }

    clearTimeout(uploadTimer);
    const workspaceChanged = WORKSPACE?.activateUser?.(nextUser.id, nextUser.email) || false;
    activeUser = nextUser;
    setIndicator("saving");
    activeOwnsPrivateLessons = readPrivateLessonOwnerHint(nextUser.id);
    if (workspaceChanged) {
      reloadWorkspace();
      return;
    }
    const pageHadPrivateLessons = window.CoursePrivacy?.isOwnerAccount?.() || false;
    await fetchActiveRole();
    if (activeUser !== nextUser) return;
    if (pageHadPrivateLessons !== (window.CoursePrivacy?.isOwnerAccount?.() || false)) {
      reloadWorkspace();
      return;
    }
    showSignedIn();
    dispatchAuthState();
    verifyDesktopVoice();
    if (initializedUserId === nextUser.id) {
      startContinuousSync();
      scheduleBackgroundSync(0);
      return;
    }
    initializedUserId = nextUser.id;
    await reconcileFirstSession();
    startContinuousSync();
  }

  function markLocalChange(event) {
    const key = event?.detail?.key || event?.key;
    if (!SYNC_KEYS.includes(key)) return;
    if (activeUser && !ownsWorkspace(activeUser.id)) return;
    const meta = readMeta();
    if (activeUser) meta.userId = activeUser.id;
    meta.localRevisionAt = Date.now();
    writeMeta(meta);
    if (!activeUser) return;
    clearTimeout(uploadTimer);
    // Always read the cloud row before an automatic upload. Otherwise an old
    // phone tab could change one local setting and overwrite newer lessons
    // created on the computer before the user presses “Sync now”.
    uploadTimer = window.setTimeout(
      () => syncNow({ background: true, source: "local-change" }),
      UPLOAD_DELAY_MS
    );
    setIndicator("saving");
    setStatus(t("waitingToSave"));
  }

  function maskPasswords(clear = false) {
    clearTimeout(revealTimer);
    if (revealedPassword) {
      const { input, button } = revealedPassword;
      input.type = "password";
      button.setAttribute("aria-pressed", "false");
      button.setAttribute("aria-label", t("showPassword"));
      revealedPassword = null;
    }
    if (clear) {
      document.querySelectorAll("#account-dialog input[type=password]").forEach(input => { input.value = ""; });
    }
  }

  function setupPasswordVisibility(dialog) {
    dialog.querySelectorAll('input[type="password"]').forEach(input => {
      const label = input.closest("label");
      const wrap = document.createElement("div");
      wrap.className = "account-password-wrap";
      label.before(wrap);
      input.setAttribute("autocapitalize", "none");
      input.setAttribute("autocorrect", "off");
      input.spellcheck = false;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "account-password-eye";
      button.setAttribute("aria-controls", input.id);
      button.setAttribute("aria-pressed", "false");
      button.setAttribute("aria-label", t("showPassword"));
      button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="eye-slash" d="m3 3 18 18"/></svg>';
      wrap.append(label, button);
      button.addEventListener("click", () => {
        const show = revealedPassword?.input !== input;
        maskPasswords();
        if (!show) return;
        input.type = "text";
        button.setAttribute("aria-pressed", "true");
        button.setAttribute("aria-label", t("hidePassword"));
        revealedPassword = { input, button };
        revealTimer = window.setTimeout(() => maskPasswords(), 15000);
      });
    });
    dialog.addEventListener("submit", () => maskPasswords(), true);
    dialog.addEventListener("close", () => maskPasswords(true));
    window.addEventListener("pagehide", () => maskPasswords(true));
  }

  function setAuthView(view) {
    const next = ["login", "register", "reset", "change"].includes(view) ? view : "login";
    maskPasswords(true);
    $(".account-auth-tabs").hidden = next === "change" || next === "reset";
    $("#account-login-panel").hidden = next !== "login";
    $("#account-register-panel").hidden = next !== "register";
    $("#account-reset-panel").hidden = next !== "reset";
    $("#account-change-login-panel").hidden = next !== "change";
    updateResetButton();
    document.querySelectorAll("[data-auth-view]").forEach((button) => {
      const active = button.dataset.authView === next;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
    });
    const firstInput = next === "change" ? $("#account-change-login-email") : $("#account-" + next + "-email");
    window.setTimeout(() => firstInput?.focus(), 0);
  }

  function redirectUrl(mode) {
    const redirect = new URL(window.location.href);
    redirect.hash = "";
    if (mode === "recovery") redirect.search = "";
    if (mode) redirect.searchParams.set("auth", mode);
    else redirect.searchParams.delete("auth");
    return redirect.toString();
  }

  function validEmail(input) {
    return Boolean(input?.value.trim() && input.validity.valid);
  }

  function validPasswordPair(passwordInput, confirmInput) {
    const password = passwordInput?.value || "";
    const confirmation = confirmInput?.value || "";
    if (password.length < 8) {
      setStatus(t("passwordTooShort"), "error");
      return false;
    }
    if (password !== confirmation) {
      setStatus(t("passwordMismatch"), "error");
      return false;
    }
    return true;
  }

  async function signInWithPassword(event) {
    event?.preventDefault?.();
    if (!client || busy) return;
    const emailInput = $("#account-login-email");
    const passwordInput = $("#account-login-password");
    if (!validEmail(emailInput) || !passwordInput.value) {
      setStatus(t("loginFields"), "error");
      return;
    }

    const rememberLogin = Boolean($("#account-remember-login")?.checked);
    const previousPersistence = authPersistenceSnapshot();
    prepareAuthPersistence(rememberLogin);
    setBusy(true);
    setStatus(t("signingIn"));
    try {
      const result = await client.auth.signInWithPassword({
        email: emailInput.value.trim(),
        password: passwordInput.value
      });
      if (result.error) throw result.error;
      commitAuthPersistence(rememberLogin);
      passwordInput.value = "";
      await adoptSession(result.data.session);
    } catch (error) {
      restoreAuthPersistence(previousPersistence);
      setIndicator("error");
      setStatus(friendlyError(error), "error");
    } finally {
      setBusy(false);
    }
  }

  async function signUpWithPassword(event) {
    event?.preventDefault?.();
    if (!client || busy) return;
    const emailInput = $("#account-register-email");
    const passwordInput = $("#account-register-password");
    const confirmInput = $("#account-register-confirm");
    if (!validEmail(emailInput)) {
      setStatus(t("invalidFields"), "error");
      return;
    }
    if (!validPasswordPair(passwordInput, confirmInput)) return;

    setBusy(true);
    setStatus(t("creatingAccount"));
    try {
      const result = await client.auth.signUp({
        email: emailInput.value.trim(),
        password: passwordInput.value,
        options: { emailRedirectTo: redirectUrl() }
      });
      if (result.error) throw result.error;
      if (Array.isArray(result.data.user?.identities) && result.data.user.identities.length === 0) {
        throw new Error("USER_ALREADY_REGISTERED");
      }
      passwordInput.value = "";
      confirmInput.value = "";
      if (result.data.session) {
        await adoptSession(result.data.session);
        setStatus(t("accountCreated"), "success");
      } else {
        $("#account-login-email").value = emailInput.value.trim();
        setAuthView("login");
        setStatus(t("checkEmail"), "success");
      }
    } catch (error) {
      setIndicator("error");
      setStatus(friendlyError(error), "error");
    } finally {
      setBusy(false);
    }
  }

  // Keep only pending requests in this tab. Server limits also apply across devices.
  function restoreResetWaits() {
    try {
      const waits = JSON.parse(storageGet(window.sessionStorage, RESET_WAIT_KEY) || "[]");
      for (const [email, until] of waits) {
        if (typeof email === "string" && Number.isFinite(until)) resetDeadlines.set(email, until);
      }
    } catch (_error) { /* The in-memory countdown also works without storage. */ }
    updateResetButton();
  }

  function saveResetWaits() {
    try {
      if (resetDeadlines.size) storageSet(window.sessionStorage, RESET_WAIT_KEY, JSON.stringify([...resetDeadlines]));
      else storageRemove(window.sessionStorage, RESET_WAIT_KEY);
    } catch (_error) { /* Storage may be unavailable in private tabs. */ }
  }

  function updateResetButton() {
    const button = $("#account-send-reset");
    if (!button) return;
    clearTimeout(resetTimer);
    const now = Date.now();
    const previousSize = resetDeadlines.size;
    let nextExpiry = Infinity;
    for (const [key, until] of resetDeadlines) {
      if (until <= now) resetDeadlines.delete(key);
      else nextExpiry = Math.min(nextExpiry, until);
    }
    const email = $("#account-reset-email").value.trim().toLowerCase();
    const remaining = Math.max(0, (resetDeadlines.get(email) || 0) - now);
    if (!remaining && $("#cloud-status")?.dataset.resetWait) setStatus("");
    button.disabled = busy || remaining > 0;
    button.textContent = remaining ? t("resendAfter", { seconds: Math.ceil(remaining / 1000) }) : t("sendResetLink");
    if (nextExpiry < Infinity) {
      const tick = remaining ? (remaining % 1000 || 1000) : Infinity;
      resetTimer = window.setTimeout(updateResetButton, Math.min(tick, nextExpiry - now));
    }
    if (previousSize !== resetDeadlines.size) saveResetWaits();
    return remaining;
  }

  function openPasswordReset(email) {
    const input = $("#account-reset-email");
    input.value = activeUser?.email || email.trim();
    input.readOnly = Boolean(activeUser);
    $("#account-reset-back").textContent = t(activeUser ? "backToAccount" : "backToLogin");
    $("#account-settings").hidden = true;
    $("#account-auth-form").hidden = false;
    setAuthView("reset");
    setStatus("");
  }

  async function requestPasswordReset(event) {
    event?.preventDefault?.();
    if (!client || busy || updateResetButton()) return;
    const emailInput = $("#account-reset-email");
    if (!validEmail(emailInput)) {
      setStatus(t("invalidFields"), "error");
      return;
    }
    const email = emailInput.value.trim();
    const key = email.toLowerCase();
    emailInput.readOnly = true;
    setBusy(true);
    setStatus(t("sendingReset"));
    try {
      const result = await client.auth.resetPasswordForEmail(email, {
        redirectTo: redirectUrl("recovery")
      });
      if (result.error) throw result.error;
      resetDeadlines.set(key, Date.now() + RESET_WAIT_SECONDS * 1000);
      saveResetWaits();
      setIndicator("local");
      setStatus(t("resetEmailSent"), "success");
    } catch (error) {
      setIndicator("error");
      if (isRateLimit(error)) {
        const seconds = Number(/\bafter\s+(\d{1,5})\s+seconds?\b/i.exec(error.message)?.[1]);
        setStatus(seconds ? t("resetWait", { seconds }) : t("resetLimit"), "error");
        if (seconds) {
          resetDeadlines.set(key, Date.now() + seconds * 1000);
          saveResetWaits();
          $("#cloud-status").dataset.resetWait = "true";
        }
      } else {
        setStatus(/network|failed to fetch/i.test(error?.message) ? t("networkError") : t("resetSendFailed"), "error");
      }
    } finally {
      emailInput.readOnly = Boolean(activeUser);
      setBusy(false);
    }
  }

  function showRecoveryForm(userId) {
    if (!userId || recoveryUserId === userId) return;
    recoveryUserId = userId;
    maskPasswords(true);
    // Defer switching workspaces, which can reload the page while typing.
    stopContinuousSync();
    clearTimeout(uploadTimer);
    activeUser = null;
    setIndicator("local");
    $("#account-button-label").textContent = t("signIn");
    initializedUserId = "";
    $("#account-recovery").reset();
    $("#account-auth-form").hidden = true;
    $("#account-session").hidden = true;
    $("#account-settings").hidden = true;
    $("#account-recovery").hidden = false;
    const dialog = $("#account-dialog");
    if (dialog && !dialog.open) dialog.showModal();
    setStatus(t("recoveryReady"));
    window.setTimeout(() => $("#account-recovery-password")?.focus(), 0);
  }

  async function saveRecoveredPassword(event) {
    event?.preventDefault?.();
    if (!client || busy || !recoveryUserId) return;
    const expectedUserId = recoveryUserId;
    const passwordInput = $("#account-recovery-password");
    const confirmInput = $("#account-recovery-confirm");
    if (!validPasswordPair(passwordInput, confirmInput)) return;
    setBusy(true);
    setStatus(t("updatingPassword"));
    try {
      const current = await client.auth.getSession();
      if (current.error) throw current.error;
      if (recoveryUserId !== expectedUserId) return;
      if (current.data.session?.user?.id !== expectedUserId) {
        recoveryUserId = "";
        $("#account-recovery").reset();
        $("#account-recovery").hidden = true;
        window.history.replaceState({}, "", redirectUrl());
        await adoptSession(current.data.session);
        setStatus(t("resetExpired"), "error");
        return;
      }
      const result = await client.auth.updateUser({ password: passwordInput.value });
      if (result.error) throw result.error;
      recoveryUserId = "";
      passwordInput.value = "";
      confirmInput.value = "";
      $("#account-recovery").hidden = true;
      window.history.replaceState({}, "", redirectUrl());
      await adoptSession(current.data.session);
      setStatus(t("passwordUpdated"), "success");
    } catch (error) {
      setIndicator("error");
      setStatus(friendlyError(error), "error");
    } finally {
      setBusy(false);
    }
  }

  function openAccountSettings(passwordOnly = false) {
    if (!activeUser) return;
    maskPasswords(true);
    $("#account-change-email-form").hidden = passwordOnly;
    $("#account-password-email").value = activeUser.email || "";
    $("#account-session").hidden = true;
    $("#account-settings").hidden = false;
    $("#account-new-email").value = "";
    setStatus("");
  }

  function closeAccountSettings() {
    maskPasswords(true);
    $("#account-settings").hidden = true;
    $("#account-session").hidden = false;
    setStatus("");
    updateLastSync();
  }

  async function updateAccountEmail(event) {
    event?.preventDefault?.();
    if (!client || busy || !activeUser) return;
    const emailInput = $("#account-new-email");
    if (!validEmail(emailInput)) {
      setStatus(t("invalidFields"), "error");
      return;
    }
    if (emailInput.value.trim().toLowerCase() === String(activeUser.email || "").toLowerCase()) {
      setStatus(t("sameEmail"), "error");
      return;
    }
    setBusy(true);
    setStatus(t("updatingEmail"));
    try {
      const result = await client.auth.updateUser({
        email: emailInput.value.trim()
      }, { emailRedirectTo: redirectUrl() });
      if (result.error) throw result.error;
      emailInput.value = "";
      setStatus(t("emailChangeSent"), "success");
    } catch (error) {
      setIndicator("error");
      setStatus(friendlyError(error), "error");
    } finally {
      setBusy(false);
    }
  }

  async function updateAccountPassword(event) {
    event.preventDefault();
    if (!client || busy || passwordChangePending || recoveryUserId) return;
    const form = event.currentTarget;
    const signedIn = form.id === "account-change-password-form";
    const userId = activeUser?.id;
    if (signedIn !== Boolean(userId) || form.closest("[hidden]")) return;
    const emailInput = $(signedIn ? "#account-password-email" : "#account-change-login-email");
    const currentInput = $(signedIn ? "#account-current-password" : "#account-change-login-current");
    const passwordInput = $(signedIn ? "#account-new-password" : "#account-change-login-new");
    const confirmInput = $(signedIn ? "#account-new-password-confirm" : "#account-change-login-confirm");
    const email = signedIn ? activeUser.email : emailInput.value.trim();
    if (!email || !validEmail(emailInput) || !currentInput.value) {
      setStatus(t("loginFields"), "error");
      return;
    }
    if (!validPasswordPair(passwordInput, confirmInput)) return;
    if (currentInput.value === passwordInput.value) {
      setStatus(t("passwordMustChange"), "error");
      return;
    }
    passwordChangePending = true;
    setBusy(true);
    setStatus(t("updatingPassword"));
    let temporary;
    let verified = false;
    const inputs = [emailInput, currentInput, passwordInput, confirmInput];
    inputs.forEach(input => { input.readOnly = true; });
    try {
      // An isolated check must not sign the browser into a new workspace or
      // replace the main session, even if the old password is incorrect.
      const config = window.APP_CONFIG;
      temporary = window.supabase.createClient(config.supabaseUrl.trim(), config.supabasePublishableKey.trim(), {
        auth: {
          persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
          storageKey: "hexin-password-check"
        }
      });
      const check = await temporary.auth.signInWithPassword({ email, password: currentInput.value });
      if (check.error) throw check.error;
      verified = Boolean(check.data?.session?.user?.id);
      if (!verified) throw new Error("missing_verification");
      const current = await client.auth.getSession();
      if (current.error) throw current.error;
      if (activeUser?.id !== userId || current.data.session?.user?.id !== userId ||
          (signedIn && check.data.session.user.id !== userId)) {
        maskPasswords(true);
        setStatus(t("accountChanged"), "error");
        return;
      }
      if (!$("#account-dialog").open || form.closest("[hidden]") || !currentInput.value || !passwordInput.value) return;
      const auth = signedIn ? client.auth : temporary.auth;
      const result = await auth.updateUser({ password: passwordInput.value, current_password: currentInput.value });
      if (result.error) throw result.error;
      maskPasswords(true);
      if (!signedIn) {
        $("#account-login-email").value = email;
        setAuthView("login");
      }
      setStatus(t("passwordUpdated"), "success");
    } catch (error) {
      const message = String(error?.message || "");
      const incorrect = ["invalid_credentials", "current_password_invalid"].includes(error?.code)
        || /invalid login credentials|incorrect current password/i.test(message);
      if (incorrect) currentInput.value = "";
      let reason = friendlyError(error);
      if (incorrect) reason = t("wrongCurrentPassword");
      else if (reason === message) reason = t("changeFailed");
      setStatus(reason, "error");
    } finally {
      if (verified) {
        try { await temporary.auth.signOut({ scope: "local" }); } catch (_error) { /* Memory-only session. */ }
      }
      inputs.forEach(input => { input.readOnly = input.id === "account-password-email"; });
      passwordChangePending = false;
      setBusy(false);
    }
  }

  async function signInWithWechat() {
    if (!client || busy) return;
    if (!wechatConfigured()) {
      setStatus(t("wechatUnavailable"), "error");
      return;
    }
    const redirect = new URL(window.location.href);
    redirect.hash = "";
    setBusy(true);
    setStatus(t("wechatRedirecting"));
    try {
      const result = await client.auth.signInWithOAuth({
        provider: window.APP_CONFIG.wechatProvider.trim(),
        options: { redirectTo: redirect.toString() }
      });
      if (result.error) throw result.error;
      if (result.data?.url) window.location.assign(result.data.url);
    } catch (error) {
      setIndicator("error");
      setStatus(friendlyError(error), "error");
      setBusy(false);
    }
  }

  async function signOut() {
    if (!client || busy) return;
    try {
      const saved = await uploadLocalSnapshot();
      if (!saved) return;
      setBusy(true);
      const result = await client.auth.signOut();
      if (result.error) throw result.error;
      forgetAuthPersistence();
      const rememberInput = $("#account-remember-login");
      if (rememberInput) rememberInput.checked = false;
      await adoptSession(null);
    } catch (error) {
      setStatus(friendlyError(error), "error");
    } finally {
      setBusy(false);
    }
  }

  async function initializeClient() {
    if (initializingClient || client) return;
    if (!configured()) {
      showUnconfigured();
      return;
    }

    initializingClient = true;
    setIndicator("saving");
    setStatus(t("connecting"));
    try {
      if (window.navigator?.onLine === false) throw new Error("SDK_LOAD_FAILED");
      const sdk = await loadSdk();
      // The SDK consumes the fragment before getSession resolves. A query
      // parameter alone must never turn a different saved login into a reset.
      const url = new URL(window.location.href);
      const fragment = new URLSearchParams(url.hash.slice(1));
      const isRecovery = fragment.get("type") === "recovery";
      let pendingRecovery = isRecovery || url.searchParams.get("auth") === "recovery"
        || fragment.get("error_code") === "otp_expired";
      client = sdk.createClient(
        window.APP_CONFIG.supabaseUrl.trim(),
        window.APP_CONFIG.supabasePublishableKey.trim(),
        {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true,
            storage: createAuthStorage()
          }
        }
      );
      client.auth.onAuthStateChange((event, session) => {
        if (event === "PASSWORD_RECOVERY" && session?.user?.id) {
          showRecoveryForm(session.user.id);
          return;
        }
        if (pendingRecovery) return;
        // Keep a token refresh or password update from closing the editor.
        if (session?.user?.id && session.user.id === activeUser?.id && session.user.email === activeUser?.email
          && (passwordChangePending || !$("#account-settings").hidden || !$("#account-reset-panel").hidden)) return;
        if (recoveryUserId) {
          if (session?.user?.id === recoveryUserId || event === "INITIAL_SESSION") return;
          recoveryUserId = "";
          $("#account-recovery").reset();
          $("#account-recovery").hidden = true;
        }
        window.setTimeout(() => adoptSession(session), 0);
      });
      if (!pendingRecovery && !recoveryUserId) await refreshPublicLessons({ reload: true });
      const result = await client.auth.getSession();
      if (result.error) throw result.error;
      const session = result.data.session;
      if (pendingRecovery) {
        pendingRecovery = false;
        if (isRecovery && !fragment.has("error") && session?.access_token
          && fragment.get("access_token") === session.access_token && session.user?.id) {
          showRecoveryForm(session.user.id);
        }
        if (recoveryUserId) return;
        window.history.replaceState({}, "", redirectUrl());
        await adoptSession(session);
        if (recoveryUserId) return;
        if (!session?.user) setAuthView("reset");
        setStatus(t("resetExpired"), "error");
        const dialog = $("#account-dialog");
        if (!dialog.open) dialog.showModal();
        return;
      }
      await adoptSession(session);
    } catch (error) {
      setIndicator("error");
      setStatus(friendlyError(error), "error");
      $("#account-auth-form").hidden = true;
    } finally {
      initializingClient = false;
    }
  }

  function init() {
    const dialog = $("#account-dialog");
    if (!dialog) return;
    setupPasswordVisibility(dialog);
    restoreResetWaits();

    window.addEventListener("hexin:data-changed", markLocalChange);
    window.addEventListener("storage", markLocalChange);
    window.addEventListener("online", () => {
      if (!client) initializeClient();
      else scheduleBackgroundSync(0);
    });
    window.addEventListener("focus", () => {
      if (Date.now() - lastBackgroundSyncAt >= FOREGROUND_SYNC_THROTTLE_MS) {
        scheduleBackgroundSync(0);
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) maskPasswords();
      if (document.visibilityState === "visible") {
        updateResetButton();
        scheduleBackgroundSync(0);
      }
    });
    const rememberInput = $("#account-remember-login");
    if (rememberInput) {
      const persistence = authPersistenceSnapshot();
      rememberInput.checked = persistence.mode === "persistent"
        && persistence.expiresAt > Date.now();
    }
    $("#account-button").addEventListener("click", () => {
      dialog.showModal();
      if (!client && window.navigator?.onLine !== false) initializeClient();
      if (activeUser && !busy) syncNow();
    });
    $("#account-dialog-close").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
    document.querySelectorAll("[data-auth-view]").forEach((button) => {
      button.addEventListener("click", () => {
        setAuthView(button.dataset.authView);
        setStatus(t("signedOutStatus"));
      });
    });
    $("#account-login-panel").addEventListener("submit", signInWithPassword);
    $("#account-register-panel").addEventListener("submit", signUpWithPassword);
    $("#account-login-change-password").addEventListener("click", () => {
      $("#account-change-login-email").value = $("#account-login-email").value.trim();
      setAuthView("change");
      setStatus("");
    });
    $("#account-change-login-back").addEventListener("click", () => {
      $("#account-login-email").value = $("#account-change-login-email").value.trim();
      setAuthView("login");
      setStatus("");
    });
    $("#account-change-login-panel").addEventListener("submit", updateAccountPassword);
    $("#account-forgot-password").addEventListener("click", () => openPasswordReset($("#account-login-email").value));
    $("#account-change-login-forgot").addEventListener("click", () => openPasswordReset($("#account-change-login-email").value));
    $("#account-settings-forgot").addEventListener("click", () => openPasswordReset(""));
    $("#account-reset-back").addEventListener("click", () => {
      if (activeUser) {
        $("#account-auth-form").hidden = true;
        $("#account-reset-panel").hidden = true;
        openAccountSettings(true);
        return;
      }
      $("#account-login-email").value = $("#account-reset-email").value.trim();
      setAuthView("login");
      setStatus(t("signedOutStatus"));
    });
    $("#account-reset-email").addEventListener("input", () => {
      updateResetButton();
      setStatus("");
    });
    $("#account-reset-panel").addEventListener("submit", requestPasswordReset);
    $("#account-recovery").addEventListener("submit", saveRecoveredPassword);
    $("#account-open-settings").addEventListener("click", () => openAccountSettings());
    $("#account-open-password").addEventListener("click", () => openAccountSettings(true));
    $("#account-settings-back").addEventListener("click", closeAccountSettings);
    $("#account-change-email-form").addEventListener("submit", updateAccountEmail);
    $("#account-change-password-form").addEventListener("submit", updateAccountPassword);
    $("#account-sign-out").addEventListener("click", signOut);
    $("#open-admin-console")?.addEventListener("click", () => dialog.close());
    $("#sync-now").addEventListener("click", syncNow);
    $("#sync-download").addEventListener("click", () => {
      if (pendingCloudRow) applyCloudRow(pendingCloudRow);
    });
    $("#sync-upload").addEventListener("click", uploadLocalSnapshot);
    initializeClient();
  }

  // Each public method has its own fixed destination. Never send the session
  // token or an audio sample to a configurable agent URL.
  const tutorWorker = "https://xiaohe-english-agent-hexin11.hexin20021111.workers.dev";
  const voiceEndpoint = tutorWorker + "/api/voice";
  const vectorEndpoint = tutorWorker + "/api/vectors";
  const localBrowser = window.location?.protocol === "http:" &&
    ["localhost", "127.0.0.1"].includes(window.location.hostname) &&
    document.querySelector('meta[name="xiaohe-local-tutor"]');
  const browserEndpoint = (localBrowser ? window.location.origin : tutorWorker) + "/api/browser";
  const hasVoiceProfile = () => roleStatus === "ready" && activeOwnsPrivateLessons && !legacyOwnerLookup;
  const voiceCandidate = user => !!user?.id && user.id !== "guest" && !user.is_anonymous
    && window.CoursePrivacy?.isOwnerEmail?.(user.email) === true;

  function canUseDesktop() {
    return Boolean(activeUser?.id && !activeUser.is_anonymous && activeUser.id !== "guest"
      && activeUser.id === WORKSPACE?.currentOwner?.()
      && (hasVoiceProfile() || (verifiedVoiceOwner === activeUser.id && voiceCandidate(activeUser))));
  }

  // Legacy profiles on localhost cannot use the public voice authorization
  // probe. Only the same-origin browser endpoint may check this candidate's
  // Supabase token directly. This does not authorize voice or cloud storage.
  function canUseBrowser() {
    return canUseDesktop() || Boolean(localBrowser && (legacyOwnerLookup || roleStatus === "schema-missing")
      && voiceCandidate(activeUser) && WORKSPACE?.currentOwner?.() === activeUser.id);
  }

  function resetVoiceAuthorization() {
    verifiedVoiceOwner = "";
    voiceProbe?.abort();
    voiceProbe = null;
  }

  async function verifyDesktopVoice() {
    if (hasVoiceProfile() || !voiceCandidate(activeUser)) {
      resetVoiceAuthorization();
      return;
    }
    const owner = activeUser.id;
    if (voiceProbe || owner !== WORKSPACE?.currentOwner?.() || verifiedVoiceOwner === owner) return;
    const probe = new AbortController();
    voiceProbe = probe;
    const timer = window.setTimeout(() => probe.abort(), 9000);
    try {
      const response = await postPrivateTutor(voiceEndpoint, owner, JSON.stringify({ action: "authorize" }),
        probe.signal, true);
      const result = response?.ok && await response.json();
      if (result?.action !== "authorize" || result.ownerId !== owner || probe.signal.aborted
        || probe !== voiceProbe || activeUser?.id !== owner || WORKSPACE?.currentOwner?.() !== owner
        || !voiceCandidate(activeUser)) return;
      verifiedVoiceOwner = owner;
      dispatchAuthState();
    } catch {
      // A new session or a role refresh can retry. Keep browser-only playback available.
    } finally {
      window.clearTimeout(timer);
      if (voiceProbe === probe) voiceProbe = null;
    }
  }

  async function postTutorChat(url, owner, body, signal) {
    const endpoint = tutorWorker + "/api/chat/stream";
    if (url !== endpoint) return null;
    return postPrivateTutor(endpoint, owner, body, signal);
  }

  const modelsEndpoint = tutorWorker + "/api/chat/models";
  async function getTutorModels(owner, signal, base) {
    if (base !== tutorWorker) return null;
    return postPrivateTutor(modelsEndpoint, owner, undefined, signal);
  }

  async function postBrowserTask(owner, body, signal) {
    if (!owner || owner === "guest" || !canUseBrowser()) return null;
    const payload = typeof body === "string" ? body : JSON.stringify(body);
    const response = await postPrivateTutor(browserEndpoint, owner, payload, signal);
    if (owner !== activeUser?.id || owner !== WORKSPACE?.currentOwner?.()) throw new Error("TASK_OWNER_CHANGED");
    return signal?.aborted || !canUseBrowser() ? null : response;
  }

  async function postTutorVoice(owner, body, signal) {
    const response = await postPrivateTutor(voiceEndpoint, owner, body, signal);
    if ((response?.status === 401 || response?.status === 403) && verifiedVoiceOwner === owner) {
      resetVoiceAuthorization();
      dispatchAuthState();
    }
    return response;
  }

  // The Worker independently checks the account. Local hints alone never grant access.
  async function postPrivateTutor(endpoint, owner, body, signal, verifyOnly = false) {
    const desktop = endpoint === voiceEndpoint || endpoint === browserEndpoint || endpoint === vectorEndpoint;
    const allowed = () => {
      if (!desktop) return roleStatus === "ready" && activeOwnsPrivateLessons;
      if (verifyOnly) return voiceCandidate(activeUser);
      if (endpoint === browserEndpoint) return canUseBrowser();
      return hasVoiceProfile() || (verifiedVoiceOwner === owner && voiceCandidate(activeUser));
    };
    if (!client || !activeUser || !allowed() || !owner || owner === "guest" || signal?.aborted) return null;
    const sameOwner = () => activeUser?.id === owner && WORKSPACE?.currentOwner?.() === owner;
    if (!sameOwner()) throw new Error("TASK_OWNER_CHANGED");
    let timer;
    let result;
    try {
      result = await Promise.race([
        client.auth.getSession(),
        new Promise((resolve) => { timer = window.setTimeout(() => resolve(null), 3000); })
      ]);
    } catch {
      // The caller can fall back without exposing the token.
      result = null;
    } finally {
      window.clearTimeout(timer);
    }
    if (!sameOwner()) throw new Error("TASK_OWNER_CHANGED");
    if (!result || result.error || signal?.aborted || !allowed()) return null;
    const session = result.data?.session;
    if (session?.user?.id !== owner) throw new Error("TASK_OWNER_CHANGED");
    if (desktop && (verifyOnly || !hasVoiceProfile()) && !voiceCandidate(session.user)) return null;
    if (typeof session.access_token !== "string" || !/^[\w.-]+$/.test(session.access_token)
      || (session.expires_at && session.expires_at * 1000 <= Date.now())) return null;
    if (endpoint === modelsEndpoint) {
      return fetch(modelsEndpoint, {
        method: "GET", headers: { Authorization: `Bearer ${session.access_token}` },
        redirect: "error", credentials: "omit", cache: "no-store", signal
      });
    }
    return fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      redirect: "error",
      credentials: "omit",
      body,
      signal
    });
  }

  function vectorBackend() {
    return ownsWorkspace(vectorOwner) ? vectorMode : "";
  }

  // Keep the active index stable for this login. A failure after a successful
  // lookup must not send the next write or clear to a different database.
  async function vectorRpc(name, args, signal) {
    const user = args?.p_owner;
    const allowed = ["xiaohe_vector_known", "xiaohe_vector_upsert", "xiaohe_vector_match", "xiaohe_vector_clear", "xiaohe_vector_auto"];
    const check = () => {
      if (!client || !allowed.includes(name) || !ownsWorkspace(user) || user === "guest"
        || activeUser.is_anonymous || signal?.aborted) throw new Error("VECTOR_ACCESS_DENIED");
    };
    check();
    if (vectorBackend() !== "cloudflare") {
      const query = client.rpc(name, args);
      const result = await (signal ? query.abortSignal(signal) : query);
      check();
      if (!result?.error) {
        vectorOwner = user;
        vectorMode = "pgvector";
        return result;
      }
      // PGRST202 means the requested RPC is absent from the schema cache.
      // Never switch on permission failures, network errors or timeouts.
      if (name === "xiaohe_vector_auto" || result.error.code !== "PGRST202" || vectorBackend() === "pgvector" || !canUseDesktop()) return result;
    }
    if (name === "xiaohe_vector_auto") throw new Error("VECTOR_PREFERENCE_UNAVAILABLE");
    if (!canUseDesktop()) throw new Error("VECTOR_ACCESS_DENIED");
    const response = await postPrivateTutor(vectorEndpoint, user, JSON.stringify({ name, args }), signal);
    const result = response && await response.json();
    check();
    if (!canUseDesktop() || vectorBackend() === "pgvector") throw new Error("VECTOR_ACCESS_DENIED");
    if (!response?.ok) {
      if (result?.error?.message === "VECTOR_INDEX_CLEARED") return result;
      throw new Error("VECTOR_STORE_UNAVAILABLE");
    }
    if (result?.error || result?.data == null) throw new Error("VECTOR_STORE_UNAVAILABLE");
    vectorOwner = user;
    vectorMode = "cloudflare";
    return result;
  }

  window.CloudAuth = Object.freeze({
    vectorRpc,
    vectorBackend,
    getTutorModels,
    postTutorChat,
    postTutorVoice,
    postBrowserTask,
    isConfigured: configured,
    isSignedIn: () => Boolean(activeUser),
    isAdmin: () => activeRole === "admin",
    getState: () => ({
      signedIn: Boolean(activeUser),
      userId: activeUser?.id || "",
      email: activeUser?.email || "",
      role: activeRole,
      roleStatus,
      ownsPrivateLessons: activeOwnsPrivateLessons,
      canUseDesktopVoice: canUseDesktop(),
      canUseDesktopBrowser: canUseBrowser()
    }),
    refreshRole: async () => {
      await fetchActiveRole();
      showSignedIn();
      dispatchAuthState();
      await verifyDesktopVoice();
      return activeRole;
    },
    refreshPublicLessons,
    fetchPublicContent,
    publishOfficialLessons,
    listProfiles
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
