(function () {
  "use strict";

  // The native select remains the source of option groups, labels and values.
  // Its platform popup closes on the first tap and cannot host a text input.
  function init({ select, custom, loadVoices, t }) {
    const root = document.getElementById("voice-picker");
    const trigger = document.getElementById("voice-picker-trigger");
    const current = document.getElementById("voice-current-name");
    const list = document.getElementById("voice-picker-list");
    const tapDelay = 360;
    let pending, hold, editor, openedAt, search = "", typedAt = 0;

    const rows = () => Array.from(list.querySelectorAll('[role="option"]:not([aria-disabled="true"])'));
    const chosen = () => list.querySelector('[aria-selected="true"]');
    const editable = id => custom?.list().find(voice => voice.id === id && !voice.reference.preset);

    function position() {
      if (list.hidden) return;
      const box = root.getBoundingClientRect();
      const viewport = window.visualViewport;
      const top = viewport?.offsetTop || 0;
      const bottom = top + (viewport?.height || window.innerHeight);
      const above = box.top - top - 12;
      const below = bottom - box.bottom - 12;
      const up = below < 235 && above > below;
      list.classList.toggle("opens-above", up);
      list.style.maxHeight = Math.max(108, Math.min(465, up ? above : below)) + "px";
    }

    function clearPending() {
      clearTimeout(pending?.timer);
      pending = undefined;
    }

    function close(restoreFocus = false) {
      clearPending();
      clearTimeout(hold);
      list.hidden = true;
      list.replaceChildren();
      search = "";
      openedAt = undefined;
      trigger.setAttribute("aria-expanded", "false");
      if (restoreFocus) trigger.focus({ preventScroll: true });
    }

    function choose(id, focus = true) {
      close(focus);
      select.value = id;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }

    function makeRow(option) {
      const row = document.createElement("div");
      row.setAttribute("role", "option");
      row.tabIndex = -1;
      row.dataset.voiceId = option.value;
      row.setAttribute("aria-selected", String(option.selected));
      row.textContent = option.textContent;
      if (option.disabled) row.setAttribute("aria-disabled", "true");
      if (editable(option.value)) row.setAttribute("aria-keyshortcuts", "F2");
      return row;
    }

    function draw() {
      const scroll = list.scrollTop;
      const focused = list.contains(document.activeElement) && document.activeElement.dataset.voiceId;
      const fragment = document.createDocumentFragment();
      for (const group of select.children) {
        if (group.tagName === "OPTION") {
          fragment.append(makeRow(group));
          continue;
        }
        const section = document.createElement("div");
        section.setAttribute("role", "group");
        section.setAttribute("aria-label", group.label);
        const heading = document.createElement("div");
        heading.className = "voice-picker-heading";
        heading.textContent = group.label;
        if (editable(group.firstElementChild?.value)) {
          const hint = document.createElement("span");
          hint.textContent = t("speech.renameHint");
          heading.append(hint);
        }
        section.append(heading, ...Array.from(group.children, makeRow));
        fragment.append(section);
      }
      list.replaceChildren(fragment);
      list.scrollTop = scroll;
      if (focused) rows().find(row => row.dataset.voiceId === focused)?.focus({ preventScroll: true });
    }

    function sync() {
      current.textContent = select.selectedOptions[0]?.textContent || "";
      trigger.disabled = select.disabled;
      // Device voice discovery can complete while the user is typing.
      if (editor && !editable(editor.id)) editor.cancel();
      if (!list.hidden && !editor) draw();
    }

    function open(keyboard = false) {
      loadVoices();
      draw();
      list.hidden = false;
      trigger.setAttribute("aria-expanded", "true");
      position();
      const row = chosen() || rows()[0];
      list.scrollTop = 0;
      if (row && row.offsetTop + row.offsetHeight > list.clientHeight) {
        list.scrollTop = row.offsetTop - list.clientHeight / 2;
      }
      if (keyboard) row?.focus({ preventScroll: true });
      openedAt = performance.now();
    }

    function edit(target) {
      const id = target === trigger ? select.value : target.dataset.voiceId;
      const voice = editable(id);
      if (!voice || editor) return;
      clearPending();
      clearTimeout(hold);
      if (target === trigger) close();
      const wrapper = document.createElement("div");
      wrapper.className = "voice-inline-editor";
      const field = document.createElement("input");
      field.id = "voice-inline-name";
      field.type = "text";
      field.value = voice.name;
      field.maxLength = 60;
      field.autocomplete = "off";
      field.enterKeyHint = "done";
      field.setAttribute("aria-label", t("speech.voiceName"));
      const message = document.createElement("small");
      message.setAttribute("role", "alert");
      wrapper.append(field, message);
      target.hidden = true;
      target.after(wrapper);

      function finish(restoreFocus) {
        editor = undefined;
        wrapper.remove();
        target.hidden = false;
        sync();
        if (restoreFocus) {
          const row = rows().find(item => item.dataset.voiceId === id);
          (list.hidden ? trigger : row)?.focus({ preventScroll: true });
        }
      }
      const session = { id, cancel: () => finish(false) };
      editor = session;
      async function save(restoreFocus) {
        if (editor !== session || field.readOnly) return;
        field.readOnly = true;
        const error = await custom.rename(id, field.value);
        if (editor !== session) return;
        if (!error) {
          if (session.closeOnSave) close();
          return finish(restoreFocus && !session.closeOnSave);
        }
        session.closeOnSave = false;
        field.readOnly = false;
        message.textContent = t(error);
        field.setAttribute("aria-invalid", "true");
        field.focus();
        field.select();
      }
      field.addEventListener("keydown", event => {
        event.stopPropagation();
        if (event.isComposing || event.keyCode === 229 || field.readOnly) return;
        if (event.key === "Enter" || event.key === "Escape") {
          event.preventDefault();
          if (event.key === "Escape") finish(true);
          else save(true);
        }
      });
      field.addEventListener("blur", () => save(false));
      field.addEventListener("input", () => {
        message.textContent = "";
        field.removeAttribute("aria-invalid");
      });
      field.focus();
      field.select();
    }

    function targetOf(event) {
      return event.target.closest('#voice-picker-trigger, [role="option"]:not([aria-disabled="true"])');
    }

    root.addEventListener("click", event => {
      const target = targetOf(event);
      if (!target || editor) return;
      if (target === trigger) {
        if (list.hidden) open(event.detail === 0);
        else if (editable(select.value) && (event.detail === 2 || performance.now() - openedAt < tapDelay)) edit(trigger);
        else close();
        return;
      }
      const id = target.dataset.voiceId;
      if (!editable(id) || event.detail === 0) return choose(id);
      if (pending?.id === id) return edit(target);
      clearPending();
      // Wait for the second tap only on rows that can be renamed.
      pending = { id, timer: setTimeout(() => choose(id), tapDelay) };
    });
    root.addEventListener("pointerdown", event => {
      const target = targetOf(event);
      if (!target || editor || event.pointerType === "mouse") return;
      clearTimeout(hold);
      hold = setTimeout(() => edit(target), 540);
    });
    for (const type of ["pointercancel", "pointerup", "pointerleave"]) {
      root.addEventListener(type, () => clearTimeout(hold));
    }
    root.addEventListener("contextmenu", event => {
      const target = targetOf(event);
      if (target && editable(target === trigger ? select.value : target.dataset.voiceId)) event.preventDefault();
    });
    root.addEventListener("keydown", event => {
      const target = targetOf(event);
      if (!target || editor) return;
      const key = event.key;
      if (key === "Escape") close(true);
      else if (key === "F2") edit(target);
      else if (key === "Enter" || key === " ") {
        if (target !== trigger) choose(target.dataset.voiceId);
        else if (list.hidden) open(true);
        else close(true);
      } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) {
        if (list.hidden) open(true);
        else {
          const items = rows();
          const index = items.indexOf(target === trigger ? chosen() : target);
          const next = key === "Home" ? 0 : key === "End" ? items.length - 1 : index + (key === "ArrowDown" ? 1 : -1);
          items[Math.max(0, Math.min(items.length - 1, next))]?.focus();
        }
      } else if (key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
        if (list.hidden) open();
        const now = performance.now();
        search = (now - typedAt < 750 ? search : "") + key.toLowerCase();
        typedAt = now;
        rows().find(row => row.textContent.toLowerCase().startsWith(search))?.focus();
      } else return;
      event.preventDefault();
    });
    document.addEventListener("pointerdown", event => {
      if (root.contains(event.target) || list.hidden) return;
      if (editor) {
        editor.closeOnSave = true;
        return;
      }
      if (pending) choose(pending.id, false);
      else close();
    });
    root.addEventListener("focusout", event => {
      if (!editor && !pending && event.relatedTarget && !root.contains(event.relatedTarget)) close();
    });
    window.addEventListener("resize", position);
    window.visualViewport?.addEventListener("resize", position);
    select.hidden = true;
    trigger.hidden = false;
    document.getElementById("voice-label").htmlFor = trigger.id;
    return { sync };
  }

  window.VoicePicker = { init };
})();
