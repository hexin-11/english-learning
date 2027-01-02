(function () {
  "use strict";

  const owner = () => window.AccountWorkspace?.currentOwner?.() || "guest";
  const local = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/?$/.test(window.APP_CONFIG?.agentApiBase || "");
  const model = local ? "sentence-transformers/paraphrase-multilingual-mpnet-base-v2" : "@cf/baai/bge-m3";
  const key = () => "xiaohe-index:v1:" + model + ":" + owner();

  let cloudKey = "", autoCloud = false, progress = "";
  const scheduler = () => window.XiaoHeIndexer;
  function savedMode() {
    try { return localStorage.getItem(key()) || ""; } catch { return ""; }
  }

  function mode() {
    if (savedMode() === "device") return "device";
    return cloudKey === key() && open("cloud") ? "cloud" : "";
  }

  function disable() {
    scheduler()?.stop();
    cloudKey = progress = "";
    autoCloud = false;
    try { localStorage.removeItem(key()); } catch {}
  }

  // One IndexedDB record per account and model. Read/modify/write in a
  // single transaction so concurrent tabs cannot overwrite a clear.
  function device(namespace = "") {
    const id = namespace + key();
    let epoch;
    const hashes = new Map();
    const check = signal => {
      if (signal?.aborted || id !== namespace + key()) throw new Error("INDEX_CANCELLED");
    };
    async function digest(text) {
      if (hashes.has(text)) return hashes.get(text);
      const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id + "\0" + text));
      const hash = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
      hashes.set(text, hash);
      return hash;
    }
    function transact(signal, write, run) {
      return new Promise((resolve, reject) => {
        const request = indexedDB.open("xiaohe-knowledge-v1", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("indexes");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction("indexes", write ? "readwrite" : "readonly");
          db.close();
          const store = tx.objectStore("indexes");
          const get = store.get(id);
          let result;
          const cancel = () => { try { tx.abort(); } catch {} };
          signal?.addEventListener("abort", cancel, { once: true });
          get.onsuccess = () => {
            try {
              check(signal);
              const row = get.result || { epoch: 0, items: new Map() };
              if (epoch !== undefined && epoch !== row.epoch) throw new Error("VECTOR_INDEX_CLEARED");
              epoch = row.epoch;
              result = run(row);
              if (write) store.put(row, id);
            } catch (error) { cancel(); reject(error); }
          };
          tx.onabort = tx.oncomplete = event => {
            signal?.removeEventListener("abort", cancel);
            if (event.type === "abort" || signal?.aborted || id !== namespace + key()) reject(new Error("INDEX_CANCELLED"));
            else resolve(result);
          };
        };
      });
    }
    return {
      async known(texts, { signal }) {
        await Promise.all(texts.map(digest));
        return transact(signal, false, row => new Set(texts.filter(text => row.items.has(hashes.get(text)))));
      },
      async retain(texts, { signal } = {}) {
        const keep = new Set(await Promise.all(texts.map(digest)));
        return transact(signal, true, row => {
          for (const hash of row.items.keys()) if (!keep.has(hash)) row.items.delete(hash);
          row.epoch++;
        });
      },
      async match(vector, texts, { signal }) {
        return transact(signal, false, row => {
          const scores = new Map();
          for (const text of texts) {
            const item = row.items.get(hashes.get(text));
            if (!item || vector.length !== item.length) continue;
            let score = 0;
            for (let i = 0; i < item.length; i++) score += vector[i] * item[i];
            if (Number.isFinite(score)) scores.set(text, score);
          }
          return scores;
        });
      },
      async upsert(entries, { signal }) {
        await Promise.all(entries.map(entry => digest(entry.text)));
        return transact(signal, true, row => {
          for (const entry of entries) row.items.set(hashes.get(entry.text), entry.vector);
          while (row.items.size > 4096) row.items.delete(row.items.keys().next().value);
          return entries.length;
        });
      },
      clear({ signal }) {
        return transact(signal, true, row => { row.items.clear(); row.epoch++; });
      }
    };
  }

  function open(target = mode()) {
    if (target === "device") return device();
    if (target === "cloud" && !local) return window.XiaoHeVectorStore?.open() || null;
    return null;
  }

  let session, dialog, controller;
  const field = name => dialog.querySelector("#xh-" + name);
  const state = () => window.XiaoHeRetrieval;
  const update = () => window.dispatchEvent(new Event("xiaohe:index-change"));
  const storageLabel = () => mode() === "device" ? "本机" :
    window.CloudAuth?.vectorBackend?.() === "cloudflare" ? "Cloudflare 私有库" : "Supabase pgvector";

  const automatic = () => autoCloud && mode() === "cloud";
  function showProgress(message) {
    progress = message;
    if (dialog && session === key()) {
      field("progress").textContent = message;
      field("progress").hidden = !message;
    }
  }
  function refresh() {
    update();
    if (dialog && session === key() && !controller) describe();
  }

  function remotePaused() {
    if (mode() !== "cloud") return;
    state().setEnabled(false);
    showProgress("云端索引已停用，当前使用关键词检索。");
    refresh();
  }

  async function pause() {
    const id = key();
    const cloud = automatic() && open("cloud");
    state().setEnabled(false);
    refresh();
    if (!cloud) return;
    // Keep this browser stopped even if the user pauses while offline.
    try { localStorage.setItem(id, "paused"); } catch {}
    try {
      await cloud.setAutomatic(false, { signal: AbortSignal.timeout(10000) });
      if (id === key() && savedMode() === "paused") localStorage.removeItem(id);
    } catch {
      if (id === key()) {
        showProgress("本机已停用。联网后会重试同步停用设置。");
        scheduler()?.schedule(true, 60000);
      }
    }
  }

  // Never start a cloud job from an old local login hint. Consult the
  // signed-in account first, even when this browser used the index before.
  async function syncPreference(signal) {
    const id = key();
    const store = open("cloud");
    if (!store || savedMode() === "device") return;
    const valid = () => !signal.aborted && id === key() && open("cloud") && savedMode() !== "device";
    if (savedMode() === "paused") {
      await store.setAutomatic(false, { signal });
      if (valid() && savedMode() === "paused") {
        localStorage.removeItem(id);
        showProgress("云端自动更新已停用。");
      }
      return;
    }
    await store.known([], { signal });
    if (!valid()) return;
    if (store.automatic === false) {
      if (savedMode() === "cloud") localStorage.removeItem(id);
      remotePaused();
      return;
    }
    if (!store.automatic && savedMode() !== "cloud") return;
    cloudKey = id;
    autoCloud = store.automatic === true;
    if (!state().isEnabled()) state().setEnabled(true);
    refresh();
  }

  window.XiaoHeKnowledge = Object.freeze({
    mode, open, disable, pause, model, automatic, remotePaused, syncPreference, showProgress,
    memoryStore: () => device("memory:"),
    sessionLost: () => Boolean(cloudKey && (cloudKey !== key() || !open("cloud")))
  });

  function describeSources() {
    const docs = window.IELTSKnowledge?.documents() || [];
    const modeLabel = mode() === "device" ? "本机保存" : mode() === "cloud" ?
      (window.CloudAuth?.vectorBackend?.() ? storageLabel() : "云端模式") :
      state().isEnabled() ? "本页临时检索" : "关键词检索";
    field("summary").textContent = modeLabel + " · " + window.XiaoHeTools.lessons().length +
      " 课 · " + docs.length + " 条雅思资料";
    field("snippets").hidden = !window.IELTSKnowledge?.has();
  }
  function describe() {
    describeSources();
    field("pause").hidden = !mode();
    const cloud = field("where").querySelector('[value="cloud"]');
    cloud.disabled = !open("cloud");
    cloud.textContent = local ? "本机模型仅支持此设备" : cloud.disabled ? "云端 · 登录后可选" : "云端 · 同账号复用";
    field("where").value = mode() || (cloud.disabled ? "device" : "cloud");
    field("where").onchange();
    showProgress(progress);
  }

  function showResults(hits) {
    const list = field("matches");
    list.replaceChildren();
    for (const hit of hits) {
      const card = document.createElement("article");
      const name = document.createElement("strong");
      name.textContent = hit.source;
      const excerpt = document.createElement("div");
      excerpt.textContent = hit.text;
      card.append(name, excerpt);
      list.append(card);
    }
  }

  async function run(action) {
    if (controller || session !== key()) return;
    const current = controller = new AbortController();
    const signal = current.signal;
    const status = field("index-status");
    const where = field("where").value;
    const target = where === "device" ? "本机" : "云端";
    const prior = mode();
    const wasEnabled = state().isEnabled();
    const valid = () => !signal.aborted && current === controller && session === key();
    const busy = value => dialog.querySelectorAll("button:not(#xh-close), select").forEach(el => el.disabled = value);
    busy(true);
    showResults([]);
    try {
      if (action === "build") {
        const store = open(where);
        if (!store) throw new Error("INDEX_UNAVAILABLE");
        scheduler()?.stop();
        showProgress("");
        const auto = where === "cloud" && await store.setAutomatic(true, { signal });
        if (!valid()) return;
        localStorage.setItem(key(), where);
        cloudKey = where === "cloud" ? key() : "";
        autoCloud = auto;
        state().setEnabled(true);
        update();
        if (auto) {
          status.textContent = "云端自动更新已开启。关闭此窗口后会继续。";
          scheduler().schedule();
          return;
        }
        status.textContent = "正在核对已有索引，计算缺少的向量…";
        const report = await state().build({ signal });
        if (!valid()) return;
        if (!report?.available) throw new Error("INDEX_UNAVAILABLE");
        status.textContent = storageLabel() + "已收录 " + report.saved + " / " + report.total + " 条。" +
          (report.capped ? "已达到 4096 条索引上限，其余资料仍可用关键词搜索。" :
            report.saved === report.total ? "已完成。" : state().fallback() ? "向量服务暂不可用，请稍后补充。" :
            "本批已结束，点击建立或补充索引可继续。");
      } else if (action === "pause") {
        const cloud = automatic();
        await pause();
        if (valid()) status.textContent = savedMode() === "paused" ? "" :
          cloud ? "已停用自动更新，保留已建索引。" : "已停止语义检索，保留已建索引。";
      } else if (action === "erase") {
        if (!window.confirm("清空当前账号的" + target + "向量索引？课程、错题和聊天记录都会保留。")) return;
        if (where === mode()) state().setEnabled(false);
        else state().reset();
        status.textContent = "正在清空…";
        await open(where).clear({ signal });
        if (valid()) {
          if (where === "cloud") { cloudKey = ""; autoCloud = false; }
          status.textContent = "已清空" + target + "向量索引。";
        }
      } else if (action === "snippets") {
        if (!window.confirm("移除本机手动收录的雅思摘录？不会删除试卷和答题记录。已保存的向量可单独清空。")) return;
        state().reset();
        await window.IELTSKnowledge.clear();
        if (valid()) status.textContent = "已移除本机手动收录的摘录。";
      } else {
        const query = field("find").value.trim();
        if (!query) return;
        status.textContent = "检索中…";
        const { hits, semantic, available, confidence } = await state().find(query, { signal });
        if (!valid()) return;
        showResults(hits);
        status.textContent = (mode() && !available ? "索引暂不可用，" : "") +
          (semantic ? "语义和关键词" : "关键词") + "检索" + (hits.length ? "，显示 " + hits.length + " 条相关资料。" : "没有找到相关资料。") +
          (confidence === "low" ? "匹配依据不足，试试加上课号或原句。" : "");
      }
    } catch {
      if (valid() && action === "build" && !prior) {
        disable();
        state().setEnabled(wasEnabled);
      } else if (valid() && action === "build" && prior !== where) {
        try { localStorage.setItem(key(), prior); } catch {}
        cloudKey = prior === "cloud" ? key() : "";
        state().reset();
        scheduler()?.schedule(true);
      }
      if (valid()) status.textContent = action === "erase" ? "未能确认清空，请检查登录状态和网络后重试。" :
        action === "snippets" ? "移除失败，请检查浏览器存储。" : "未能完成，请检查存储权限或登录状态。仍可用关键词检索。";
    } finally {
      if (valid()) { busy(false); describe(); update(); controller = null; }
    }
  }

  function close() {
    controller?.abort();
    controller = null;
    dialog?.remove();
    dialog = null;
  }
  function show() {
    if (dialog) return;
    session = key();
    dialog = document.createElement("dialog");
    dialog.id = "xh-knowledge";
    dialog.className = "xh-panel";
    dialog.setAttribute("aria-labelledby", "xh-title");
    dialog.innerHTML = '<header><h2 id="xh-title">小何知识库</h2><button class="button button-secondary" id="xh-close">关闭</button></header>' +
      '<p id="xh-summary"></p><p id="xh-progress" role="status" hidden></p><form><label for="xh-find">查课程、语法笔记和雅思资料</label>' +
      '<div class="xh-actions"><input id="xh-find" type="search" required maxlength="300" placeholder="例如 航班延误、雅思听力错题">' +
      '<button class="button button-primary">检索</button></div></form>' +
      '<p id="xh-index-status" role="status"></p><div class="xh-results" id="xh-matches"></div>' +
      '<hr><label for="xh-where">向量保存位置</label><select id="xh-where"><option value="device">仅此设备</option>' +
      '<option value="cloud">云端 · 登录后可选</option></select>' +
      '<p>' + (local ? "向量由本机模型计算。" :
        "Cloudflare 会为当前问题、课程和雅思资料计算向量，使用 Workers AI 额度。") +
      '课程索引只保存课程和雅思资料的向量及指纹。历史对话在本机筛选，不发送给向量服务。个人记忆的向量检索需在记忆设置中单独开启。</p>' +
      '<p id="xh-cloud-info" hidden>开启后，新增和修改的内容会自动更新到 Supabase。同账号的手机和电脑可共用索引，停用也会同步。手动摘录只在有原文的设备可查。</p>' +
      '<div class="xh-actions"><button class="button button-primary" id="xh-build">建立或补充索引</button>' +
      '<button class="button button-secondary" id="xh-pause">停用</button><button class="button button-secondary" id="xh-erase">清空所选索引</button>' +
      '<button class="button button-secondary" id="xh-snippets">移除雅思摘录</button></div>';
    document.body.append(dialog);
    field("close").onclick = () => dialog.close();
    field("where").onchange = () => {
      const cloud = field("where").value === "cloud";
      field("cloud-info").hidden = !cloud;
      field("build").textContent = cloud && window.CloudAuth?.vectorBackend?.() !== "cloudflare"
        ? automatic() ? "检查更新" : "开启云端自动更新" : "建立或补充索引";
    };
    dialog.addEventListener("close", close, { once: true });
    dialog.querySelector("form").onsubmit = event => { event.preventDefault(); run("find"); };
    for (const action of ["build", "pause", "erase", "snippets"]) field(action).onclick = () => run(action);
    describe();
    dialog.showModal();
    field("find").focus({ preventScroll: true });
  }

  document.querySelectorAll("[data-xh-knowledge]").forEach(button => button.addEventListener("click", show));
  window.addEventListener("xiaohe:knowledge-changed", () => {
    if (dialog && session === key()) { describeSources(); showResults([]); }
  });
  function accountChanged() {
    if (dialog && session !== key()) dialog.close();
    if (cloudKey && (cloudKey !== key() || !open("cloud"))) {
      cloudKey = progress = "";
      autoCloud = false;
      state()?.reset({ restoreMode: true });
    }
    scheduler()?.restart();
  }
  window.addEventListener("hexin:auth-changed", accountChanged);
  window.addEventListener("storage", event => {
    if (event.key === "hexin-active-workspace:v1") return accountChanged();
    if ((!event.key || event.key === key()) && state()) {
      cloudKey = progress = "";
      autoCloud = false;
      state().reset({ restoreMode: true });
      scheduler()?.restart();
      refresh();
    }
  });
})();
