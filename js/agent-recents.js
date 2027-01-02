(function () {
  "use strict";

  const copy = {
    zh: {
      recent: "最近", fresh: "新对话", close: "收起最近对话", rename: "重命名", paused: "已暂停",
      today: "今天", yesterday: "昨天", week: "过去 7 天", month: "过去 30 天", older: "更早",
      empty: "还没有对话", hint: "向小何提问后，对话会出现在这里。",
      warning: "这次对话未能保存。刷新页面前，请复制需要的内容。"
    },
    en: {
      recent: "Recent", fresh: "New chat", close: "Close recent chats", rename: "Rename", paused: "Paused",
      today: "Today", yesterday: "Yesterday", week: "Previous 7 days", month: "Previous 30 days", older: "Earlier",
      empty: "No chats yet", hint: "Your chats will appear here after you ask Xiaohe a question.",
      warning: "This chat couldn't be saved. Copy anything you need before refreshing."
    },
    ko: {
      recent: "최근", fresh: "새 채팅", close: "최근 채팅 닫기", rename: "이름 변경", paused: "일시 정지",
      today: "오늘", yesterday: "어제", week: "지난 7일", month: "지난 30일", older: "이전",
      empty: "아직 채팅이 없어요", hint: "샤오허에게 질문하면 여기에 채팅이 표시돼요.",
      warning: "채팅을 저장하지 못했어요. 새로고침하기 전에 필요한 내용을 복사하세요."
    },
    ja: {
      recent: "最近", fresh: "新しいチャット", close: "最近のチャットを閉じる", rename: "名前を変更", paused: "一時停止中",
      today: "今日", yesterday: "昨日", week: "過去7日間", month: "過去30日間", older: "それ以前",
      empty: "まだチャットがありません", hint: "小何に質問すると、ここにチャットが表示されます。",
      warning: "チャットを保存できませんでした。再読み込みする前に必要な内容をコピーしてください。"
    }
  };
  const paths = {
    sidebar: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm4 0v16",
    compose: "M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M17.5 3.5a2.12 2.12 0 0 1 3 3l-9 9-4 1 1-4Z",
    pencil: "m15 5 4 4M4 20l4.6-1 11-11a2.83 2.83 0 0 0-4-4L4.7 15Z",
    check: "m5 12 4.5 4.5L19 7",
    close: "m6 6 12 12M18 6 6 18",
    chat: "M7 18H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-7l-5 3ZM8 9h8M8 13h5"
  };
  function node(tag, className, text) {
    const element = document.createElement(tag);
    element.className = className;
    if (text) element.textContent = text;
    return element;
  }
  function icon(name) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", paths[name]);
    svg.append(path);
    return svg;
  }
  function button(className, symbol, title, visible = false) {
    const element = node("button", className);
    element.type = "button";
    if (symbol) element.append(icon(symbol));
    if (visible) element.append(document.createTextNode(title));
    else if (title) element.setAttribute("aria-label", title);
    return element;
  }

  // Local calendar days also work across changes in daylight saving time.
  const day = date => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
  function group(date, today, format, labels) {
    if (!(date.getTime() > 0)) return labels.older;
    const age = today - day(date);
    if (age <= 0) return labels.today;
    if (age === 1) return labels.yesterday;
    if (age < 7) return labels.week;
    if (age < 30) return labels.month;
    return format.format(date);
  }

  function create({ locale, onSelect, onRename }) {
    const panel = document.getElementById("agent-panel");
    const header = panel?.querySelector(".agent-header");
    if (!header) return;
    const language = locale();
    const labels = copy[language] || copy.zh;
    const month = new Intl.DateTimeFormat(language, { year: "numeric", month: "long" });
    const bar = node("nav", "agent-recent-bar");
    bar.setAttribute("aria-label", labels.recent);
    const toggle = button("agent-recent-toggle", "sidebar", labels.recent, true);
    toggle.id = "agent-recent-toggle";
    toggle.setAttribute("aria-controls", "agent-recents");
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-haspopup", "dialog");
    const title = node("span", "agent-recent-title");
    title.dir = "auto";
    const fresh = button("agent-recent-new", "compose", labels.fresh, true);
    fresh.id = "agent-new-chat";
    bar.append(toggle, title, fresh);
    const warning = node("div", "agent-recent-warning");
    warning.setAttribute("role", "status");
    warning.hidden = true;
    header.after(bar, warning);

    const mask = node("div", "agent-recent-backdrop");
    mask.setAttribute("aria-hidden", "true");
    const drawer = node("aside", "agent-recents");
    drawer.id = "agent-recents";
    drawer.setAttribute("role", "dialog");
    drawer.setAttribute("aria-modal", "true");
    drawer.setAttribute("aria-label", labels.recent);
    mask.hidden = drawer.hidden = true;
    const top = node("div", "agent-recent-heading");
    const dismiss = button("agent-recent-close", "close", labels.close);
    top.append(node("strong", "", labels.recent), dismiss);
    const drawerNotice = warning.cloneNode();
    const list = node("div", "agent-recent-list");
    const empty = node("div", "agent-recent-empty");
    empty.append(icon("chat"), node("strong", "", labels.empty), node("span", "", labels.hint));
    drawer.append(top, drawerNotice, list, empty);
    panel.append(mask, drawer);

    const rows = new Map();
    let items = [], activeId = "", busy = false, selecting = false;
    let editing, pending, hideWarning, behind = [];
    const isOpen = () => !drawer.hidden;
    const blocked = () => busy || selecting;
    function warn() {
      clearTimeout(hideWarning);
      for (const notice of [warning, drawerNotice]) {
        notice.hidden = false;
        notice.textContent = labels.warning;
      }
      hideWarning = setTimeout(() => { warning.hidden = drawerNotice.hidden = true; }, 8000);
    }
    function cancelClick() {
      clearTimeout(pending?.timer);
      pending = null;
    }
    function controls() {
      fresh.disabled = blocked();
      if (blocked()) {
        cancelClick();
        editing?.finish(false);
      }
      for (const row of rows.values()) {
        row.open.disabled = blocked();
        row.rename.disabled = blocked();
      }
    }
    async function select(id) {
      cancelClick();
      if (blocked()) return;
      selecting = true;
      controls();
      try {
        if (await onSelect(id)) {
          close();
          const resume = document.getElementById("agent-task-resume");
          const target = resume?.getClientRects().length ? resume : document.getElementById("agent-input");
          target?.focus({ preventScroll: true });
        }
      } catch { warn(); }
      finally { selecting = false; controls(); }
    }
    function close() {
      cancelClick();
      if (!isOpen()) return;
      if (editing) editing.finish(false);
      drawer.hidden = mask.hidden = true;
      list.replaceChildren();
      rows.clear();
      for (const element of behind) element.inert = false;
      behind = [];
      toggle.setAttribute("aria-expanded", "false");
      if (!panel.hidden) toggle.focus({ preventScroll: true });
    }
    function show() {
      render();
      behind = [...panel.children].filter(child => child !== drawer && child !== mask && !child.inert);
      for (const element of behind) element.inert = true;
      drawer.hidden = mask.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
      dismiss.focus({ preventScroll: true });
    }
    function edit(row) {
      cancelClick();
      if (blocked() || editing?.row === row) return;
      if (editing) editing.finish(true);
      const input = node("input", "agent-recent-input");
      input.type = "text";
      input.value = row.item.title;
      input.maxLength = 80;
      input.dir = "auto";
      input.autocomplete = "off";
      input.setAttribute("aria-label", labels.rename);
      let composing = false;
      async function finish(save, focus = false) {
        if (editing?.input !== input) return;
        editing = null;
        const value = input.value.trim();
        row.open.hidden = row.rename.hidden = false;
        input.remove();
        if (focus) row.open.focus({ preventScroll: true });
        if (save && !blocked() && value && value !== row.item.title) {
          try { await onRename(row.item.id, value); }
          catch { warn(); }
        }
      }
      editing = { row, input, finish };
      input.addEventListener("compositionstart", () => { composing = true; });
      input.addEventListener("compositionend", () => { composing = false; });
      input.addEventListener("keydown", event => {
        if (event.key !== "Escape" && event.key !== "Enter") return;
        event.stopPropagation();
        if (composing || event.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        finish(event.key === "Enter", true);
      });
      input.addEventListener("blur", () => finish(true));
      row.open.hidden = row.rename.hidden = true;
      row.element.append(input);
      input.focus();
      input.select();
    }
    function makeRow(item) {
      const element = node("div", "agent-recent-item");
      element.dataset.id = item.id;
      const open = button("agent-recent-open");
      const text = node("span", "agent-recent-name");
      text.dir = "auto";
      const paused = node("span", "agent-recent-paused");
      open.append(text, paused, icon("check"));
      const rename = button("agent-recent-rename", "pencil", labels.rename);
      element.append(open, rename);
      const row = { element, open, rename, text, paused, item };
      rename.addEventListener("click", () => edit(row));
      open.addEventListener("keydown", event => {
        if (event.key === "F2") { event.preventDefault(); edit(row); }
      });
      open.addEventListener("click", event => {
        // Give pointer users time to double-click. Enter and Space open immediately.
        if (!event.detail) return select(item.id);
        if (event.detail > 1 || pending?.id === item.id) return edit(row);
        cancelClick();
        pending = { id: item.id, timer: setTimeout(() => select(item.id), 300) };
      });
      open.addEventListener("dblclick", event => { event.preventDefault(); edit(row); });
      return row;
    }
    function render() {
      empty.hidden = Boolean(items.length);
      list.hidden = !items.length;
      const today = day(new Date());
      const keep = new Set(items.map(item => item.id));
      if (editing && !keep.has(editing.row.item.id)) editing.finish(false);
      if (pending && !keep.has(pending.id)) cancelClick();
      for (const [id, row] of rows) {
        if (!keep.has(id)) { row.element.remove(); rows.delete(id); }
      }
      // Reuse mounted rows to preserve keyboard focus, scroll and in-progress edits.
      let lastGroup, index = 0;
      for (const item of items) {
        const section = group(new Date(item.updatedAt), today, month, labels);
        if (section !== lastGroup) {
          let heading = list.children[index];
          if (heading?.tagName !== "H3") {
            heading = node("h3", "agent-recent-date");
            list.insertBefore(heading, list.children[index] || null);
          }
          heading.textContent = lastGroup = section;
          index++;
        }
        const row = rows.get(item.id) || makeRow(item);
        rows.set(item.id, row);
        row.item = item;
        const active = item.id === activeId;
        row.element.classList.toggle("is-active", active);
        row.open.setAttribute("aria-current", String(active));
        row.open.title = row.text.textContent = item.title;
        row.rename.title = labels.rename;
        row.rename.setAttribute("aria-label", labels.rename + " " + item.title);
        row.paused.hidden = !item.paused;
        row.paused.textContent = item.paused ? labels.paused : "";
        if (list.children[index] !== row.element) list.insertBefore(row.element, list.children[index] || null);
        index++;
      }
      while (list.children.length > index) list.lastElementChild.remove();
      controls();
    }
    function update(state) {
      items = state.items || [];
      activeId = state.activeId || "";
      busy = Boolean(state.busy);
      const current = items.find(item => item.id === activeId);
      title.textContent = title.title = current?.title || "";
      if (isOpen()) render();
      else fresh.disabled = blocked();
    }

    fresh.addEventListener("click", () => select(""));
    toggle.addEventListener("click", () => isOpen() ? close() : show());
    mask.addEventListener("click", close);
    dismiss.addEventListener("click", close);
    // The parent panel closes on pointerdown, before the browser sends blur.
    document.addEventListener("pointerdown", event => {
      if (editing && !panel.contains(event.target)) editing.input.blur();
    });
    drawer.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        event.stopPropagation();
        event.preventDefault();
        close();
      } else if (event.key === "Tab") {
        const choices = [...drawer.querySelectorAll("button:not(:disabled):not([hidden]), input")];
        if (event.shiftKey && event.target === choices[0]) {
          event.preventDefault();
          choices.at(-1).focus();
        } else if (!event.shiftKey && event.target === choices.at(-1)) {
          event.preventDefault();
          choices[0].focus();
        }
      }
    });
    return { update, close, isOpen, warn };
  }

  window.XiaoHeRecents = Object.freeze({ create });
})();
