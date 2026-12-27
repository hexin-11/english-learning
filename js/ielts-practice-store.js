(function () {
  "use strict";

  function parseAnswers(input) {
    const questions = new Map();
    const lines = input.normalize("NFKC").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const hint = "第 " + (i + 1) + " 行";
      const match = /^(\d{1,3})(?:\s*[-–—~至]\s*(\d{1,3}))?(?:\s*[.、:)]\s*|\s+)(.+)$/.exec(line);
      if (!match) throw new Error(hint + "需要题号和答案，例如 1 B。");
      const first = Number(match[1]);
      const last = Number(match[2] || match[1]);
      if (first < 1 || last < first) throw new Error(hint + "的题号范围有误。");
      const group = first < last ? first + "-" + last : "";
      const pairs = group ? match[3].split(/[,、]/) : [match[3]];
      if (pairs.length !== last - first + 1) throw new Error(hint + "的题号数量和答案数量不一致。");
      pairs.forEach((item, index) => {
        const n = first + index;
        if (questions.has(n)) throw new Error("第 " + n + " 题重复了，请检查题号。");
        // Preserve numeric dates such as 25/12. A spaced slash or a pipe separates alternatives.
        const answers = item.split(/\s+\/\s+|\|/).map((value) => value.trim());
        if (answers.some((value) => !value)) throw new Error(hint + "有空白答案。");
        questions.set(n, { number: String(n), answers, ...(group && { group }) });
      });
    }
    if (!questions.size) throw new Error("请填写标准答案。");
    return [...questions.values()].sort((a, b) => Number(a.number) - Number(b.number));
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { parseAnswers };
    return;
  }

  const accountChanged = "账号已切换，请重新打开导入窗口。";
  function owner() {
    const id = window.AccountWorkspace?.currentOwner?.() || "guest";
    const auth = window.CloudAuth?.getState?.();
    return auth && (auth.signedIn ? auth.userId !== id : id !== "guest") ? "" : id;
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = window.indexedDB.open("hexin-ielts-practice", 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore("papers", { keyPath: ["owner", "id"] }).createIndex("owner", "owner");
        db.createObjectStore("files");
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
  }

  // Metadata and blobs share one transaction, but listing papers never loads media.
  async function access(user, stores, mode, operation) {
    if (!user || owner() !== user) throw new Error(accountChanged);
    const db = await openDatabase();
    try {
      if (owner() !== user) throw new Error(accountChanged);
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(stores, mode);
        tx.onabort = () => reject(tx.error || new Error("导入已取消。"));
        try {
          const request = operation(tx);
          tx.oncomplete = () => owner() === user ? resolve(request?.result) : reject(new Error(accountChanged));
        } catch (error) {
          tx.abort();
          reject(error);
        }
      });
    } finally {
      db.close();
    }
  }

  async function list() {
    const user = owner();
    if (!user || !window.indexedDB) return [];
    const rows = await access(user, "papers", "readonly", tx => tx.objectStore("papers").index("owner").getAll(user));
    return rows.sort((a, b) => b.created - a.created).map(({ owner, created, ...paper }) => paper);
  }

  async function files(id) {
    const user = owner();
    const result = await access(user, "files", "readonly", tx => tx.objectStore("files").get([user, id]));
    if (!result) throw new Error("当前账号在此浏览器中找不到这份试卷。");
    return result;
  }

  async function remove(id) {
    const user = owner();
    await access(user, ["papers", "files"], "readwrite", tx => {
      tx.objectStore("papers").delete([user, id]);
      tx.objectStore("files").delete([user, id]);
    });
  }

  async function save(user, paper, pdf, audio) {
    const media = { pdf: pdf.slice(0, pdf.size, "application/pdf") };
    if (audio) media.audio = audio.slice(0, audio.size, "audio/mpeg");
    await access(user, ["papers", "files"], "readwrite", tx => {
      tx.objectStore("papers").add({ ...paper, owner: user, created: Date.now() });
      tx.objectStore("files").add(media, [user, paper.id]);
    });
  }

  async function verifyFiles(pdf, audio) {
    if (!pdf || !(await pdf.slice(0, 1024).text()).includes("%PDF-")) throw new Error("请选择有效的 PDF 试卷。");
    if (audio) {
      const [a, b, c] = new Uint8Array(await audio.slice(0, 3).arrayBuffer());
      const id3 = a === 73 && b === 68 && c === 51;
      const frame = a === 255 && (b & 0xe6) === 0xe2;
      if (!id3 && !frame) throw new Error("请选择有效的 MP3 听力音频。");
    }
  }

  let opened;
  async function openImport() {
    if (opened) return opened;
    const user = owner();
    if (!user) throw new Error(accountChanged);
    const dialog = document.createElement("dialog");
    dialog.className = "lesson-editor-dialog ielts-import";
    dialog.setAttribute("aria-labelledby", "ielts-import-heading");
    dialog.innerHTML = `
      <form>
        <header>
          <h2 id="ielts-import-heading">导入试卷</h2>
          <p>试卷和音频仅保存在当前浏览器。请保留原文件，清除网站数据后需要重新导入。</p>
        </header>
        <div class="ielts-import-row">
          <label>科目<select name="skill"><option value="listening">听力</option><option value="reading">阅读</option></select></label>
          <label>年份<input name="year" type="text" inputmode="numeric" pattern="[1-9][0-9]{3}" maxlength="4" required></label>
        </div>
        <label>试卷文件<input name="pdf" type="file" accept=".pdf,application/pdf" required></label>
        <label>试卷名称<input name="title" type="text" required maxlength="120" placeholder="例如 剑桥雅思 19 Test 1"></label>
        <label>听力音频（选填）<input name="audio" type="file" accept=".mp3,audio/mpeg"></label>
        <label>标准答案
          <small>每行一题。多个可接受答案用 | 分隔。顺序不限的多选题用连续题号，答案用逗号分隔。</small>
          <textarea name="answers" rows="4" required spellcheck="false" placeholder="1 B&#10;2 harbour | harbor&#10;3-4 A, C"></textarea>
        </label>
        <p role="alert" hidden></p>
        <footer class="dialog-actions">
          <button type="button" class="button button-secondary">取消</button>
          <button type="submit" class="button button-primary">导入试卷</button>
        </footer>
      </form>`;
    const form = dialog.querySelector("form");
    const fields = form.elements;
    const cancel = form.querySelector('[type="button"]');
    const submit = form.querySelector('[type="submit"]');
    const error = form.querySelector('[role="alert"]');
    fields.year.value = String(new Date().getFullYear());
    let userSetYear = false;
    let suggestedTitle = "";
    fields.year.oninput = () => { userSetYear = true; };
    fields.skill.onchange = () => {
      fields.audio.closest("label").hidden = fields.skill.value !== "listening";
    };
    fields.pdf.onchange = () => {
      const file = fields.pdf.files[0];
      if (!file) return;
      const name = file.name.replace(/\.pdf$/i, "");
      if (!fields.title.value.trim() || fields.title.value === suggestedTitle) {
        suggestedTitle = name.slice(0, 120);
        fields.title.value = suggestedTitle;
      }
      const year = name.match(/(?:^|\D)((?:19|20)\d{2})(?!\d)/);
      if (!userSetYear && year) fields.year.value = year[1];
    };

    let result = null;
    let saving = false;
    function guard() {
      if (user !== owner()) dialog.close();
    }
    cancel.onclick = () => dialog.close();
    dialog.oncancel = event => { if (saving) event.preventDefault(); };
    form.onsubmit = async event => {
      event.preventDefault();
      if (saving || !dialog.open) return;
      saving = submit.disabled = cancel.disabled = true;
      error.hidden = true;
      submit.textContent = "正在导入…";
      const title = fields.title.value.trim();
      const skill = fields.skill.value;
      const pdf = fields.pdf.files[0];
      const audio = skill === "listening" ? fields.audio.files[0] : null;
      try {
        if (!title) throw new Error("请填写试卷名称。");
        const questions = parseAnswers(fields.answers.value);
        const paper = { id: "local-" + window.crypto.randomUUID(), title, skill, year: fields.year.value, questions };
        await verifyFiles(pdf, audio);
        if (!dialog.open) return;
        await save(user, paper, pdf, audio);
        result = paper;
        dialog.close();
      } catch (reason) {
        error.textContent = reason.name === "QuotaExceededError" ? "浏览器空间不足，请清理不需要的试卷后重试。"
          : reason instanceof Error && reason.name === "Error" ? reason.message
          : "无法保存试卷。请检查文件和浏览器的网站存储权限。";
        error.hidden = false;
      } finally {
        saving = submit.disabled = cancel.disabled = false;
        submit.textContent = "导入试卷";
      }
    };
    document.body.append(dialog);
    dialog.showModal();
    window.addEventListener("hexin:auth-changed", guard);
    window.addEventListener("storage", guard);
    opened = new Promise(resolve => {
      dialog.onclose = () => {
        window.removeEventListener("hexin:auth-changed", guard);
        window.removeEventListener("storage", guard);
        dialog.remove();
        opened = null;
        resolve(owner() === user ? result : null);
      };
    });
    return opened;
  }

  window.IELTSPracticeStore = Object.freeze({ list, files, remove, openImport });
})();
