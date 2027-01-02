(function () {
  "use strict";
  const memory = window.XiaoHeMemory;
  const knowledge = window.XiaoHeKnowledge;
  const owner = () => window.AccountWorkspace?.currentOwner?.() || "guest";
  const endpoint = String(window.APP_CONFIG?.agentApiBase || "").replace(/\/$/, "");
  const setting = () => "xiaohe:memory-search:v1:" + knowledge.model + ":" + owner();
  const dataKey = "hexin-xiaohe-memory:v1";
  const entries = () => Object.entries(memory.active()).flatMap(([kind, items]) =>
    items.map(item => ({ ...item, kind })));
  const permitted = () => {
    if (owner() === "guest") return !window.CloudAuth?.getState?.().signedIn;
    const auth = window.CloudAuth?.getState?.();
    return auth?.signedIn && auth.userId === owner();
  };
  function enabled() {
    try { return permitted() && localStorage.getItem(setting()) === "on"; } catch { return false; }
  }
  const compact = row => window.XiaoHeContext.compactText(row.text, "", 180,
    s => Math.max(Math.ceil(s.length / 3), window.XiaoHeContext.estimateTokens(s)));
  // Personal summaries have their own local cache. Do not send old conversations,
  // tool responses, email addresses or contact information for background indexing.
  const indexable = row => (row.kind !== "recentTasks" || row.pinned) &&
    memory.safe(row.text) && !/@|https?:\/\/|\d[\d\s-]{7,}\d/.test(row.text);
  const documents = () => entries().filter(indexable).map(row => ({ ...row, input: compact(row) })).filter(row => row.input);
  let revision = 0, current, waitUntil = 0;
  const indexedTasks = new WeakSet();
  function invalidate() {
    revision++;
    current?.abort();
    current = null;
  }
  function changed() {
    invalidate();
    if (enabled()) knowledge.memoryStore().retain(documents().map(row => row.input)).catch(() => {});
  }
  async function configure(on) {
    invalidate();
    if (on) localStorage.setItem(setting(), "on");
    else {
      localStorage.removeItem(setting());
      await knowledge.memoryStore().clear({});
    }
  }

  async function encode(texts, dimensions, signal) {
    if (!texts.length || Date.now() < waitUntil || !enabled()) return [];
    const response = await fetch(endpoint + "/api/embeddings", {
      method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ texts })
    });
    if (!response.ok) {
      waitUntil = Date.now() + (response.status === 429 ? 600000 : 60000);
      return [];
    }
    const result = await response.json();
    if (result.model !== knowledge.model || result.data?.length !== texts.length) return [];
    return result.data.flatMap((row, i) => {
      if (!Array.isArray(row) || row.length !== dimensions || !row.every(Number.isFinite)) return [];
      const norm = Math.hypot(...row);
      return norm && Number.isFinite(norm) ?
        [{ text: texts[i], vector: Float32Array.from(row, v => v / norm) }] : [];
    });
  }

  async function recall(query, { signal, vector, model, scope } = {}) {
    if (signal?.aborted || !permitted() || !memory.safe(query)) return [];
    const blocked = window.XiaoHeTools.exclusions(query);
    if (blocked.memory || blocked.tools) return [];
    const id = owner(), start = revision;
    const valid = () => !signal?.aborted && id === owner() && revision === start && permitted();
    const rows = entries();
    if (!rows.length) return [];
    const scores = new Map();
    if (enabled() && model === knowledge.model && vector?.length && !current) {
      const store = knowledge.memoryStore();
      const docs = documents();
      const texts = [...new Set(docs.map(row => row.input))];
      const job = current = new AbortController();
      const abort = () => job.abort();
      const timer = setTimeout(abort, 2300);
      signal?.addEventListener("abort", abort, { once: true });
      const params = { signal: job.signal };
      try {
        const known = await store.known(texts, params);
        const cached = await store.match(vector, [...known], params);
        // Reuse the current question vector. At most one small extra request,
        // only when a saved item is new or has changed.
        const missing = texts.filter(text => !known.has(text));
        const batch = window.XiaoHeContext.selectWithinBudget(missing, 1600,
          text => 1 + window.XiaoHeContext.relevance(text, query), window.XiaoHeContext.estimateTokens).slice(0, 12);
        if (batch.length && valid() && !job.signal.aborted && enabled() && !indexedTasks.has(scope)) {
          if (scope && typeof scope === "object") indexedTasks.add(scope);
          try {
            const additions = await encode(batch, vector.length, job.signal);
            if (additions.length && valid() && enabled() && !job.signal.aborted) {
              await store.upsert(additions, params);
              for (const entry of additions) cached.set(entry.text,
                entry.vector.reduce((sum, n, i) => sum + n * vector[i], 0));
            }
          } catch { /* Previously indexed items still participate on timeout. */ }
        }
        for (const doc of docs) scores.set(doc.text, cached.get(doc.input) || 0);
      } catch { /* Private browsing or a storage error leaves local term retrieval available. */ }
      finally {
        signal?.removeEventListener("abort", abort);
        clearTimeout(timer);
        if (job === current) current = null;
      }
    }
    if (!valid()) return [];
    const threshold = model?.includes("mpnet") ? 0.42 : 0.63;
    const candidates = rows.map(row => ({ ...row, semantic: scores.get(row.text) || 0 }));
    return window.XiaoHeRanking.rank(query, candidates, { threshold })
      .filter(row => row.confidence !== "low")
      .slice(0, 6).map(row => ({ kind: row.kind, text: row.text,
        score: Math.min(1, Math.max(row.semantic >= threshold ? row.semantic : 0, row.confidence === "high" ? .72 : .5)) }));
  }

  window.XiaoHeMemorySearch = Object.freeze({ recall, enabled, configure });
  window.addEventListener("hexin:data-changed", event => { if (event.detail?.key === dataKey) changed(); });
  window.addEventListener("hexin:snapshot-restored", event => { if (event.detail?.keys?.includes(dataKey)) changed(); });
  window.addEventListener("xiaohe:index-change", invalidate);
  window.addEventListener("storage", event => {
    if (!event.key || event.key === dataKey || event.key === setting()) changed();
    if (!event.key || event.key === "hexin-active-workspace:v1") close();
  });
  window.addEventListener("hexin:auth-changed", () => {
    invalidate();
    if (panel && (!permitted() || account !== owner())) close();
  });

  const labels = { goals: "学习目标", preferences: "教学偏好", facts: "知识与笔记", recentTasks: "任务记录" };
  let panel, account, editing;
  const field = name => panel.querySelector("#xm-" + name);
  const button = (text, action) => {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = text;
    el.addEventListener("click", () => {
      if (account !== owner() || !permitted()) return close();
      action();
    });
    return el;
  };
  function close() {
    invalidate();
    panel?.remove();
    panel = editing = null;
  }
  function edit(kind = "facts", value = "", old = "") {
    editing = old;
    field("kind").value = kind;
    field("kind").disabled = !!old;
    field("text").value = value;
    field("save").textContent = old ? "保存修改" : "添加记忆";
    field("cancel").hidden = !old;
    field("text").focus();
  }
  function list() {
    if (!panel || account !== owner() || !permitted()) return close();
    const root = field("list");
    root.replaceChildren();
    for (const [kind, rows] of Object.entries(memory.read())) {
      const results = rows.filter(row => row.text.toLowerCase().includes(field("filter").value.trim().toLowerCase()));
      if (!results.length) continue;
      const heading = document.createElement("h3");
      heading.textContent = labels[kind] + " · " + results.length;
      root.append(heading);
      for (const row of results) {
        const card = document.createElement("article");
        const text = document.createElement("div");
        text.textContent = row.text;
        const meta = document.createElement("small");
        meta.textContent = [new Date(row.updatedAt).toLocaleDateString(),
          row.pinned ? "已置顶" : memory.expired(kind, row) ? "已归档，置顶可恢复" : ""].filter(Boolean).join(" · ");
        const change = action => {
          if (!memory.change(kind, row.text, action)) field("status").textContent = "记录已变化，请重新检查。";
          if (editing === row.text) edit();
          list();
        };
        card.append(text, meta, button(row.pinned ? "取消置顶" : "置顶", () => change("pin")));
        if (kind !== "recentTasks") card.append(button("编辑", () => edit(kind, row.text, row.text)));
        card.append(button("删除", () => {
          if (window.confirm("删除这条学习记忆？聊天记录会保留。") && account === owner()) change("delete");
        }));
        root.append(card);
      }
    }
    if (!root.childElementCount) root.textContent = field("filter").value ? "没有匹配的记忆。" : "还没有保存学习记忆。";
  }
  function open(value = "") {
    if (panel || !permitted()) return;
    account = owner();
    panel = document.createElement("dialog");
    panel.id = "xh-memory";
    panel.className = "xh-panel";
    panel.setAttribute("aria-labelledby", "xm-title");
    panel.innerHTML = '<header><h2 id="xm-title">学习记忆</h2><button type="button" class="button button-secondary" id="xm-close">关闭</button></header>' +
      '<p>登录后，记忆随账号同步。未置顶的任务记录在 30 天后归档，笔记在 180 天后归档。归档内容不再自动引用。</p>' +
      '<form><label for="xm-kind">类别</label><select id="xm-kind"><option value="facts">知识与笔记</option><option value="goals">学习目标</option><option value="preferences">教学偏好</option></select>' +
      '<label for="xm-text">记忆内容</label><textarea id="xm-text" required maxlength="1500" rows="3" placeholder="例如，雅思口语目标 7 分，希望多练习对比题"></textarea>' +
      '<div class="xh-actions"><button class="button button-primary" id="xm-save">添加记忆</button><button type="button" class="button button-secondary" id="xm-cancel" hidden>取消编辑</button></div></form>' +
      '<div role="status" id="xm-status"></div><label class="xm-opt"><input type="checkbox" id="xm-vector">使用记忆向量检索</label>' +
      '<small id="xm-policy"></small><hr><input type="search" aria-label="查找记忆" id="xm-filter" placeholder="查找记忆"><div id="xm-list"></div>';
    document.body.append(panel);
    field("policy").textContent = "开启语义检索后，为目标、偏好、笔记和置顶任务计算向量。" +
      (knowledge.model.startsWith("@cf/") ? "片段会发送到 Cloudflare，使用 Workers AI 额度。" : "使用本机模型。") +
      "记忆向量仅保存在此设备，关闭会清除缓存。";
    field("vector").checked = enabled();
    field("vector").onchange = async event => {
      const original = panel;
      try {
        await configure(event.target.checked);
        if (panel === original) field("status").textContent = enabled() ?
          (window.XiaoHeRetrieval.isEnabled() ? "开始提问后会自动建立记忆索引。" : "请先在聊天中开启语义检索。") : "本机记忆向量已清除。";
      } catch {
        if (panel === original) { field("vector").checked = enabled(); field("status").textContent = "请检查浏览器存储权限。"; }
      }
    };
    panel.querySelector("form").onsubmit = event => {
      event.preventDefault();
      if (!permitted() || owner() !== account) return close();
      const kind = field("kind").value;
      const text = field("text").value.trim().replace(/\s+/g, " ");
      if (!memory.safe(text) || text.length > 1500) {
        field("status").textContent = "请填写简短的学习内容，不要包含密码或密钥。";
        return;
      }
      if (editing && !memory.read()[kind].some(row => row.text === editing)) {
        field("status").textContent = "记录已变化，请重新选择。";
        list();
        return;
      }
      const data = memory.remember(kind, text, { replace: editing });
      if (!data[kind].some(item => item.text === text)) { field("status").textContent = "保存失败，请检查存储空间。"; return; }
      field("status").textContent = "已保存。";
      field("filter").value = "";
      edit();
      list();
    };
    field("close").onclick = close;
    field("cancel").onclick = () => edit();
    field("filter").oninput = list;
    panel.addEventListener("cancel", close);
    list();
    panel.showModal();
    if (value) {
      edit("facts", value);
      if (value.length > field("text").maxLength) field("status").textContent = "请精简到 1500 字以内再保存。";
    }
  }
  document.querySelector("#xh-memory-open")?.addEventListener("click", () => open());
  window.XiaoHeMemoryPanel = Object.freeze({ open });
})();
