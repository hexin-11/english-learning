(function () {
  "use strict";

  const STORAGE_KEY = "hexin-lesson-edits:v1";
  const lessonKeys = [STORAGE_KEY, "hexin-english-imported-lessons:v1"];
  let memoryState = readState();

  function notifyKnowledge() {
    window.dispatchEvent(new CustomEvent("xiaohe:knowledge-changed"));
  }

  // Local edits already updated memoryState. Other tabs and snapshot restores
  // bypass writeState, so refresh the editor before the index reads its lessons.
  function externalChanges(keys) {
    if (keys.includes(STORAGE_KEY)) memoryState = readState();
    if (lessonKeys.some(key => keys.includes(key))) notifyKnowledge();
  }

  window.addEventListener?.("hexin:data-changed", event => {
    if (lessonKeys.includes(event.detail?.key)) notifyKnowledge();
  });
  window.addEventListener?.("hexin:public-lessons-updated", notifyKnowledge);
  window.addEventListener?.("hexin:snapshot-restored", event => externalChanges(event.detail.keys));
  window.addEventListener?.("storage", event => externalChanges(event.key ? [event.key] : lessonKeys));

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function text(value, maxLength = 600) {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength);
  }

  function multiline(value, maxLength = 3000) {
    return String(value || "").replace(/\r\n?/g, "\n").trim().slice(0, maxLength);
  }

  function stableId(value, fallback) {
    const normalized = String(value || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
    return normalized || fallback;
  }

  function customId(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function normalizeOrder(value) {
    const seen = new Set();
    return (Array.isArray(value) ? value : []).flatMap((lessonId) => {
      const normalized = String(lessonId || "").trim().slice(0, 100);
      if (!normalized || seen.has(normalized)) return [];
      seen.add(normalized);
      return [normalized];
    }).slice(0, 2000);
  }

  function isAdmin() {
    return window.CloudAuth?.isAdmin?.() === true;
  }

  function canEdit(lesson) {
    return Boolean(lesson) && (lesson._public !== true || isAdmin());
  }

  function ensureEditable(lesson) {
    if (canEdit(lesson)) return;
    const error = new Error("公共课程只有管理员可以修改。你仍然可以新建或导入自己的私人课程。");
    error.code = "PUBLIC_LESSON_READ_ONLY";
    throw error;
  }

  function normalizeWord(word, index) {
    return {
      _id: stableId(word?._id, String(index)),
      english: text(word?.english, 160),
      ipa: text(word?.ipa, 160) || "/音标待补充/",
      chinese: text(word?.chinese, 300)
    };
  }

  function normalizeSentence(sentence, index) {
    return {
      _id: stableId(sentence?._id, `sentence-${index}`),
      english: multiline(sentence?.english, 3000),
      chinese: multiline(sentence?.chinese, 3000),
      ...(text(sentence?.ipa, 500) ? { ipa: text(sentence.ipa, 500) } : {})
    };
  }

  function normalizeNote(note, index) {
    return {
      _id: stableId(note?._id, `note-${index}`),
      title: text(note?.title, 180) || "语法笔记",
      description: multiline(note?.description, 1200),
      structures: (Array.isArray(note?.structures) ? note.structures : [])
        .map((item) => multiline(item, 500))
        .filter(Boolean)
        .slice(0, 30),
      examples: (Array.isArray(note?.examples) ? note.examples : [])
        .map(normalizeSentence)
        .filter((item) => item.english)
        .slice(0, 100)
    };
  }

  function prepareLesson(lesson) {
    const prepared = clone(lesson || {});
    prepared.title = text(prepared.title, 180) || `第${Number(prepared.number) || ""}课`;
    prepared.wordSectionTitle = text(prepared.wordSectionTitle, 180) || "单词与短语";
    prepared.readingTitle = text(prepared.readingTitle, 180) || "课文与例句";
    prepared.words = (Array.isArray(prepared.words) ? prepared.words : [])
      .map(normalizeWord)
      .filter((item) => item.english)
      .slice(0, 500);
    prepared.studyNotes = (Array.isArray(prepared.studyNotes) ? prepared.studyNotes : [])
      .map(normalizeNote)
      .slice(0, 100);
    prepared.sentences = (Array.isArray(prepared.sentences) ? prepared.sentences : [])
      .map(normalizeSentence)
      .filter((item) => item.english)
      .slice(0, 500);
    return prepared;
  }

  function readState() {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "{}");
      if (!parsed || typeof parsed !== "object") return { overrides: {}, deleted: [], order: [] };
      return {
        overrides: parsed.overrides && typeof parsed.overrides === "object" ? parsed.overrides : {},
        deleted: Array.isArray(parsed.deleted) ? parsed.deleted.map(String) : [],
        order: normalizeOrder(parsed.order)
      };
    } catch (_error) {
      return { overrides: {}, deleted: [], order: [] };
    }
  }

  function writeState() {
    try {
      const serialized = JSON.stringify(memoryState);
      if (window.localStorage.getItem(STORAGE_KEY) === serialized) return;
      window.localStorage.setItem(STORAGE_KEY, serialized);
      window.dispatchEvent(new CustomEvent("hexin:data-changed", { detail: { key: STORAGE_KEY } }));
    } catch (_error) {
      const error = new Error("浏览器本地空间不足，无法保存课程修改。");
      error.code = "STORAGE_FULL";
      throw error;
    }
  }

  function apply(lessons) {
    const sources = Array.isArray(lessons) ? lessons : [];
    const sourceIds = new Set(sources.map((source) => String(source?.id || "")));
    const relevantDeleted = (memoryState.deleted || []).filter((lessonId) => sourceIds.has(String(lessonId)));
    if (relevantDeleted.length !== (memoryState.deleted || []).length) {
      memoryState.deleted = relevantDeleted;
      try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(memoryState)); } catch (_error) { /* no-op */ }
    }
    const deleted = new Set(memoryState.deleted || []);
    const preparedLessons = sources.filter((source) => {
      if (source?._public === true && !isAdmin()) return true;
      return !deleted.has(String(source.id));
    }).map((source) => {
      const base = prepareLesson(source);
      if (base._public === true && !isAdmin()) return base;
      const override = memoryState.overrides[source.id];
      if (!override) return base;
      return prepareLesson({
        ...base,
        ...clone(override),
        id: base.id,
        number: base.number,
        imported: base.imported,
        sourceName: base.sourceName,
        importedAt: base.importedAt
      });
    });

    const byId = new Map(preparedLessons.map((lesson) => [String(lesson.id), lesson]));
    const ordered = normalizeOrder(memoryState.order).flatMap((lessonId) => {
      const lesson = byId.get(lessonId);
      if (!lesson) return [];
      byId.delete(lessonId);
      return [lesson];
    });
    return [...ordered, ...byId.values()];
  }

  function reorder(lessonIds) {
    memoryState.order = normalizeOrder(lessonIds);
    writeState();
    return [...memoryState.order];
  }

  function prepend(lessonId) {
    const normalized = String(lessonId || "").trim().slice(0, 100);
    if (!normalized) return [...normalizeOrder(memoryState.order)];
    memoryState.order = normalizeOrder([
      normalized,
      ...normalizeOrder(memoryState.order)
    ]);
    writeState();
    return [...memoryState.order];
  }

  function save(lesson) {
    ensureEditable(lesson);
    const prepared = prepareLesson(lesson);
    memoryState.overrides[prepared.id] = prepared;
    writeState();
    return prepared;
  }

  function rename(lesson, title) {
    const next = prepareLesson(lesson);
    next.title = text(title, 180);
    if (!next.title) throw new Error("课程名称不能为空。");
    return save(next);
  }

  function addWord(lesson, word) {
    const next = prepareLesson(lesson);
    const normalized = normalizeWord({ ...word, _id: customId("word") }, next.words.length);
    if (!normalized.english) throw new Error("请输入英文单词或短语。");
    next.words.push(normalized);
    return save(next);
  }

  function removeWord(lesson, wordId) {
    const next = prepareLesson(lesson);
    next.words = next.words.filter((word) => word._id !== wordId);
    return save(next);
  }

  function addNote(lesson, note) {
    const next = prepareLesson(lesson);
    const normalized = normalizeNote({
      ...note,
      _id: customId("note"),
      structures: multiline(note?.structures, 3000).split("\n").filter(Boolean),
      examples: []
    }, next.studyNotes.length);
    next.studyNotes.push(normalized);
    return save(next);
  }

  function removeNote(lesson, noteId) {
    const next = prepareLesson(lesson);
    next.studyNotes = next.studyNotes.filter((note) => note._id !== noteId);
    return save(next);
  }

  function addExample(lesson, noteId, sentence) {
    const next = prepareLesson(lesson);
    const note = next.studyNotes.find((item) => item._id === noteId);
    if (!note) throw new Error("没有找到这条语法笔记。");
    const normalized = normalizeSentence({ ...sentence, _id: customId("example") }, note.examples.length);
    if (!normalized.english) throw new Error("请输入英文例句。");
    note.examples.push(normalized);
    return save(next);
  }

  function removeExample(lesson, noteId, exampleId) {
    const next = prepareLesson(lesson);
    const note = next.studyNotes.find((item) => item._id === noteId);
    if (!note) return save(next);
    note.examples = note.examples.filter((example) => example._id !== exampleId);
    return save(next);
  }

  function addSentence(lesson, sentence) {
    const next = prepareLesson(lesson);
    const normalized = normalizeSentence({ ...sentence, _id: customId("sentence") }, next.sentences.length);
    if (!normalized.english) throw new Error("请输入英文句子或文章段落。");
    next.sentences.push(normalized);
    return save(next);
  }

  function removeSentence(lesson, sentenceId) {
    const next = prepareLesson(lesson);
    next.sentences = next.sentences.filter((sentence) => sentence._id !== sentenceId);
    return save(next);
  }

  function forget(lessonId, lesson) {
    if (lesson) ensureEditable(lesson);
    delete memoryState.overrides[lessonId];
    writeState();
  }

  function deleteLesson(lessonId, lesson) {
    if (lesson) ensureEditable(lesson);
    const normalizedId = String(lessonId || "");
    if (!normalizedId) return false;
    memoryState.deleted = [...new Set([...(memoryState.deleted || []), normalizedId])];
    memoryState.order = normalizeOrder(memoryState.order).filter((lessonId) => lessonId !== normalizedId);
    delete memoryState.overrides[normalizedId];
    writeState();
    return true;
  }

  window.LessonEditor = {
    apply,
    rename,
    addWord,
    removeWord,
    addNote,
    removeNote,
    addExample,
    removeExample,
    addSentence,
    removeSentence,
    reorder,
    prepend,
    canEdit,
    forget,
    deleteLesson
  };
})();
