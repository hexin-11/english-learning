(function () {
  "use strict";

  const owner = () => window.AccountWorkspace?.currentOwner?.() || "guest";
  const local = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/?$/.test(window.APP_CONFIG?.agentApiBase || "");
  const model = local ? "sentence-transformers/paraphrase-multilingual-mpnet-base-v2" : "@cf/baai/bge-m3";
  const key = () => "xiaohe-index:v1:" + model + ":" + owner();

  function mode() {
    try {
      const saved = localStorage.getItem(key());
      return saved === "device" || (!local && saved === "cloud" && owner() !== "guest") ? saved : "";
    } catch { return ""; }
  }

  function disable() {
    try { localStorage.removeItem(key()); } catch {}
  }

  // One IndexedDB record per account and model. Read/modify/write in a
  // single transaction so concurrent tabs cannot overwrite a clear.
  function device() {
    const id = key();
    let epoch;
    const hashes = new Map();
    const check = signal => {
      if (signal?.aborted || id !== key()) throw new Error("INDEX_CANCELLED");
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
            if (event.type === "abort" || signal?.aborted || id !== key()) reject(new Error("INDEX_CANCELLED"));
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

  window.XiaoHeKnowledge = Object.freeze({ mode, open, disable, model });
  let session, dialog, controller;
  const field = name => dialog.querySelector("#xh-" + name);
  const state = () => window.XiaoHeRetrieval;
  const update = () => window.dispatchEvent(new Event("xiaohe:index-change"));
  const storageLabel = () => mode() === "device" ? "本机" :
    window.CloudAuth?.vectorBackend?.() === "cloudflare" ? "Cloudflare 私有库" : "Supabase pgvector";

  function describe() {
    const docs = window.IELTSKnowledge?.documents() || [];
    const modeLabel = mode() === "device" ? "本机保存" : mode() === "cloud" ?
      (window.CloudAuth?.vectorBackend?.() ? storageLabel() : "云端模式") :
      state().isEnabled() ? "本页临时检索" : "关键词检索";
    field("summary").textContent = modeLabel + " · " + window.XiaoHeTools.lessons().length +
      " 课 · " + docs.length + " 条雅思资料";
    field("pause").hidden = !mode();
    field("snippets").hidden = !window.IELTSKnowledge?.has();
    const cloud = field("where").querySelector('[value="cloud"]');
    cloud.disabled = !open("cloud");
    cloud.textContent = local ? "本机模型仅支持此设备" : cloud.disabled ? "云端 · 登录后可选" : "云端 · 同账号复用";
    field("where").value = mode() || "device";
    field("where").onchange();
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
        if (!open(where)) throw new Error("INDEX_UNAVAILABLE");
        localStorage.setItem(key(), where);
        state().setEnabled(true);
        update();
        status.textContent = "正在核对已有索引，计算缺少的向量…";
        const report = await state().build({ signal });
        if (!valid()) return;
        if (!report?.available) throw new Error("INDEX_UNAVAILABLE");
        status.textContent = storageLabel() + "已收录 " + report.saved + " / " + report.total + " 条。" +
          (report.capped ? "已达到 4096 条索引上限，其余资料仍可用关键词搜索。" :
            report.saved === report.total ? "已完成。" : state().fallback() ? "向量服务暂不可用，请稍后补充。" :
            "本批已结束，点击建立或补充索引可继续。");
      } else if (action === "pause") {
        state().setEnabled(false);
        status.textContent = "已停止语义检索，保留已建索引。";
      } else if (action === "erase") {
        if (!window.confirm("清空当前账号的" + target + "向量索引？课程、错题和聊天记录都会保留。")) return;
        if (where === mode()) state().setEnabled(false);
        else state().reset();
        status.textContent = "正在清空…";
        await open(where).clear({ signal });
        if (valid()) status.textContent = "已清空" + target + "向量索引。";
      } else if (action === "snippets") {
        if (!window.confirm("移除本机手动收录的雅思摘录？不会删除试卷和答题记录。已保存的向量可单独清空。")) return;
        state().reset();
        await window.IELTSKnowledge.clear();
        if (valid()) status.textContent = "已移除本机手动收录的摘录。";
      } else {
        const query = field("find").value.trim();
        if (!query) return;
        status.textContent = "检索中…";
        const { hits, semantic, available } = await state().find(query, { signal });
        if (!valid()) return;
        showResults(hits);
        status.textContent = (mode() && !available ? "索引暂不可用，" : "") +
          (semantic ? "语义和关键词" : "关键词") + "检索" + (hits.length ? "，显示 " + hits.length + " 条相关资料。" : "没有找到相关资料。");
      }
    } catch {
      if (valid() && action === "build" && !prior) {
        disable();
        state().setEnabled(wasEnabled);
      } else if (valid() && action === "build" && prior !== where) {
        try { localStorage.setItem(key(), prior); } catch {}
        state().reset();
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
      '<p id="xh-summary"></p><form><label for="xh-find">查课程、语法笔记和雅思资料</label>' +
      '<div class="xh-actions"><input id="xh-find" type="search" required maxlength="300" placeholder="例如 航班延误、雅思听力错题">' +
      '<button class="button button-primary">检索</button></div></form>' +
      '<p id="xh-index-status" role="status"></p><div class="xh-results" id="xh-matches"></div>' +
      '<hr><label for="xh-where">向量保存位置</label><select id="xh-where"><option value="device">仅此设备</option>' +
      '<option value="cloud">云端 · 登录后可选</option></select>' +
      '<p>建立索引会持续开启语义检索。' + (local ? "向量由本机模型计算。" :
        "Cloudflare 会用问题、课程、雅思资料、历史对话和记忆片段计算向量，消耗 Workers AI 额度。") +
      '索引只保存课程和雅思资料的向量及指纹。</p>' +
      '<p id="xh-cloud-info" hidden>云端会向 Supabase 发送指纹和向量。未建表时，私教账号使用 Cloudflare 私有库。其他设备也需有对应原文。</p>' +
      '<div class="xh-actions"><button class="button button-primary" id="xh-build">建立或补充索引</button>' +
      '<button class="button button-secondary" id="xh-pause">停用</button><button class="button button-secondary" id="xh-erase">清空所选索引</button>' +
      '<button class="button button-secondary" id="xh-snippets">移除雅思摘录</button></div>';
    document.body.append(dialog);
    field("close").onclick = () => dialog.close();
    field("where").onchange = () => { field("cloud-info").hidden = field("where").value !== "cloud"; };
    dialog.addEventListener("close", close, { once: true });
    dialog.querySelector("form").onsubmit = event => { event.preventDefault(); run("find"); };
    for (const action of ["build", "pause", "erase", "snippets"]) field(action).onclick = () => run(action);
    describe();
    dialog.showModal();
    field("find").focus({ preventScroll: true });
  }

  document.querySelectorAll("[data-xh-knowledge]").forEach(button => button.addEventListener("click", show));
  window.addEventListener("hexin:auth-changed", () => { if (dialog && session !== key()) dialog.close(); });
  window.addEventListener("storage", event => {
    if (dialog && session !== key()) dialog.close();
    if ((!event.key || event.key === key()) && state()) {
      state().setEnabled(Boolean(mode()) || local);
      update();
    }
  });
})();
