(function () {
  "use strict";

  const knowledge = window.XiaoHeKnowledge;
  const retrieval = window.XiaoHeRetrieval;
  if (retrieval.local) return;
  const owner = () => window.AccountWorkspace?.currentOwner?.();
  const rateKey = "xiaohe:background-embedding-times:v1";
  const interval = 10 * 60 * 1000;
  let times = [], timer, job, retry = 0, pending = false, probe = false, blockedUntil = 0;

  // The Worker allows 30 embedding calls per ten minutes per IP. Spend at
  // most 18 on automatic batches, leaving room for interactive questions.
  function allowance() {
    return {
      wait: 0, limited: false,
      reserve() {
        const now = Date.now();
        if (blockedUntil > now) {
          this.wait = blockedUntil - now;
          return false;
        }
        try {
          const stored = JSON.parse(localStorage.getItem(rateKey));
          if (Array.isArray(stored)) times = stored;
        } catch {}
        times = times.filter(t => Number.isFinite(t) && t <= now && t > now - interval);
        if (times.length >= 18) {
          this.wait = times[0] + interval - now + 1000;
          return false;
        }
        times.push(now);
        try { localStorage.setItem(rateKey, JSON.stringify(times)); } catch {}
        return true;
      }
    };
  }

  function stop() {
    clearTimeout(timer);
    job?.abort();
    job = null;
    retry = 0;
    probe = pending = false;
  }

  function schedule(refresh = false, delay = 600) {
    if (!knowledge.open("cloud") || knowledge.mode() === "device") return;
    probe ||= refresh;
    if (job) { pending = true; return; }
    if (!probe && !knowledge.automatic()) return;
    clearTimeout(timer);
    if (navigator.onLine === false) {
      if (knowledge.automatic()) knowledge.showProgress("当前离线，联网后会继续更新。");
      return;
    }
    timer = setTimeout(run, delay);
  }

  function restart() {
    stop();
    schedule(true, 300);
  }

  async function run() {
    const user = owner();
    const current = job = new AbortController();
    const { signal } = current;
    const valid = () => !signal.aborted && user === owner() && job === current && knowledge.open("cloud");
    const background = allowance();
    let delay = 0;
    try {
      if (probe) {
        probe = false;
        const timeout = setTimeout(() => current.abort(), 12000);
        try { await knowledge.syncPreference(signal); }
        finally { clearTimeout(timeout); }
        if (signal.aborted) throw new Error("INDEX_LOOKUP_TIMEOUT");
      }
      if (!valid() || !knowledge.automatic()) return;
      if (!retry) knowledge.showProgress("云端自动更新已开启，正在核对资料…");
      const build = () => retrieval.build({ signal, background });
      // Serialize tabs across the known / embed / write sequence. Each
      // batch rechecks the account's hashes, including other devices' work.
      const report = navigator.locks?.request
        ? await navigator.locks.request("xiaohe:index:" + user, { signal }, build)
        : await build();
      if (!valid() || !knowledge.automatic()) return;
      if (!report?.available) throw new Error("INDEX_UNAVAILABLE");
      const count = "云端已收录 " + report.saved + " / " + report.total + " 条。";
      if (report.saved === report.total) {
        retry = 0;
        knowledge.showProgress(count + (report.capped ? "已达到上限，其他资料可用关键词查询。" : "已是最新，课程变更会自动更新。"));
      } else if (background.wait || background.limited) {
        if (background.limited) blockedUntil = Date.now() + interval;
        delay = background.wait || interval;
        knowledge.showProgress(count + "为提问保留额度，稍后自动继续。");
      } else if (!report.advanced) {
        throw new Error("INDEX_UNAVAILABLE");
      } else {
        retry = 0;
        delay = 750;
        knowledge.showProgress(count + "正在分批更新…");
      }
    } catch {
      if (current !== job) return;
      probe = true;
      delay = Math.min(interval, 60000 * 2 ** Math.min(4, retry++));
      knowledge.showProgress("云端暂时不可用，稍后自动重试。仍可用关键词查找。");
    } finally {
      if (current === job) {
        job = null;
        if (pending || delay) schedule(probe, pending ? 600 : delay);
        pending = false;
      }
    }
  }

  window.XiaoHeIndexer = Object.freeze({ schedule, stop, restart });
  window.addEventListener("xiaohe:knowledge-changed", () => schedule());
  window.addEventListener("offline", () => { stop(); schedule(); });
  window.addEventListener("online", restart);
  window.addEventListener("pagehide", stop);
  window.addEventListener("pageshow", event => { if (event.persisted) restart(); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !job) schedule(true);
  });
  document.addEventListener("DOMContentLoaded", restart, { once: true });
})();
