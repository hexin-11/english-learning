(function () {
  "use strict";
  const labels = {
    zh: ["选择模型", "自动选择", "本机微调", "图片识别请选自动或 Gemini。", "暂时无法获取模型列表。", "重试", "上次选择的模型暂不可用，请切换模型或重试。"],
    en: ["Choose model", "Auto", "Local tutor", "Select Auto or Gemini for images.", "Could not load models.", "Retry", "Your previous model is unavailable. Switch models or retry."],
    ko: ["모델 선택", "자동 선택", "로컬 튜터", "이미지는 자동 선택 또는 Gemini를 사용하세요.", "모델을 불러올 수 없습니다.", "다시 시도", "이전 모델을 사용할 수 없습니다. 모델을 바꾸거나 다시 시도하세요."],
    ja: ["モデルを選択", "自動選択", "ローカル", "画像には自動選択または Gemini を選んでください。", "モデルを取得できませんでした。", "再試行", "前回のモデルは利用できません。変更するか再試行してください。"]
  };
  const names = {
    "gpt-6.3-astra": "GPT-6.3 Astra", "gpt-6.2-sol": "GPT-6.2 Sol", "gpt-6.1-terra": "GPT-6.1 Terra",
    "gpt-5.4-mini": "GPT-5.4 mini", "gpt-5.4": "GPT-5.4", "gpt-5.4-nano": "GPT-5.4 nano",
    openai: "OpenAI", gemini: "Gemini", "cloudflare-workers-ai": "Cloudflare", local: "Qwen"
  };
  const known = id => typeof id === "string" && Object.hasOwn(names, id);
  const privateModel = id => id === "openai" || id === "local" || id?.startsWith?.("gpt-");
  const loopback = base => /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(base);
  const requiresLogin = (id, base) => privateModel(id) && !(id === "local" && loopback(base));
  function provider(id) {
    return privateModel(id) ? (id === "local" ? "local-qwen" : "openai") : known(id) ? id : "";
  }
  function modelLabel(source, model) {
    if (source === "openai" && known(model) && model.startsWith("gpt-")) return names[model];
    if (source === "gemini" && /flash/i.test(model)) return "Gemini Flash";
    if (source === "cloudflare-workers-ai" && /llama-3\.3-70b/i.test(model)) return "Llama 3.3 70B";
    return source === "local-qwen" ? "Qwen" : known(source) ? names[source] : "";
  }

  function create({ locale, owner, apiBase, changed }) {
    const select = document.getElementById("agent-model-select");
    if (!select) return;
    const notice = document.getElementById("agent-model-notice");
    const words = labels[locale()] || labels.zh;
    const storageKey = account => "hexin-xiaohe-model:v1:" + account;
    let account, choice, loadedAt, request, busy = false, image = false, failed = false;
    let models = new Map();
    document.getElementById("agent-model-label").textContent = words[0];

    function restore() {
      if (account === owner()) return;
      request?.abort();
      request = null;
      account = owner();
      models.clear();
      loadedAt = 0;
      failed = false;
      choice = "auto";
      try {
        const saved = localStorage.getItem(storageKey(account));
        if (known(saved) && (account !== "guest" || !requiresLogin(saved, apiBase()))) choice = saved;
      } catch { /* Selections can still be used for this page. */ }
      render();
    }
    function updateNotice() {
      const unsupported = image && !["auto", "gemini"].includes(choice);
      const unavailable = !request && choice !== "auto" && !models.has(choice);
      const message = unsupported ? words[3] : failed ? words[4] : unavailable ? words[6] : "";
      notice.hidden = !message;
      notice.textContent = message;
      if (!unsupported && (failed || unavailable)) {
        const retry = document.createElement("button");
        retry.type = "button";
        retry.textContent = words[5];
        retry.addEventListener("click", () => refresh(true));
        notice.append(retry);
      }
      select.disabled = busy || Boolean(request && !models.size);
      select.title = words[0] + " · " + (models.get(choice) || select.selectedOptions[0]?.textContent || words[1]);
    }
    function render() {
      select.replaceChildren(new Option(words[1], "auto"));
      // A missing saved model must not silently turn into a different model.
      if (choice !== "auto" && !models.has(choice)) {
        const missing = new Option(names[choice], choice);
        missing.disabled = true;
        select.add(missing);
      }
      for (const id of Object.keys(names)) {
        if (!models.has(id)) continue;
        const model = models.get(id);
        const title = id === "local" ? words[2] : modelLabel(id, model);
        const option = new Option(title, id);
        option.title = model;
        select.add(option);
      }
      select.value = choice;
      updateNotice();
    }
    async function refresh(force = false) {
      restore();
      if (!apiBase() || (!force && (request || Date.now() - loadedAt < 120000))) return;
      request?.abort();
      const current = account;
      const controller = new AbortController();
      request = controller;
      failed = false;
      updateNotice();
      const timer = setTimeout(() => controller.abort(), 9500);
      try {
        const signal = controller.signal;
        const authorized = current !== "guest" && !loopback(apiBase()) &&
          await window.CloudAuth?.getTutorModels?.(current, signal, apiBase());
        const response = authorized || await fetch(apiBase() + "/api/chat/models",
          { signal, credentials: "omit", cache: "no-store", redirect: "error" });
        if (!response.ok) throw new Error("MODEL_LIST");
        const data = await response.json();
        if (request !== controller || current !== owner()) return;
        if (!Array.isArray(data.models)) throw new Error("MODEL_LIST");
        const list = new Map();
        for (const entry of data.models) {
          if (!known(entry?.id) || (!authorized && requiresLogin(entry.id, apiBase()))) continue;
          list.set(entry.id, typeof entry.model === "string" ? entry.model.slice(0, 96) : "");
        }
        if (list.has("openai") && list.has(list.get("openai"))) list.delete("openai");
        models = list;
        loadedAt = Date.now();
      } catch {
        if (request === controller) failed = true;
      } finally {
        clearTimeout(timer);
        if (request === controller) { request = null; render(); }
      }
    }
    select.addEventListener("change", () => {
      if (owner() !== account || busy || (select.value !== "auto" && !models.has(select.value))) {
        restore();
        render();
        return;
      }
      choice = select.value;
      try { localStorage.setItem(storageKey(account), choice); } catch { /* In-memory only. */ }
      updateNotice();
      changed(choice);
    });
    restore();
    return {
      refresh, restore,
      value() { restore(); return choice; },
      update(active, hasImage) { busy = active; image = hasImage; updateNotice(); },
      acceptsImage() {
        if (["auto", "gemini"].includes(choice)) return true;
        select.focus();
        return false;
      }
    };
  }
  window.XiaoHeModels = Object.freeze({ create, provider, requiresLogin, modelLabel });
})();
