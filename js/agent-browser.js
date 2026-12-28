(function () {
  "use strict";

  const sets = window.IELTSPracticeSets || [];
  const places = window.IELTSDates?.locations || [];
  const papers = new Map(sets.map(set => [set.id, set]));
  const locations = new Map(places.map(loc => [loc.id, loc]));
  const pages = { academic: "学术类", general: "培训类", listening: "听力", reading: "阅读", writing: "写作", speaking: "口语" };
  const kinds = { pdf: "试卷 PDF", audio: "录音 MP3", answers: "答案 PDF" };
  const owner = () => window.AccountWorkspace?.currentOwner?.() || "guest";
  const compact = text => text.normalize("NFKC").replace(/[\t ]+/g, "").toLowerCase();
  const accountMessage = "请用已关联电脑的私课账号登录，再打开官网助手。";
  const offlineMessage = "官网助手暂时不可用。请确认电脑上的小何桥接服务和 Chrome 可用，或稍后重试。";

  function fileFor(set, kind) {
    if (!set || !Object.hasOwn(kinds, kind)) return "";
    return kind === "audio" ? set.audio || "" : kind === "answers" ? set.answerUrl || "" : set.pdf;
  }

  // Match whole direct commands. Quoted examples, exclusions and arbitrary
  // URLs never become browser tasks or downloads.
  function parse(message) {
    if (typeof message !== "string" || message.length > 150) return null;
    const match = compact(message.trim()).match(/^官网(查询|下载):(.+?)[。!！]?$/);
    if (!match) return null;
    const input = match[2];
    if (match[1] === "下载") {
      const file = input.match(/^([a-z]{1,2}\d{2})(音频|录音|mp3|试卷|题目|pdf|答案)$/);
      if (!file) return null;
      const setId = file[1];
      const kind = /音频|录音|mp3/.test(file[2]) ? "audio" : file[2] === "答案" ? "answers" : "pdf";
      return fileFor(papers.get(setId), kind) ? { action: "resource", setId, kind } : null;
    }
    const topic = input.replace(/^雅思/, "").replace(/(?:样题|练习)$/, "");
    const page = Object.keys(pages).find(key => pages[key] === topic);
    if (page) return { action: "read", page };
    const date = input.match(/^(.+?)(?:(20\d\d)[年-](0?[1-9]|1[012])月?)?(?:雅思)?(?:考期|考试日期)$/);
    if (!date) return null;
    const place = places.find(loc => [loc.id, loc.label, loc.labelEn, loc.label.split(" · ").at(-1),
      loc.labelEn?.split(" · ").at(-1), loc.id === "cn" ? "中国大陆" : ""].some(name => name && compact(name) === date[1]));
    return place ? { action: "dates", location: place.id,
      ...(date[2] ? { month: date[2] + "-" + date[3].padStart(2, "0") } : {}) } : null;
  }

  const sources = new Set([...sets.map(set => set.source), ...places.flatMap(place =>
    [place.source, ...Object.values(place.sources || {})])]);
  const assets = new Set(sets.flatMap(set => [set.pdf, set.answerUrl, set.audio]).filter(Boolean));
  const publicLink = url => typeof url === "string" && (sources.has(url) || assets.has(url) ||
    /^https:\/\/ielts\.org\/cdn\/(?:[a-z0-9_-]+\/)+[a-z0-9._-]+\.(?:pdf|mp3)$/i.test(url));

  // Bound both account lookup and response parsing. A caller can cancel or
  // switch users even if a stalled backend ignores AbortSignal.
  async function query(body, signal) {
    const controller = new AbortController();
    let timer, cancel;
    const stop = new Promise((resolve, reject) => {
      cancel = () => {
        reject(new Error("TASK_INTERRUPTED"));
        controller.abort();
      };
      if (signal?.aborted) { cancel(); return; }
      signal?.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(() => {
        resolve({ message: "官网查询超过 55 秒，已停止。请检查电脑网络后重试。" });
        controller.abort();
      }, 55000);
    });
    try {
      if (controller.signal.aborted) return await stop;
      return await Promise.race([stop, lookup(body, controller.signal)]);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }
  }

  async function lookup(body, signal) {
    const user = owner();
    if (user === "guest" || !window.CloudAuth?.postBrowserTask) return { message: accountMessage };
    const response = await window.CloudAuth.postBrowserTask(user, body, signal);
    if (signal?.aborted || user !== owner()) throw new Error("TASK_OWNER_CHANGED");
    if (!response || [401, 403].includes(response.status)) return { message: accountMessage };
    if (response.status === 429) return { message: "请求过于频繁，请稍后再试。" };
    if (!response.ok) return { message: offlineMessage };
    const data = await response.json();
    if (owner() !== user || signal?.aborted || data.provider !== "playwright" ||
      data.action !== body.action || !sources.has(data.source)) throw new Error("INVALID_RESULT");
    const links = [];
    const lines = [data.title];
    let download;
    if (data.action === "read") {
      lines.push(data.text);
      for (const link of data.links) if (publicLink(link.url)) links.push(link);
    } else if (data.action === "resource") {
      const set = papers.get(body.setId);
      const url = fileFor(set, body.kind);
      if (!url || data.setId !== body.setId || data.kind !== body.kind || data.url !== url ||
          data.source !== set.source) throw new Error("INVALID_RESOURCE");
      lines.push("已核对 " + body.setId.toUpperCase() + " 的" + kinds[body.kind] + "。尚未下载。");
      links.push({ title: "打开官方文件", url });
      download = { url, setId: body.setId, kind: body.kind, user };
    } else if (data.action === "dates") {
      const place = locations.get(body.location);
      if (!place || data.location !== body.location || data.source !== (place.sources?.[body.month] || place.source)) {
        throw new Error("INVALID_LOCATION");
      }
      lines[0] = [place.label, body.month, "雅思学术类"].filter(Boolean).join(" ");
      lines.push((data.stale ? "已保存的考期，非实时数据" : "官网公开场次") + " · " + data.asOf);
      if (place.scope === "national") lines.push("全国计划不代表各城市都有场次。");
      if (data.partial && !data.stale) lines.push("部分考点未返回数据，仅展示查询成功的场次。");
      if (!data.computer.length && !data.paper.length) lines.push("所选范围内暂无已收录的场次。");
      for (const [key, label] of [["computer", "机考"], ["paper", "纸笔"]]) {
        if (data[key].length) lines.push(label + "　" + data[key].join("、"));
      }
      lines.push("官网可能只展示部分日期，请在报名页核实余位。");
    }
    links.unshift({ title: "查看官网原文", url: data.source });
    return { message: lines.join("\n"), links, download };
  }

  async function request(body, signal) {
    try {
      const { message, links = [] } = await query(body, signal);
      return [message, ...links.flatMap(link => [link.title, link.url])].join("\n");
    } catch (error) {
      if (signal?.aborted || error.message === "TASK_OWNER_CHANGED") throw error;
      return offlineMessage;
    }
  }

  // The desktop checks the URL and content type. Only a new button click in
  // this browser fetches bytes, validates their signature and offers a file.
  async function downloadFile(file, signal) {
    if (file.user !== owner() || file.url !== fileFor(papers.get(file.setId), file.kind)) throw new Error("INVALID_RESOURCE");
    const response = await fetch(file.url, { signal, credentials: "omit", referrerPolicy: "no-referrer", redirect: "error" });
    const audio = file.kind === "audio";
    const limit = audio ? 32 * 1024 * 1024 : 16 * 1024 * 1024;
    const mime = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (response.status !== 200 || !response.body || response.url !== file.url ||
      (audio ? !["audio/mpeg", "audio/mp3"].includes(mime) : mime !== "application/pdf")
      || Number(response.headers.get("content-length")) > limit) throw new Error("UNEXPECTED_FILE");
    const reader = response.body.getReader();
    const parts = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) throw new Error("FILE_TOO_LARGE");
        parts.push(value);
      }
    } finally { await reader.cancel().catch(() => {}); }
    const blob = new Blob(parts, { type: mime });
    const bytes = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
    const mp3 = (bytes[0] === 73 && bytes[1] === 68 && bytes[2] === 51)
      || (bytes[0] === 255 && (bytes[1] & 0xe6) === 0xe2);
    if (signal.aborted || file.user !== owner() || size < 8 || (audio ? !mp3 : !new TextDecoder().decode(bytes).startsWith("%PDF-"))) {
      throw new Error("INVALID_FILE");
    }
    const anchor = document.createElement("a");
    anchor.href = URL.createObjectURL(blob);
    anchor.download = "IELTS-" + file.setId.toUpperCase() + "-" + file.kind + (audio ? ".mp3" : ".pdf");
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(anchor.href), 60000);
  }

  function open() {
    if (document.getElementById("xh-browser")) return;
    const dialog = document.createElement("dialog");
    dialog.id = "xh-browser";
    dialog.className = "xh-panel";
    dialog.setAttribute("aria-labelledby", "xh-browser-title");
    dialog.innerHTML = [
      '<form><header><h2 id="xh-browser-title">雅思官网助手</h2>',
      '<button type="button" class="button button-secondary" id="xh-browser-close">关闭</button></header>',
      '<p>在关联电脑上打开独立浏览器，仅查询雅思官方公开页面。文件由你确认后下载到当前设备。</p>',
      '<label>任务<select id="xh-browser-action"><option value="read">查看官网资料</option>',
      '<option value="dates">查询学术类考期</option><option value="resource">核对下载文件</option></select></label>',
      '<label>资料类型<select id="xh-browser-page"></select></label>',
      '<label>考试地点<select id="xh-browser-location"></select></label>',
      '<label>月份（可选）<input type="month" id="xh-browser-month" placeholder="2027-01"></label>',
      '<label>题组<select id="xh-browser-set"></select></label>',
      '<label>文件<select id="xh-browser-kind"></select></label>',
      '<div class="xh-actions"><button type="submit" class="button button-primary" id="xh-browser-submit">查看资料</button></div>',
      '<div id="xh-browser-result" class="xh-results" role="status" hidden></div></form>'
    ].join("");
    const get = id => dialog.querySelector("#xh-browser-" + id);
    const action = get("action"), kind = get("kind"), set = get("set"), result = get("result"), submit = get("submit");
    const user = owner();
    let current;
    for (const [key, label] of Object.entries(pages)) get("page").add(new Option(label, key));
    for (const place of places) get("location").add(new Option(place.label, place.id));
    get("location").value = window.CalendarStore?.getLocation?.() || "kr-seoul";
    for (const item of sets) set.add(new Option([item.id.toUpperCase(), item.topic, item.title].join(" · "), item.id));
    function update() {
      current?.abort();
      submit.disabled = false;
      result.replaceChildren();
      result.hidden = true;
      const mode = action.value;
      submit.textContent = { read: "查看资料", dates: "查询考期", resource: "核对文件" }[mode];
      const visible = { read: ["page"], dates: ["location", "month"], resource: ["set", "kind"] }[mode];
      for (const id of ["page", "location", "month", "set", "kind"]) {
        get(id).disabled = get(id).parentElement.hidden = !visible.includes(id);
      }
      const previous = kind.value;
      kind.replaceChildren();
      for (const [key, label] of Object.entries(kinds)) {
        if (fileFor(papers.get(set.value), key)) kind.add(new Option(label, key, false, key === previous));
      }
    }
    function content(text) {
      const node = document.createElement("p");
      node.textContent = text;
      result.append(node);
      return node;
    }
    function render(data, signal) {
      result.replaceChildren();
      for (const line of data.message.split("\n")) content(line);
      for (const item of data.links || []) {
        const link = document.createElement("a");
        link.href = item.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = item.title;
        content("").append(link);
      }
      if (!data.download) return;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button button-primary";
      button.id = "xh-browser-download";
      button.textContent = "确认下载" + kinds[data.download.kind];
      button.onclick = async () => {
        button.disabled = true;
        button.textContent = "正在下载…";
        const download = new AbortController();
        const abort = () => download.abort();
        signal.addEventListener("abort", abort, { once: true });
        const timer = setTimeout(abort, 45000);
        try {
          await downloadFile(data.download, download.signal);
          button.textContent = "已请求设备保存";
        } catch {
          if (!signal.aborted) {
            content("文件未能下载，请重试或点「打开官方文件」。");
            button.textContent = "重新下载";
            button.disabled = false;
          }
        } finally {
          clearTimeout(timer);
          signal.removeEventListener("abort", abort);
        }
      };
      result.append(button);
    }
    update();
    const form = dialog.querySelector("form");
    form.onchange = update;
    form.onsubmit = async event => {
      event.preventDefault();
      if (user !== owner() || submit.disabled) return;
      current?.abort();
      current = new AbortController();
      const { signal } = current;
      const mode = action.value;
      const month = get("month").value;
      const body = mode === "read" ? { action: mode, page: get("page").value } : mode === "dates"
        ? { action: mode, location: get("location").value, ...(month ? { month } : {}) }
        : { action: mode, setId: set.value, kind: kind.value };
      submit.disabled = true;
      result.hidden = false;
      result.textContent = "正在连接电脑上的浏览器…";
      try {
        const data = await query(body, signal);
        if (!signal.aborted && owner() === user) render(data, signal);
      } catch { if (!signal.aborted && user === owner()) result.textContent = offlineMessage; }
      finally { if (!signal.aborted) submit.disabled = false; }
    };
    const close = () => { current?.abort(); dialog.close(); };
    const guard = () => { if (owner() !== user) close(); };
    get("close").onclick = close;
    dialog.oncancel = close;
    dialog.onclose = () => {
      current?.abort();
      window.removeEventListener("hexin:auth-changed", guard);
      window.removeEventListener("storage", guard);
      dialog.remove();
    };
    window.addEventListener("hexin:auth-changed", guard);
    window.addEventListener("storage", guard);
    document.body.append(dialog);
    dialog.showModal();
  }

  window.XiaoHeBrowser = Object.freeze({ parse, request });
  if (typeof document !== "undefined") {
    for (const button of document.querySelectorAll("[data-ielts-browser]")) button.addEventListener("click", open);
  }
})();
