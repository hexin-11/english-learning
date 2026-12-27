(function () {
  "use strict";

  const cdn = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/";
  const translations = {
    zh: ["试卷", "上一页", "下一页", "转到第几页", "缩小", "适合宽度", "放大", "正在载入试卷…", "暂时无法预览试卷。", "在新窗口打开原题", "提交后可查看这一页。", "题目", "相关原文"],
    en: ["Paper", "Previous page", "Next page", "Go to page", "Zoom out", "Fit width", "Zoom in", "Loading paper…", "Preview unavailable.", "Open original in a new tab", "Submit to see this page.", "Question", "Related passage"],
    ja: ["試験問題", "前のページ", "次のページ", "ページに移動", "縮小", "幅に合わせる", "拡大", "読み込み中…", "プレビューできません。", "新しいタブで開く", "提出後に表示できます。", "問題", "関連する原文"],
    ko: ["시험지", "이전 페이지", "다음 페이지", "페이지 이동", "축소", "폭 맞춤", "확대", "불러오는 중…", "미리보기를 사용할 수 없어요.", "새 탭에서 원본 열기", "제출 후에 볼 수 있어요.", "문제", "관련 지문"]
  };
  const positive = (value, fallback) => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : fallback;
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const clean = (text) => text.replace(/\s+/g, " ").trim();

  function bounds(paper, pages, reviewing) {
    const start = positive(paper.page, 1);
    // An answer key may be a separate PDF whose page 1 is unrelated to
    // this PDF. endPage is the last question, before any tapescript.
    const same = !paper.answerUrl || paper.answerUrl === paper.pdf;
    const key = same ? positive(paper.answerPage, pages + 1) : pages + 1;
    const questionEnd = Math.min(pages, positive(paper.endPage, pages), key - 1);
    const end = paper.skill === "listening" && key <= pages ? key - 1 : questionEnd;
    return { first: reviewing ? 1 : start, last: reviewing ? pages : questionEnd,
      start, questionEnd, key, end };
  }

  // PDF text often consists of separate objects for each part of a form.
  // Restore each line by position, retaining the original words and blanks.
  function lines(items) {
    const rows = [];
    const byPosition = items.filter((v) => v.str?.trim() && v.transform);
    // Keep the stream's column order when a passage continues at the
    // top of a right-hand column. Otherwise reconstruct form/table rows.
    const columns = byPosition.some(({ transform: p }, i) => i &&
      p[5] > byPosition[i - 1].transform[5] + 120 && p[4] > byPosition[i - 1].transform[4] + 100);
    if (!columns) byPosition.sort((a, b) => b.transform[5] - a.transform[5]);
    for (const item of byPosition) {
      const y = item.transform[5];
      if (!rows.length || Math.abs(rows.at(-1).y - y) > 2.5) rows.push({ y, items: [] });
      rows.at(-1).items.push(item);
    }
    return rows.map((row) => {
      let text = "";
      let edge = 0;
      for (const item of row.items.sort((a, b) => a.transform[4] - b.transform[4])) {
        const x = item.transform[4];
        text += (text && x > edge + 1 ? " " : "") + item.str;
        edge = x + item.width;
      }
      return clean(text.replace(/\bPage \d+ of \d+\b|\bIELTS\.org\b/gi, ""));
    }).filter(Boolean);
  }

  function questionAt(rows, number, keys) {
    const start = new RegExp("^\\(?" + number + "(?:[.)：:]|\\s|$)(?!\\d)");
    const gap = new RegExp("(?:^|\\D)" + number + "\\s*[£$€‘’“”'\"]?\\s*(?:_{2,}|\\.{2,}|…)");
    const marker = /(?:^|\D)\d{1,3}\s*[£$€‘’“”'"]?\s*(?:_{2,}|\.{2,}|…)/;
    let best;
    for (let i = 0; i < rows.length; i++) {
      const line = rows[i];
      const group = line.match(/^Questions? (\d+) and (\d+)\b/i);
      if (!best && group?.slice(1).includes(number)) {
        const next = rows.findIndex((row, j) => j > i && /^Questions? \d+/i.test(row));
        const block = rows.slice(i, next < 0 ? rows.length : next);
        const intro = block.filter((row) => !/^[A-Z]\s|^Write /i.test(row)).join(" ");
        const option = block.find((row) => /^[A-Z]\s/.test(row) && keys.includes(row[0].toLowerCase()));
        best = { text: [intro, option].filter(Boolean).join(" ").slice(0, 350), score: 1, index: i };
      }
      if (/^(?:page|questions?|part|write|in boxes)\b/i.test(line)) continue;
      const score = gap.test(line) ? 4 : start.test(line) ? 3 : 0;
      if (!score || best?.score >= score) continue;
      const before = score === 4 && /^[a-z]/.test(line) && i > 0 && !marker.test(rows[i - 1]) ? 1 : 0;
      let end = i + 1;
      while (end < i + 8 && end < rows.length && !marker.test(rows[end])
        && !/^\(?\d{1,3}(?:[.)：:]|\s|$)|^Questions? \d+/i.test(rows[end])) end++;
      const block = rows.slice(Math.max(0, i - before), end);
      if (!block.some((row) => /^[A-Z]\s/.test(row))) {
        const option = rows.find((row) => /^[A-Z]\s/.test(row) && keys.includes(row[0].toLowerCase()));
        if (option) block.push(option);
      }
      const text = block.join(" ").slice(0, 350);
      if (/[a-z]{2}/i.test(text) || score === 4) best = { text, score, index: i };
    }
    return best;
  }

  // Search only this exercise, never answer keys belonging to another paper.
  // Do not infer a missing passage from a number or a bare A/B/C answer.
  function extract(pages, range, number, answer, words = translations.zh) {
    const tasks = pages.filter((page) => page.no <= range.questionEnd);
    const values = (Array.isArray(answer) ? answer : [answer]).map((value) => clean(String(value || "")).toLowerCase());
    if (!number) {
      const text = tasks[0]?.rows.join(" ") || "";
      return /[a-z]{3,}/i.test(text) ? (words[11] + "\n" + text).slice(0, 760) : "";
    }
    const question = tasks.map((page) => ({ ...questionAt(page.rows, number, values), no: page.no }))
      .filter((match) => match.text).sort((a, b) => b.score - a.score || b.no - a.no)[0];
    const keys = values.filter((key) => key.length > 2 && !/^(?:true|false|yes|not given|[ivx]+)$/.test(key));
    const terms = new Set((question?.text.toLowerCase().match(/[a-z]{5,}/g) || [])
      .filter((term) => !/^(?:question|which|where|according|answer|about|would|these|there|their|could|below|words|other)$/.test(term)));
    let best = null;
    for (const page of pages) {
      if (page.rows.slice(0, 4).some((line) => /\(answers?\)|^answer(?:s| key)\b/i.test(line))) continue;
      const heading = page.rows.findIndex((row) => /^Questions? \d+/i.test(row));
      const rows = page.no === question?.no ? page.rows.slice(0, heading < 0 ? 0 : heading) : page.rows;
      const passage = rows.join(" ");
      const units = passage.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [];
      for (const [i, sentence] of units.entries()) {
        const lower = sentence.toLowerCase();
        if (sentence.length < 12 || /questions? \d+|on your answer sheet/i.test(sentence)) continue;
        const tokens = new Set(lower.match(/[a-z0-9]+/g));
        const key = keys.find((k) => k.includes(" ") ? lower.includes(k) : tokens.has(k));
        const overlap = [...terms].filter((term) => tokens.has(term)).length;
        if (!key && overlap < 2) continue;
        const score = (key ? 6 : 0) + overlap;
        if (best && score <= best.score) continue;
        const offset = key ? Math.max(0, lower.indexOf(key) - 140) : 0;
        best = { score, text: clean(sentence.slice(offset) + (units[i + 1] || "")).slice(0, 385) };
      }
    }
    return [question && words[11] + "\n" + question.text, best && words[12] + "\n" + best.text]
      .filter(Boolean).join("\n\n").slice(0, 760);
  }

  // Read the body under the same timeout so a dropped 200 is retried too.
  async function sampleFile(url, signal) {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal.aborted) throw new Error("VIEWER_CLOSED");
      const request = new AbortController();
      const stop = () => request.abort();
      signal.addEventListener("abort", stop, { once: true });
      const timeout = setTimeout(stop, 12000);
      let retry = true;
      try {
        const response = await fetch(url, { signal: request.signal, credentials: "omit",
          cache: attempt ? "reload" : "default", referrerPolicy: "no-referrer" });
        if (!response.ok) {
          retry = response.status === 408 || response.status >= 500;
          throw new Error("PDF_UNAVAILABLE");
        }
        const data = new Uint8Array(await response.arrayBuffer());
        if (!new TextDecoder().decode(data.subarray(0, 1024)).includes("%PDF-")) throw new Error("INVALID_SAMPLE");
        return { data };
      } catch (error) {
        if (!retry || signal.aborted || attempt === 2) throw error;
      } finally {
        clearTimeout(timeout);
        signal.removeEventListener("abort", stop);
      }
      await new Promise(resolve => setTimeout(resolve, 350 * (attempt + 1)));
    }
  }

  function open(container, paper, options = {}) {
    const loading = new AbortController();
    const t = translations[window.SiteI18n?.current?.()] || translations.zh;
    const element = (tag, name, text) => {
      const node = document.createElement(tag);
      if (name) node.className = "iv-" + name;
      if (text) node.textContent = text;
      return node;
    };
    const wrap = element("section", "wrap");
    wrap.setAttribute("aria-label", t[0]);
    const toolbar = element("div", "toolbar");
    const pager = element("div", "group");
    const zoomer = element("div", "group");
    const status = element("div", "status", t[7]);
    status.setAttribute("role", "status");
    const viewport = element("div", "viewport");
    viewport.tabIndex = 0;
    const original = element("a", "original", t[9]);
    original.rel = "noopener noreferrer";
    original.target = "_blank";
    original.hidden = toolbar.hidden = viewport.hidden = true;
    let reviewing = !!options.review;
    let current = positive(paper.page, 1);
    let zoom = 100;
    let sequence = 0;
    let closed = false;
    let task, doc, render, observer, resizeTimer, slowTimer;
    const textCache = new Map();
    const limits = () => bounds(paper, doc.numPages, reviewing);
    const button = (icon, title, click) => {
      const b = element("button", "", icon);
      b.type = "button";
      b.title = title;
      b.setAttribute("aria-label", title);
      b.addEventListener("click", click);
      return b;
    };
    const prev = button("‹", t[1], () => jump(current - 1));
    const next = button("›", t[2], () => jump(current + 1));
    const field = element("input", "field");
    field.type = "text";
    field.inputMode = "numeric";
    field.setAttribute("aria-label", t[3]);
    field.addEventListener("focus", () => field.select());
    field.addEventListener("change", () => jump(positive(field.value, 1) + limits().first - 1));
    field.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); field.blur(); }
    });
    const count = element("span", "count");
    const minus = button("−", t[4], () => scale(zoom - 25));
    const fit = button("100%", t[5], () => scale(100));
    const plus = button("+", t[6], () => scale(zoom + 25));
    pager.append(prev, field, count, next);
    zoomer.append(minus, fit, plus);
    toolbar.append(pager, zoomer);
    wrap.append(toolbar, viewport, status, original);
    container.replaceChildren(wrap);

    function unavailable() {
      if (closed) return;
      status.hidden = false;
      status.textContent = t[8];
      viewport.hidden = true;
      original.hidden = !original.href;
    }

    function jump(page) {
      const { first, last } = limits();
      current = clamp(page, first, last);
      draw(true);
    }

    function scale(percent) {
      zoom = clamp(percent, 75, 300);
      draw(false);
    }

    async function draw(reset) {
      if (closed || !doc) return;
      const ticket = ++sequence;
      render?.cancel();
      const { first, last } = limits();
      if (first > last) {
        status.textContent = t[10];
        status.hidden = false;
        toolbar.hidden = viewport.hidden = true;
        return;
      }
      toolbar.hidden = viewport.hidden = false;
      prev.disabled = current <= first;
      next.disabled = current >= last;
      minus.disabled = zoom <= 75;
      plus.disabled = zoom >= 300;
      fit.textContent = zoom + "%";
      field.value = String(current - first + 1);
      field.disabled = first === last;
      count.textContent = "/ " + (last - first + 1);
      if (reset) {
        viewport.replaceChildren();
        viewport.scrollTop = viewport.scrollLeft = 0;
        status.textContent = t[7];
        status.hidden = false;
      }
      try {
        const page = await doc.getPage(current);
        if (closed || ticket !== sequence) return;
        const base = page.getViewport({ scale: 1 });
        const width = Math.max(1, viewport.clientWidth) * zoom / 100;
        const screen = page.getViewport({ scale: width / base.width });
        // Keep the raster small enough for mobile Safari at high zoom.
        const ratio = Math.min(2,
          Math.sqrt(7500000 / (screen.width * screen.height)), 4096 / Math.max(screen.width, screen.height));
        const canvas = element("canvas");
        canvas.width = Math.ceil(screen.width * ratio);
        canvas.height = Math.ceil(screen.height * ratio);
        canvas.style.width = width + "px";
        canvas.setAttribute("aria-label", t[0] + " " + current);
        render = page.render({ canvasContext: canvas.getContext("2d"), viewport: screen,
          transform: [ratio, 0, 0, ratio, 0, 0] });
        await render.promise;
        if (closed || ticket !== sequence) return;
        viewport.replaceChildren(canvas);
        clearTimeout(slowTimer);
        status.hidden = true;
        original.hidden = true;
      } catch (error) {
        if (ticket === sequence && error.name !== "RenderingCancelledException") unavailable();
      }
    }

    async function load() {
      try {
        const url = new URL(paper.pdf);
        if (!["https:", "blob:"].includes(url.protocol)) throw new Error("Invalid PDF URL");
        url.hash = "page=" + current;
        original.href = url.href;
        url.hash = "";
        slowTimer = setTimeout(() => { if (!closed && !doc) original.hidden = false; }, 12000);
        const build = cdn + (Promise.withResolvers ? "build/" : "legacy/build/");
        const [pdf, source] = await Promise.all([import(build + "pdf.min.mjs"),
          url.protocol === "blob:" ? { url: url.href } : sampleFile(url.href, loading.signal)]);
        if (closed) return;
        pdf.GlobalWorkerOptions.workerSrc = build + "pdf.worker.min.mjs";
        task = pdf.getDocument({ ...source, isEvalSupported: false, useSystemFonts: true,
          cMapUrl: cdn + "cmaps/", cMapPacked: true, standardFontDataUrl: cdn + "standard_fonts/" });
        task.onPassword = () => { unavailable(); task.destroy().catch(() => {}); };
        doc = await task.promise;
        if (closed) return;
        if (limits().start > doc.numPages) throw new Error("Missing page");
        if (window.ResizeObserver) {
          let width = wrap.clientWidth;
          observer = new ResizeObserver(() => {
            if (width === wrap.clientWidth || !wrap.clientWidth) return;
            width = wrap.clientWidth;
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => draw(false), 100);
          });
          observer.observe(wrap);
        }
        jump(current);
      } catch { loading.abort(); unavailable(); }
    }
    const ready = load();

    async function excerpt(number, answer) {
      const id = String(number ?? "").trim();
      const openEnded = !id && ["writing", "speaking"].includes(paper.skill) && !paper.questions?.length;
      if (closed || !reviewing || (!openEnded && !/^[1-9]\d{0,3}$/.test(id))
        || (paper.questions?.length && !paper.questions.some((q) => String(q.number) === id))) return "";
      try {
        await ready;
        if (closed || !doc) return "";
        const range = limits();
        const pages = [];
        // Standard exercises span a handful of pages. For long personal
        // documents keep work local and close to the page being viewed.
        const first = clamp(current - 12, range.start, Math.max(range.start, range.end - 23));
        for (let no = first; no <= Math.min(range.end, first + 23); no++) {
          if (closed) return "";
          if (!textCache.has(no)) {
            textCache.set(no, doc.getPage(no).then((page) => page.getTextContent()).then(({ items }) => lines(items)));
          }
          pages.push({ no, rows: await textCache.get(no) });
        }
        const alternatives = paper.questions?.find((q) => String(q.number) === id)?.answers;
        return closed ? "" : extract(pages, range, id,
          alternatives?.includes(answer) ? alternatives : answer, t);
      } catch { return ""; }
    }

    function review() {
      if (closed || reviewing) return;
      reviewing = true;
      if (!paper.answerUrl || paper.answerUrl === paper.pdf) current = positive(paper.answerPage, current);
      if (doc) jump(current);
    }

    function destroy() {
      if (closed) return;
      closed = true;
      loading.abort();
      sequence++;
      clearTimeout(resizeTimer);
      clearTimeout(slowTimer);
      observer?.disconnect();
      render?.cancel();
      task?.destroy().catch(() => {});
      textCache.clear();
      wrap.remove();
    }
    return { destroy, excerpt, review };
  }

  if (typeof window !== "undefined") window.IELTSViewer = Object.freeze({ open });
  if (typeof module !== "undefined") module.exports = { bounds, lines, extract };
})();
