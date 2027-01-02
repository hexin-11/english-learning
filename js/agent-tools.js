(function () {
  "use strict";

  const MUTATING_TOOLS = new Set([
    "create_lesson",
    "edit_lesson",
    "delete_lesson",
    "update_word_state",
    "export_lesson",
    "create_presentation"
  ]);
  const PAGE_NAMES = {
    home: /首页|主页|\bhome\b/i, lessons: /课程|第.+课|\b(?:lessons?|courses?)\b/i,
    search: /搜索|查询|词典|\b(?:search|dictionary)\b/i, favorites: /收藏|\bfavou?rites\b/i,
    flashcards: /单词卡|闪卡|\bflash\s?cards?\b/i, spelling: /拼写|\bspelling\b/i,
    assessment: /测评|测试|评估|\bassessment\b/i
  };
  const PPTXGEN_URL = "https://cdn.jsdelivr.net/npm/pptxgenjs@4.0.1/dist/pptxgen.bundle.js";
  let pptxPromise = null;
  let reloadRequested = false;

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function cleanText(value, limit = 500) {
    return String(value || "").trim().slice(0, limit);
  }

  function lessonSources() {
    const publicLessons = Array.isArray(window.ENGLISH_LESSONS) ? window.ENGLISH_LESSONS : [];
    const ownerLessons = window.CoursePrivacy?.ownerLessonsForActiveAccount?.() || [];
    const baseLessons = [...publicLessons, ...ownerLessons];
    const baseIds = new Set(baseLessons.map((lesson) => String(lesson.id)));
    const imported = window.LessonImporter?.getLessons?.() || [];
    return [
      ...baseLessons,
      ...imported.filter((lesson) => !baseIds.has(String(lesson.id)))
    ].sort((left, right) => Number(left.number) - Number(right.number));
  }

  function lessons() {
    const sources = lessonSources();
    return window.LessonEditor?.apply?.(sources) || clone(sources);
  }

  function findLesson(reference) {
    const query = cleanText(reference, 180).toLocaleLowerCase();
    if (!query) return null;
    return lessons().find((lesson) => {
      const id = String(lesson.id || "").toLocaleLowerCase();
      const title = String(lesson.title || "").toLocaleLowerCase();
      const number = String(lesson.number || "");
      return id === query || title === query || number === query || title.includes(query);
    }) || null;
  }

  function lessonSummary(lesson) {
    return {
      id: String(lesson.id || ""),
      number: Number(lesson.number) || 0,
      title: cleanText(lesson.title, 180),
      wordCount: Array.isArray(lesson.words) ? lesson.words.length : 0,
      sentenceCount: Array.isArray(lesson.sentences) ? lesson.sentences.length : 0,
      noteCount: Array.isArray(lesson.studyNotes) ? lesson.studyNotes.length : 0,
      editable: window.LessonEditor?.canEdit?.(lesson) === true
    };
  }

  function allWords(source = lessons()) {
    return source.flatMap((lesson) => (lesson.words || []).map((word, index) => ({
      ...word,
      id: `${lesson.id}:${word._id || index}`,
      lessonId: lesson.id,
      lessonTitle: lesson.title
    })));
  }

  function normalizeEnglish(value) {
    const fallback = cleanText(value, 160)
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/\s+/g, " ")
      .toLocaleLowerCase("en");
    return window.OnlineDictionary?.normalizeQuery?.(value) || fallback;
  }

  const PART_OF_SPEECH_LABELS = {
    noun: "n.", verb: "v.", adjective: "adj.", adverb: "adv.",
    pronoun: "pron.", preposition: "prep.", conjunction: "conj.",
    interjection: "int.", determiner: "det.", numeral: "num."
  };

  function dictionaryChinese(entry) {
    const groups = (Array.isArray(entry?.meanings) ? entry.meanings : []).flatMap((meaning) => {
      const definitions = (Array.isArray(meaning?.definitions) ? meaning.definitions : [])
        .map((definition) => cleanText(definition?.chinese, 180))
        .filter(Boolean)
        .slice(0, 2);
      if (!definitions.length) return [];
      const label = PART_OF_SPEECH_LABELS[String(meaning?.partOfSpeech || "").toLocaleLowerCase("en")]
        || cleanText(meaning?.partOfSpeech, 24);
      return [`${label ? `${label} ` : ""}${definitions.join("；")}`];
    }).slice(0, 4);
    return groups.join("；") || cleanText(entry?.translation, 500) || "中文释义待补充";
  }

  function dictionaryResult(entry) {
    return {
      word: cleanText(entry?.word || entry?.query, 160),
      ipa: cleanText((Array.isArray(entry?.phonetics) ? entry.phonetics[0] : ""), 160),
      chinese: dictionaryChinese(entry),
      meanings: (Array.isArray(entry?.meanings) ? entry.meanings : []).slice(0, 8)
    };
  }

  async function lookupDictionaryWord(args) {
    const query = normalizeEnglish(args.word);
    if (!query || !window.OnlineDictionary?.lookup) return { ok: false, error: "DICTIONARY_UNAVAILABLE" };
    try {
      const entry = await window.OnlineDictionary.lookup(query);
      return { ok: true, ...dictionaryResult(entry), source: "online_dictionary" };
    } catch (error) {
      return {
        ok: false,
        error: "DICTIONARY_LOOKUP_FAILED",
        message: cleanText(error?.message, 240) || "在线词典没有找到这个单词。"
      };
    }
  }

  function learningOverview() {
    const lessonList = lessons();
    const words = allWords();
    const state = window.LearningStorage?.getState?.() || {};
    return {
      lessons: lessonList.length,
      words: words.length,
      mastered: state.mastered?.length || 0,
      review: state.review?.length || 0,
      favorites: (state.favorites?.length || 0) + (state.dictionaryFavorites?.length || 0),
      recentLessons: (state.recentLessons || []).slice(0, 5),
      currentPage: window.location.hash.slice(1) || "home",
      signedIn: Boolean(window.CloudAuth?.getState?.()?.user)
    };
  }

  function spellingSentences(lesson) {
    const items = [];
    (lesson.studyNotes || []).forEach((note) => (note.examples || []).forEach((example) => items.push(example)));
    (lesson.sentences || []).forEach((sentence) => items.push(sentence));
    const seen = new Set();
    return items.filter((item) => {
      const english = cleanText(item.english, 240);
      const key = english.toLocaleLowerCase("en").replace(/\s+/g, " ");
      const wordCount = key.split(" ").filter(Boolean).length;
      if (!key || seen.has(key) || wordCount < 2 || wordCount > 38 || english.includes("/")) return false;
      seen.add(key);
      return true;
    });
  }

  function readSpellingMistakes() {
    try {
      const parsed = JSON.parse(window.localStorage?.getItem("hexin-spelling-preferences:v1") || "{}");
      return {
        word: new Set(Array.isArray(parsed.mistakes?.word) ? parsed.mistakes.word : []),
        sentence: new Set(Array.isArray(parsed.mistakes?.sentence) ? parsed.mistakes.sentence : [])
      };
    } catch (_error) {
      return { word: new Set(), sentence: new Set() };
    }
  }

  function reviewMaterial(args = {}) {
    const limit = Math.max(1, Math.min(50, Number(args.limit) || 20));
    const scope = args.mistakeLessons;
    let selected = lessons();
    if (scope !== undefined) {
      if (!Array.isArray(scope) || !scope.length || scope.some((n) => !Number.isSafeInteger(n) || n < 1)) {
        return { ok: false, error: "INVALID_ARGUMENT" };
      }
      selected = selected.filter((lesson) => scope.includes(Number(lesson.number)));
      if (scope.some((n) => selected.filter((lesson) => Number(lesson.number) === n).length !== 1)) {
        return { ok: false, error: "LESSON_NOT_FOUND" };
      }
    }
    const state = scope ? {} : window.LearningStorage?.getState?.() || {};
    const mastered = new Set(Array.isArray(state.mastered) ? state.mastered : []);
    const review = new Set(Array.isArray(state.review) ? state.review : []);
    const mistakes = readSpellingMistakes();
    const wordQuestions = [];
    const sentenceQuestions = [];

    selected.forEach((lesson) => {
      (lesson.words || []).forEach((word, index) => {
        const itemId = `${lesson.id}:${word._id || index}`;
        const spellingId = `word:${itemId}`;
        if (scope && !mistakes.word.has(spellingId)) return;
        wordQuestions.push({
          id: itemId,
          english: cleanText(word.english, 160),
          ipa: cleanText(word.ipa, 160),
          chinese: cleanText(word.chinese, 300),
          lessonId: String(lesson.id || ""),
          lessonTitle: cleanText(lesson.title, 180),
          spellingMistake: mistakes.word.has(spellingId),
          status: review.has(itemId) ? "review" : mastered.has(itemId) ? "mastered" : "unmastered"
        });
      });
      if (scope && args.wordsOnly) return;
      spellingSentences(lesson).forEach((sentence, index) => {
        const spellingId = `sentence:${lesson.id}:${sentence._id || index}`;
        if (!mistakes.sentence.has(spellingId)) return;
        sentenceQuestions.push({
          id: spellingId,
          english: cleanText(sentence.english, 240),
          chinese: cleanText(sentence.chinese, 400),
          lessonTitle: cleanText(lesson.title, 180)
        });
      });
    });

    // The study team applies its own token budget after narrowing by lesson.
    // Do not let the general review limit or unmastered words displace matches.
    if (scope) return {
      ok: true, mistakeLessons: scope,
      priorityWords: wordQuestions.map(({ english, chinese }) => ({ english, chinese, spellingMistake: true })),
      sentenceMistakes: sentenceQuestions.map(({ english, chinese }) => ({ english, chinese }))
    };
    const priorityWords = wordQuestions
      .filter((item) => item.spellingMistake || item.status === "review" || item.status === "unmastered")
      .sort((left, right) => Number(right.spellingMistake) - Number(left.spellingMistake)
        || Number(right.status === "review") - Number(left.status === "review"));
    const dictionaryFavorites = (Array.isArray(state.dictionaryFavorites) ? state.dictionaryFavorites : [])
      .slice(0, limit).map((item) => ({
        english: cleanText(item.english, 160), ipa: cleanText(item.ipa, 160), chinese: cleanText(item.chinese, 300)
      }));
    return {
      ok: true,
      summary: {
        spellingWordMistakes: wordQuestions.filter((item) => item.spellingMistake).length,
        spellingSentenceMistakes: sentenceQuestions.length,
        reviewWords: wordQuestions.filter((item) => item.status === "review").length,
        masteredWords: mastered.size
      },
      priorityWords: priorityWords.slice(0, limit),
      sentenceMistakes: sentenceQuestions.slice(0, limit),
      dictionaryFavorites
    };
  }

  function queryTerms(value) {
    const normalized = cleanText(value, 1000).toLocaleLowerCase("en");
    return [...new Set(normalized.match(/[a-z][a-z'\u2019-]{1,}|[\u3400-\u9fff]{2,}/g) || [])].slice(0, 20);
  }

  // Only unquoted verbs can express a request. The quoted text may be a title or a word.
  const quotedText = /“[^”]*”|「[^」]*」|『[^』]*』|《[^》]*》|‘[^’]*’|"[^"]*"|(^|[^a-z])'[^']*'|\x60[^\x60]*\x60/gi;

  function commandText(value) {
    return String(value || "").normalize("NFKC")
      .replace(quotedText, (match, prefix = "") => prefix + " ".repeat(match.length - prefix.length))
      .replace(/[’‘]/g, "'");
  }

  const EXAMPLE_OR_CONDITION = /如果|假如|假设|要是|举例|例如|比如|示例|翻译|用英语怎么说|\b(?:if|suppose|imagine|translate|example of|for example)\b/i;
  const CANCELED = /算了|算啦|作废|取消操作|别操作|不要操作|不(?:要|用)执行(?=[,。;!\s]|$)|撤回指令|\b(?:cancel (?:it|that|the action)|never mind|nevermind|forget it|don't do it)\b/i;

  function isNonAction(value) {
    const text = commandText(value).trim();
    if (!text || EXAMPLE_OR_CONDITION.test(text) || CANCELED.test(text)) return true;
    if (/不(?:要|想|需|应|许|能|必|准|打算|用|删|收藏|取消|导出|改|添加|创建|执行|是|让|同意|允许)|(?:没(?:有)?|未)(?:让|要求|授权|同意|允许|说要)|(?:^|[^特区])别|勿|先不|暂不|禁止|拒绝|避免|暂缓|放弃|停止|取消(?:删除|创建|导出|下载|添加|修改|改名|打开)/.test(text)) return true;
    if (/怎么|如何|能否介绍|教程|会怎样|会发生|什么意思|只(?:是|想)?(?:问|了解|看看|解释|演示|预览)|有没有|是否|查看收藏|收藏过|收藏了|已收藏|能不能告诉|有何影响/.test(text)) return true;
    if (/\b(?:no|not|never|don't|dont|doesn't|didn't|won't|can't|cannot|shouldn't|wouldn't|avoid|without|stop|explain|how (?:can|do|would|to)|what (?:if|does|happens)|did (?:i|you)|have (?:i|you)|my favou?rite)\b/i.test(text)) return true;
    return /(?:吗|么|了没|[?])\s*$/.test(text)
      && !/^(?:请帮我|能否帮我|可以帮我|能帮我|(?:can|could|would) you\b)/i.test(text);
  }

  const ACTION_RULES = [
    ["unfavorite_word", /取消收藏|移出收藏|从收藏(?:夹)?(?:中)?(?:移除|删除)|\bunfavou?rite\b|\bremove\b.*\bfavou?rites\b/i, "update_word_state"],
    ["favorite_word", /(?:加入|添加到|放入)收藏|收藏(?!夹|列表|页面|里的)|^(?:(?:can|could|would) you\s+)?(?:please\s+)?favou?rite\b|\b(?:add|save)\b.*\bfavou?rites\b/i, "update_word_state"],
    ["mastered", /已掌握|标为掌握|\bmark\b.*\bmastered\b/i, "update_word_state"],
    ["review", /(?:加入|标记|设为|放入).*复习|\b(?:add|mark)\b.*\breview\b/i, "update_word_state"],
    ["delete_lesson", /删除|删掉|移除|清除|删了|\b(?:delete|remove|erase)\b/i, "delete_lesson"],
    ["rename_lesson", /改名|改课名|改标题|重命名|修改课名|(?:课|标题).*改[成为]|\brename\b/i, "edit_lesson"],
    ["add_item", /(?:加入|新增|添加|补充|加上|放进).*(?:词|句|课)|(?:词|句|课).*(?:加入|新增|添加|补充|加上|放进)|\b(?:add|append|insert)\b/i, "edit_lesson"],
    ["create_lesson", /(?:创建|新建|生成|制作|建一|做一|整理成|做成).*课|添加(?:一[个门节])?(?:新)?课程|\b(?:create|build|make)\b.*\b(?:lesson|course)\b/i, "create_lesson"],
    ["create_presentation", /(?:生成|做|制作|下载|导出|创建|整理成).*(?:PPT|演示文稿|幻灯片)|\b(?:build|make|create|download|export)\b.*\b(?:pptx?|presentation|slides)\b/i, "create_presentation"],
    ["export_lesson", /导出|下载|\b(?:export|download)\b/i, "export_lesson"],
    ["navigate", /打开|前往|进入|切换到|\b(?:open|go to|navigate to)\b/i, "navigate_to_page"]
  ];

  function actionClauses(message) {
    // Find boundaries on the masked string to keep quotes and lesson names intact.
    const raw = String(message || "").normalize("NFKC");
    const visible = commandText(raw);
    const separators = /[,。;!\n]|\.(?=\s|$)|但是|而是|然后|(?:但|只)(?=(?:要|想|需)?(?:给我|帮我|收藏|取消|导出|删除|打开|标记))|\b(?:but|instead|then|and(?=\s+(?:do not|don['’]t|never)))\b/gi;
    const parts = [];
    let start = 0;
    for (const match of visible.matchAll(separators)) {
      parts.push(raw.slice(start, match.index));
      start = match.index + match[0].length;
    }
    parts.push(raw.slice(start));
    const passive = EXAMPLE_OR_CONDITION.test(visible) || CANCELED.test(visible);
    // A request to remove a redundant word from a sentence is an exercise.
    const editingText = /(?:句子|这句话|英文|问句).{0,20}(?:多了|错误|多余|改正|删)|(?:多余|多了).{0,8}(?:词|字母|介词)|删(?:除|掉|去)?.{0,8}(?:连接词|介词|冠词|代词|形容词|助动词|标点|字母)/.test(visible)
      && !/课|教材|学习记录|lesson|course/i.test(visible);
    return parts.flatMap((value) => {
      const text = commandText(value).trim();
      if (!text) return [];
      const blocked = passive || isNonAction(value);
      const actions = ACTION_RULES.filter(([, pattern]) => pattern.test(text));
      const has = (kind) => actions.some(([action]) => action === kind);
      return actions.filter(([kind]) => {
        if (kind === "favorite_word") return !has("unfavorite_word") && !has("navigate");
        if (kind === "delete_lesson") return !editingText && !has("unfavorite_word") && !/删除记忆/.test(text);
        if (kind === "add_item") return !has("favorite_word") && !has("review") && !has("create_lesson");
        if (kind === "mastered") return !has("review");
        if (kind === "export_lesson") return !has("create_presentation");
        return true;
      }).map(([kind, , tool]) => ({ kind, tool, value, blocked }));
    });
  }

  function requestIntent(query) {
    const message = cleanText(query, 2000);
    const english = [...new Set((message.match(/[A-Za-z][A-Za-z'’ -]{0,80}/g) || [])
      .map((item) => item.trim().replace(/\s+/g, " "))
      .filter(Boolean))].slice(0, 8);
    const actions = actionClauses(message);
    const action = actions.find((item) => !item.blocked);
    const readRules = [
      ["review_or_quiz", /(复习|错题|出题|测验|薄弱|学习计划)/, "get_review_material"],
      ["dictionary_lookup", /(什么意思|词义|音标|词性|怎么读|解释.*(?:单词|短语))/, "lookup_dictionary_word"],
      ["grammar_analysis", /(语法|时态|句型|成分分析)/, "none"],
      ["sentence_correction", /(批改|纠正|改错|润色).*(句|英文)|(?:句|英文).*(批改|纠正|改错|润色)/, "none"],
      ["course_query", /(第[一二三四五六七八九十\d]+课|课程).*(总结|内容|单词|句子|讲解)/, "get_lesson_detail"]
    ];
    const matched = readRules.find(([, pattern]) => pattern.test(message));
    return {
      latestMessage: message,
      type: action?.kind || matched?.[0] || "general_chat",
      suggestedFirstTool: action?.tool || matched?.[2] || "none",
      blockedActions: actions.filter((item) => item.blocked).map(({ kind, value }) => ({ kind, clause: value.trim() })),
      englishEntities: english,
      explicitAction: Boolean(action)
    };
  }

  function relevantLessons(query) {
    const normalized = cleanText(query, 1000).toLocaleLowerCase("en");
    const terms = queryTerms(normalized);
    if (!terms.length) return [];
    return lessons().map((lesson) => {
      const title = String(lesson.title || "").toLocaleLowerCase("en");
      const words = lesson.words || [];
      const sentences = lesson.sentences || [];
      let score = title && normalized.includes(title) ? 20 : 0;
      for (const term of terms) {
        if (title.includes(term)) score += 10;
        for (const word of words) {
          const english = String(word.english || "").toLocaleLowerCase("en");
          const chinese = String(word.chinese || "").toLocaleLowerCase("en");
          if (english === term) score += 16;
          else if (english.includes(term) || chinese.includes(term)) score += 5;
        }
        for (const sentence of sentences) {
          if (String(sentence.english || "").toLocaleLowerCase("en").includes(term)
            || String(sentence.chinese || "").toLocaleLowerCase("en").includes(term)) score += 2;
        }
      }
      return { lesson, score };
    }).filter((item) => item.score > 0)
      .sort((left, right) => right.score - left.score || Number(left.lesson.number) - Number(right.lesson.number))
      .slice(0, 5)
      .map(({ lesson, score }) => ({
        ...lessonSummary(lesson),
        relevanceScore: score,
        words: (lesson.words || []).filter((word) => terms.some((term) => {
          return String(word.english || "").toLocaleLowerCase("en").includes(term)
            || String(word.chinese || "").toLocaleLowerCase("en").includes(term);
        })).slice(0, 20).map((word) => ({ english: word.english, ipa: word.ipa, chinese: word.chinese })),
        sentences: (lesson.sentences || []).filter((sentence) => terms.some((term) => {
          return String(sentence.english || "").toLocaleLowerCase("en").includes(term)
            || String(sentence.chinese || "").toLocaleLowerCase("en").includes(term);
        })).slice(0, 8).map((sentence) => ({ english: sentence.english, chinese: sentence.chinese }))
      }));
  }

  function exclusions(query) {
    const clauses = commandText(query).split(/[,。;!\n]|\bbut\b/i).filter((item) =>
      /(?:不要|不用|不必|不需要|不想|别|禁止|无需|先不|不准|不允许|不)(?:再)?(?:查|看|搜|翻|读|访问|调用|使用|参考|用|回顾|依据|根据|检索|结合)|\b(?:don't|do not|never|without|avoid)\s+(?:check|search|look|use|using|call|read|access|consult|refer)|(?:오답|틀린 단어|수업|제\s*\d+\s*과).{0,20}(?:말아|마세요|않)|(?:間違えた単語|授業|第\s*\d+\s*課).{0,20}(?:ないで|ずに)/i.test(item));
    const has = (pattern) => clauses.some((part) => pattern.test(part));
    return {
      tools: has(/工具|\btools?\b/i),
      memory: has(/记忆|历史|以往|聊天记录|对话记录|\b(?:memory|memories|history|previous chats?)\b/i),
      lessons: has(/课程|课文|教材|第.{1,8}[课課]|\b(?:lessons?|courses?)\b|수업|제\s*\d+\s*과|授業/i),
      review: has(/错词|拼错|错题|拼写错误|错单词|复习|\b(?:review|mistakes?|misspelled words?)\b|오답|틀린 단어|間違えた単語/i),
      dictionary: has(/字典|词典|查词|联网|\b(?:dictionary|online)\b/i)
    };
  }

  function context(query) {
    const blocked = exclusions(query);
    return {
      requestIntent: requestIntent(query),
      overview: blocked.lessons || blocked.review ? {} : learningOverview(),
      memory: blocked.memory ? {} : window.XiaoHeMemory?.context?.() || {},
      relevantLessons: blocked.lessons ? [] : relevantLessons(query),
      lessonIndex: blocked.lessons ? [] : lessons().map(lessonSummary).slice(0, 60)
    };
  }

  function lessonDetail(reference, includeExamples, lessonFilter) {
    const lesson = lessonForAction(reference) || findLesson(reference);
    if (!lesson) return { ok: false, error: "LESSON_NOT_FOUND" };
    if (lessonFilter && !lessonFilter(lesson)) return { ok: false, error: "TARGET_MISMATCH" };
    return {
      ok: true,
      lesson: {
        ...lessonSummary(lesson),
        words: (lesson.words || []).slice(0, 200).map((word) => ({
          english: cleanText(word.english, 160),
          ipa: cleanText(word.ipa, 160),
          chinese: cleanText(word.chinese, 300)
        })),
        sentences: (lesson.sentences || []).slice(0, 120).map((sentence) => ({
          english: cleanText(sentence.english, 1200),
          chinese: cleanText(sentence.chinese, 1200)
        })),
        notes: (lesson.studyNotes || []).slice(0, 40).map((note) => ({
          title: cleanText(note.title, 180),
          description: cleanText(note.description, 600),
          structures: (note.structures || []).slice(0, 20).map((item) => cleanText(item, 300)),
          ...(includeExamples ? { examples: (note.examples || []).slice(0, 20).map((example) => ({
            english: cleanText(example.english, 500), chinese: cleanText(example.chinese, 500)
          })) } : {})
        }))
      }
    };
  }

  async function searchCourse(query, checkActive, retrieval, lessonFilter) {
    const normalized = cleanText(query, 120).toLocaleLowerCase();
    if (!normalized) return { ok: false, error: "EMPTY_QUERY" };
    const related = await window.XiaoHeRetrieval?.search?.(normalized, { ...retrieval, lessonFilter });
    checkActive();
    const source = lessonFilter ? lessons().filter(lessonFilter) : lessons();
    const wordMatches = allWords(source).filter((word) => {
      return String(word.english || "").toLocaleLowerCase().includes(normalized)
        || String(word.chinese || "").includes(normalized);
    }).slice(0, 30).map((word) => ({
      lessonId: word.lessonId,
      lessonTitle: word.lessonTitle,
      english: word.english,
      ipa: word.ipa,
      chinese: word.chinese
    }));
    const sentenceMatches = source.flatMap((lesson) => (lesson.sentences || []).flatMap((sentence) => {
      const matched = String(sentence.english || "").toLocaleLowerCase().includes(normalized)
        || String(sentence.chinese || "").includes(normalized);
      return matched ? [{ lessonId: lesson.id, lessonTitle: lesson.title, english: sentence.english, chinese: sentence.chinese }] : [];
    })).slice(0, 20);
    return { ok: true, words: wordMatches, sentences: sentenceMatches, ...(related?.length ? { related } : {}) };
  }

  function nextLessonNumber() {
    return Math.max(0, ...lessonSources().map((lesson) => Number(lesson.number) || 0)) + 1;
  }

  function createLesson(args) {
    if (!window.LessonImporter?.saveLesson) return { ok: false, error: "IMPORTER_UNAVAILABLE" };
    const number = nextLessonNumber();
    const title = cleanText(args.title, 180) || `第${number}课`;
    const lesson = {
      id: `agent-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      number,
      title,
      wordSectionTitle: "单词与短语",
      readingTitle: "文章与例句",
      words: (Array.isArray(args.words) ? args.words : []).slice(0, 80).map((word) => ({
        english: cleanText(word?.english, 160),
        ipa: cleanText(word?.ipa, 160) || "/音标待补充/",
        chinese: cleanText(word?.chinese, 300) || "中文释义待补充"
      })).filter((word) => word.english),
      sentences: (Array.isArray(args.sentences) ? args.sentences : []).slice(0, 80).map((sentence) => ({
        english: cleanText(sentence?.english, 1200),
        chinese: cleanText(sentence?.chinese, 1200) || "中文翻译待补充"
      })).filter((sentence) => sentence.english),
      imported: true,
      manual: true,
      sourceName: "小何 Agent",
      importedAt: Date.now()
    };
    const saved = window.LessonImporter.saveLesson(lesson);
    window.LessonEditor?.prepend?.(saved.id);
    reloadRequested = true;
    return {
      ok: true,
      lesson: lessonSummary(saved),
      addedWords: lesson.words.map((word) => word.english),
      addedSentenceCount: lesson.sentences.length,
      message: "课程已创建并放到课程列表最前面。"
    };
  }

  function editLesson(args, lesson) {
    if (!lesson) return { ok: false, error: "LESSON_NOT_FOUND" };
    if (!window.LessonEditor?.canEdit?.(lesson)) return { ok: false, error: "LESSON_READ_ONLY" };
    const operation = cleanText(args.operation, 40);
    let saved;
    let item = null;
    if (operation === "rename") saved = window.LessonEditor.rename(lesson, cleanText(args.title, 180));
    else if (operation === "add_word") {
      item = {
        english: cleanText(args.english, 160),
        ipa: cleanText(args.ipa, 160) || "/音标待补充/",
        chinese: cleanText(args.chinese, 300) || "中文释义待补充"
      };
      saved = window.LessonEditor.addWord(lesson, item);
    } else if (operation === "add_sentence") {
      item = {
        english: cleanText(args.english, 1200),
        chinese: cleanText(args.chinese, 1200) || "中文翻译待补充"
      };
      saved = window.LessonEditor.addSentence(lesson, item);
    }
    else return { ok: false, error: "INVALID_OPERATION" };
    reloadRequested = true;
    return { ok: true, lesson: lessonSummary(saved), operation, item };
  }

  function deleteLesson(lesson) {
    if (!lesson) return { ok: false, error: "LESSON_NOT_FOUND" };
    if (!window.LessonEditor?.canEdit?.(lesson)) return { ok: false, error: "LESSON_READ_ONLY" };
    if (lesson.imported) window.LessonImporter?.deleteLesson?.(lesson.id);
    window.LessonEditor?.deleteLesson?.(lesson.id, lesson);
    reloadRequested = true;
    return { ok: true, deleted: lessonSummary(lesson) };
  }

  async function updateWordState(args, checkActive) {
    const query = normalizeEnglish(args.word);
    const word = allWords().find((item) => String(item.english || "").toLocaleLowerCase() === query);
    const action = cleanText(args.action, 40);
    const state = window.LearningStorage?.getState?.() || {};
    if (!word) {
      const favoriteId = window.LearningStorage?.dictionaryFavoriteId?.(query) || `dictionary:${encodeURIComponent(query)}`;
      const saved = (state.dictionaryFavorites || []).find((item) => item.id === favoriteId);
      if (action === "unfavorite") {
        if (saved) window.LearningStorage.toggleDictionaryFavorite(saved);
      return { ok: true, word: saved?.english || query, wordId: favoriteId, action, source: "online_dictionary" };
      }
      if (action === "mastered" || action === "review") {
        if (!saved) return { ok: false, error: "WORD_NOT_SAVED" };
        const statusList = action === "mastered" ? state.mastered : state.review;
        if (!statusList?.includes(saved.id)) window.LearningStorage.setWordStatus(saved.id, action);
        return { ok: true, word: saved.english, wordId: saved.id, ipa: saved.ipa, chinese: saved.chinese, action, source: "online_dictionary" };
      }
      if (action !== "favorite") return { ok: false, error: "INVALID_ACTION" };
      if (saved) return { ok: true, ...saved, word: saved.english, wordId: saved.id, action, source: "online_dictionary", alreadySaved: true };
      const lookup = await lookupDictionaryWord({ word: query });
      if (!lookup.ok) return lookup;
      checkActive();
      const favorite = { english: lookup.word || query, ipa: lookup.ipa, chinese: lookup.chinese };
      window.LearningStorage?.toggleDictionaryFavorite?.(favorite);
      const storedId = window.LearningStorage?.dictionaryFavoriteId?.(favorite.english) || favoriteId;
      return { ok: true, word: favorite.english, wordId: storedId, ipa: favorite.ipa, chinese: favorite.chinese, action, source: "online_dictionary" };
    }
    if (action === "favorite") {
      if (!state.favorites?.includes(word.id)) window.LearningStorage.toggleFavorite(word.id);
    } else if (action === "unfavorite") {
      if (state.favorites?.includes(word.id)) window.LearningStorage.toggleFavorite(word.id);
    } else if (action === "mastered") {
      if (!state.mastered?.includes(word.id)) window.LearningStorage.setWordStatus(word.id, "mastered");
    } else if (action === "review") {
      if (!state.review?.includes(word.id)) window.LearningStorage.setWordStatus(word.id, "review");
    } else return { ok: false, error: "INVALID_ACTION" };
    return { ok: true, word: word.english, wordId: word.id, lesson: word.lessonTitle, action, source: "course" };
  }

  function includesEnglish(items, value) {
    const query = normalizeEnglish(value);
    return (Array.isArray(items) ? items : []).some((item) => normalizeEnglish(item?.english) === query);
  }

  async function verify(call, result) {
    if (!result?.ok) return { verified: false, check: "tool_failed" };
    const args = call?.args || {};
    if (call?.name === "create_lesson") {
      const lesson = findLesson(result.lesson?.id || result.lesson?.title || args.title);
      return { verified: Boolean(lesson), check: "lesson_exists" };
    }
    if (call?.name === "edit_lesson") {
      const lesson = findLesson(result.lesson?.id || args.lesson);
      let verified = Boolean(lesson);
      if (verified && result.operation === "rename") verified = cleanText(lesson.title, 180) === cleanText(args.title, 180);
      if (verified && result.operation === "add_word") verified = includesEnglish(lesson.words, result.item?.english || args.english);
      if (verified && result.operation === "add_sentence") {
        verified = (lesson.sentences || []).some((item) => cleanText(item.english, 1200) === cleanText(result.item?.english || args.english, 1200));
      }
      return { verified, check: `lesson_${result.operation || "updated"}` };
    }
    if (call?.name === "delete_lesson") {
      return { verified: !findLesson(result.deleted?.id || args.lesson), check: "lesson_absent" };
    }
    if (call?.name === "update_word_state") {
      const state = window.LearningStorage?.getState?.() || {};
      const id = result.wordId;
      const dictionarySaved = (state.dictionaryFavorites || []).some((item) => item.id === id);
      const courseSaved = (state.favorites || []).includes(id);
      const checks = {
        favorite: result.source === "online_dictionary" ? dictionarySaved : courseSaved,
        unfavorite: result.source === "online_dictionary" ? !dictionarySaved : !courseSaved,
        mastered: (state.mastered || []).includes(id),
        review: (state.review || []).includes(id)
      };
      return { verified: checks[result.action] === true, check: `word_${result.action || "updated"}` };
    }
    if (call?.name === "navigate_to_page") {
      return { verified: window.location.hash.replace(/^#/, "") === result.page, check: "page_opened" };
    }
    if (call?.name === "export_lesson" || call?.name === "create_presentation") {
      return { verified: true, check: "download_started" };
    }
    return { verified: true, check: "read_completed" };
  }

  function matchDirectCommand(message) {
    const value = String(message || "").normalize("NFKC").trim().replace(/[。!]+$/, "").replace(/’/g, "'");
    if (isNonAction(value)) return [];
    const prefix = value.match(/^(?:(?:请|帮我|给我|麻烦|帮忙)\s*)*(取消收藏|移出收藏|加入收藏|收藏)\s*(?:一下\s*)?(?:单词\s*)?([a-z][a-z'-]{0,79})$/i)
      || value.match(/^please\s+((?:un)?favou?rite)\s+([a-z][a-z'-]{0,79})$/i);
    const suffix = value.match(/^(?:(?:请|帮我|给我|把|将|麻烦)\s*)*(?:单词\s*)?([a-z][a-z'-]{0,79})\s*(?:帮我|给我)?(取消收藏|移出收藏|加入收藏|收藏)(?:一下|起来)?$/i);
    if (!prefix && !suffix) return [];
    const word = prefix ? prefix[2] : suffix[1];
    if (/^(?:it|this|that|them|these|those|all|everything)$/i.test(word)) return [];
    const verb = prefix ? prefix[1] : suffix[2];
    const action = /取消|移出|^un/i.test(verb) ? "unfavorite" : "favorite";
    return [{ id: "direct-" + Date.now(), name: "update_word_state", args: { word, action } }];
  }

  function requiresConfirmation(call, message) {
    if (!MUTATING_TOOLS.has(call?.name)) return false;
    if (call.name !== "update_word_state") return true;
    const direct = matchDirectCommand(message)[0];
    return !direct || direct.args.action !== call.args?.action
      || normalizeEnglish(direct.args.word) !== normalizeEnglish(call.args?.word);
  }

  function lessonForAction(reference) {
    const query = String(reference || "").normalize("NFKC").trim().toLowerCase()
      .replace(/^第\s*([一二三四五六七八九]?)(十?)([一二三四五六七八九]?)\s*课$/, (raw, first, ten, last) => {
        const digit = (value) => "零一二三四五六七八九".indexOf(value);
        if (!ten && (!first || last)) return raw;
        return String(ten ? (digit(first) || 1) * 10 + digit(last) : digit(first));
      });
    if (!query) return null;
    const number = query.match(/^(?:第\s*(\d+)\s*课|(?:lesson|course)\s+(\d+))$/i);
    const matches = lessons().filter((item) =>
      String(item.id).toLowerCase() === query || String(item.title).normalize("NFKC").trim().toLowerCase() === query
      || String(item.number) === (number?.[1] || number?.[2] || query)
    );
    return matches.length === 1 ? matches[0] : null;
  }

  function deleteTarget(clause) {
    const text = clause.trim().replace(/[?]+$/, "")
      .replace(/^(?:(?:请|小何|帮我|给我|麻烦|帮忙|能否帮我|可以帮我|能帮我|直接|只|先|再|把|将)\s*)+/, "")
      .replace(/^(?:(?:please|(?:can|could|would) you)\s+)+/i, "");
    const match = text.match(/^(?:删除|删掉|移除|清除|删了|(?:delete|remove|erase)\s+)(.+)$/i)
      || text.match(/^(.+?)(?:删除|删掉|移除|清除|删了)$/);
    if (!match) return null;
    const target = match[1].trim().replace(/(?:一下|吧|吗)$/, "").trim();
    const unwrap = (text) => text.replace(/^[“"'「《]|[”"'」》]$/g, "");
    return lessonForAction(unwrap(target)) || lessonForAction(unwrap(target.replace(/^(?:一下|课程|the\s+)\s*/i, "")));
  }

  function refersToLesson(value, lesson) {
    const explicit = value.match(/第\s*(?:\d+|[一二三四五六七八九十]+)\s*课|\b(?:lesson|course)\s+\d+\b/gi);
    if (explicit) return explicit.some((name) => lessonForAction(name)?.id === lesson.id);
    const text = value.normalize("NFKC").toLowerCase();
    return [lesson.title, lesson.id].some((name) => name && text.includes(String(name).normalize("NFKC").toLowerCase()))
      || /(?:这|该|当前)(?:节|门)?课|\b(?:this|current) (?:lesson|course)\b/i.test(value);
  }

  function explicitItem(text) {
    const item = text.trim().replace(/^(?:请|帮我|给我|麻烦|小何)*\s*(?:把|将)\s*/, "");
    const label = /^(?:(?:一个|一条|一句|个)?(?:单词|生词|词汇|短语|句子|例句|英文句)|(?:the\s+)?(?:word|sentence|phrase)\b)\s*:?\s*/i.exec(item);
    const literal = item.slice(label?.[0].length || 0).trim()
      .replace(/\s*\([^()]*[\u4e00-\u9fff][^()]*\)\s*$/, "").trim();
    const quote = literal.match(quotedText)?.[0];
    if (quote && literal.startsWith(quote)) return quote.slice(1, -1);
    // A prompt like "添加一个旅游相关的单词" leaves the choice to the tutor.
    if (!label && text.trim() === item && !/^[a-z][a-z'’-]*$/i.test(literal)) return "";
    if (/^(?:about|using|with|related to)\s/i.test(literal)) return "";
    return /^[a-z][a-z0-9'’ .?!-]*$/i.test(literal) ? literal : "";
  }

  // Keep the lesson being edited separate from a new title or example.
  // Locate the boundary on the masked command, then read the original text.
  function editParts(value, operation) {
    const visible = commandText(value);
    let target = value;
    let content = "";
    if (operation === "rename") {
      const marker = /(?:改名|重命名|改课名|改标题|修改课名|改)\s*(?:为|成|叫|:)|\brename\b.*?\b(?:to|as)\b/i.exec(visible);
      if (marker) {
        const end = marker.index + marker[0].length;
        target = value.slice(0, end);
        content = value.slice(end).trim().replace(/(?:吧|吗|\?)$/, "").trim();
        const quote = content.match(quotedText)?.[0];
        if (quote && content.startsWith(quote)) content = quote.slice(1, -1);
      }
    } else {
      const verb = /加入|新增|添加|补充|加上|放进|\b(?:add|append|insert)\b/i.exec(visible);
      if (verb) {
        const end = verb.index + verb[0].length;
        const suffix = visible.slice(end);
        const destination = /^[a-z]/i.test(verb[0])
          ? [...suffix.matchAll(/\b(?:to|into|in)\s+(?=(?:the\s+)?(?:lesson|course)\b)/gi)].at(-1)
          : /^\s*(?:到|至|进)/.exec(suffix);
        if (destination) {
          target = value.slice(end + destination.index + destination[0].length);
          content = destination.index ? value.slice(end, end + destination.index) : value.slice(0, verb.index);
        } else {
          target = value.slice(0, verb.index);
          content = value.slice(end);
        }
        content = explicitItem(content);
      }
    }
    return { target, content };
  }

  function refersToEditTarget(target, lesson, blocked = false) {
    const visible = commandText(target);
    const numbers = visible.match(/第\s*(?:\d+|[一二三四五六七八九十]+)\s*课|\b(?:lesson|course)\s+\d+\b/gi);
    if (numbers) return numbers.some((name) => lessonForAction(name)?.id === lesson.id);
    const [quoted] = target.matchAll(quotedText);
    if (quoted) return lessonForAction(quoted[0].slice((quoted[1]?.length || 0) + 1, -1))?.id === lesson.id;
    if (blocked) return refersToLesson(target, lesson);
    const name = visible.trim().replace(/^(?:(?:请|帮我|给我|把|将|向|给|在|往|麻烦|小何|(?:please|rename|the)\b)\s*)+/i, "")
      .replace(/\s*(?:(?:的)?(?:改名|重命名|改课名|改标题|修改课名|改)(?:为|成|叫|:)?|\b(?:to|as))\s*$/i, "");
    return lessonForAction(name)?.id === lesson.id;
  }

  function matchesLessonOperation(call, value, lesson) {
    if (call.name === "delete_lesson") return deleteTarget(value)?.id === lesson.id;
    const args = call.args;
    if (call.name === "export_lesson") {
      if (!refersToLesson(value, lesson)) return false;
      const format = value.match(/pdf|word/ig);
      return !format || format.some((name) => name.toLowerCase() === args.format);
    }
    const { target, content } = editParts(value, args.operation);
    if (!refersToEditTarget(target, lesson)) return false;
    const rename = args.operation === "rename";
    const proposed = rename ? args.title : args.english;
    const limit = rename ? 180 : args.operation === "add_word" ? 160 : 1200;
    if (typeof proposed !== "string" || !proposed.trim() || proposed.trim().length > limit) return false;
    const normalize = (text) => text.normalize("NFKC").trim().replace(/\s+/g, " ").replace(/[’‘]/g, "'");
    // Clause splitting removes an unquoted sentence's final period.
    if (content && normalize(content) !== normalize(proposed)
      && !(args.operation === "add_sentence" && normalize(content) + "." === normalize(proposed))) return false;
    if (rename) return true;
    const instruction = commandText(value);
    const sentence = /句子|例句|英文句|\bsentences?\b/i.test(instruction);
    const word = /单词|生词|词汇|短语|\b(?:words?|phrases?)\b/i.test(instruction);
    return sentence === word || sentence === (args.operation === "add_sentence");
  }

  function requestedAction(call) {
    const args = call.args || {};
    if (call.name === "update_word_state") {
      return ({ favorite: "favorite_word", unfavorite: "unfavorite_word", mastered: "mastered", review: "review" })[args.action];
    }
    if (call.name === "edit_lesson") {
      if (args.operation === "rename") return "rename_lesson";
      if (args.operation === "add_word" || args.operation === "add_sentence") return "add_item";
      return null;
    }
    return call.name === "navigate_to_page" ? "navigate" : call.name;
  }

  function mentionsWord(clause, word) {
    const terms = clause.toLowerCase().replace(/’/g, "'").match(/[a-z][a-z'-]*(?:\s+[a-z][a-z'-]*)*/g) || [];
    return terms.some((phrase) => (" " + phrase.replace(/\s+/g, " ") + " ").includes(" " + word + " "));
  }

  // A model may shorten the user's search to one word. Keep the original
  // scope on both the exact and semantic paths, including each tool round.
  const COURSE_READS = new Set(["list_lessons", "get_lesson_detail", "search_course"]);

  // The model proposes arguments. Only the current user message can authorize a write.
  function actionPolicy(call, message) {
    const blocked = exclusions(message);
    const readScope = COURSE_READS.has(call?.name) ? window.XiaoHeRanking?.scope?.(message) : null;
    if (blocked.tools || readScope?.noKnowledge || (blocked.dictionary && call?.name === "lookup_dictionary_word")
      || (blocked.review && ["get_review_material", "get_learning_overview"].includes(call?.name))
      || (blocked.lessons && (["get_learning_overview", "get_review_material"].includes(call?.name)
        || (COURSE_READS.has(call?.name) && !readScope?.alternative)))) {
      return { error: "ACTION_NOT_REQUESTED" };
    }
    if (readScope?.restricted) {
      if (readScope.excluded.size && !readScope.alternative) return { error: "ACTION_NOT_REQUESTED" };
      return { lessonFilter: readScope.allowsLesson };
    }
    if (!MUTATING_TOOLS.has(call?.name) && call?.name !== "navigate_to_page") return {};
    const args = call.args || {};
    const kind = requestedAction(call);
    const clauses = actionClauses(message).filter((item) => item.kind === kind && item.tool === call.name);
    const positive = clauses.filter((item) => !item.blocked);
    if (!positive.length) return { error: "ACTION_NOT_REQUESTED" };
    if (call.name === "update_word_state") {
      const word = normalizeEnglish(args.word);
      const direct = matchDirectCommand(message)[0];
      if (direct && normalizeEnglish(direct.args.word) !== word) return { error: "TARGET_MISMATCH" };
      if (!word || !positive.some(({ value }) => mentionsWord(value, word) || /这个词|这个单词|它|\b(?:it|this word)\b/i.test(value))) {
        return { error: "TARGET_MISMATCH" };
      }
      if (clauses.some(({ value, blocked }) => blocked && mentionsWord(value, word))) return { error: "ACTION_NOT_REQUESTED" };
      return { key: kind + ":" + word };
    }
    if (call.name === "export_lesson" && !String(args.lesson || "").trim()) {
      const allLessons = /(?:全部|所有)(?:的)?课|\ball (?:my )?(?:courses|lessons)\b/i;
      if (clauses.some((item) => item.blocked) || !positive.some(({ value }) => allLessons.test(commandText(value)))) return { error: "TARGET_MISMATCH" };
      return { key: "export_lesson:all" };
    }
    if (["edit_lesson", "delete_lesson", "export_lesson"].includes(call.name)) {
      const lesson = lessonForAction(args.lesson);
      if (!lesson) return { error: "TARGET_MISMATCH" };
      const denied = clauses.some(({ value, blocked }) => blocked && (call.name === "edit_lesson"
        ? refersToEditTarget(editParts(value, args.operation).target, lesson, true)
        : refersToLesson(value, lesson)));
      if (denied) return { error: "ACTION_NOT_REQUESTED" };
      if (!positive.some(({ value }) => matchesLessonOperation(call, value, lesson))) {
        return { error: "TARGET_MISMATCH" };
      }
      const key = kind === "add_item" ? [args.operation, lesson.id, normalizeEnglish(args.english)].join(":") : kind + ":" + lesson.id;
      return { key, lesson };
    }
    if (call.name === "navigate_to_page") {
      const page = Object.prototype.hasOwnProperty.call(PAGE_NAMES, args.page) && PAGE_NAMES[args.page];
      if (!page || !positive.some(({ value }) => page.test(commandText(value)))) return { error: "TARGET_MISMATCH" };
      return {};
    }
    return { key: kind };
  }

  function navigate(args) {
    const view = cleanText(args.page, 40);
    if (!Object.prototype.hasOwnProperty.call(PAGE_NAMES, view)) return { ok: false, error: "INVALID_PAGE" };
    window.location.hash = view;
    return { ok: true, page: view };
  }

  async function exportLesson(args, lesson) {
    const format = cleanText(args.format, 20).toLocaleLowerCase();
    const selected = lesson ? [lesson] : args.lesson ? [] : lessons();
    if (!selected.length) return { ok: false, error: "LESSON_NOT_FOUND" };
    if (format === "pdf") await window.CourseExporter.exportPdf(selected, window.LearningStorage.getState(), lesson?.title || "英语课程与学习记录");
    else if (format === "word") window.CourseExporter.exportWord(selected, window.LearningStorage.getState(), lesson?.title || "英语课程与学习记录");
    else return { ok: false, error: "INVALID_FORMAT" };
    return { ok: true, format, lessons: selected.map(lessonSummary) };
  }

  function loadPptxGen() {
    if (window.PptxGenJS) return Promise.resolve(window.PptxGenJS);
    if (pptxPromise) return pptxPromise;
    pptxPromise = new Promise((resolve, reject) => {
      const script = window.document.createElement("script");
      script.src = PPTXGEN_URL;
      script.async = true;
      script.onload = () => window.PptxGenJS
        ? resolve(window.PptxGenJS)
        : reject(new Error("PPT_COMPONENT_UNAVAILABLE"));
      script.onerror = () => reject(new Error("PPT_COMPONENT_LOAD_FAILED"));
      window.document.head.appendChild(script);
    }).catch((error) => {
      pptxPromise = null;
      throw error;
    });
    return pptxPromise;
  }

  function safeFileName(value) {
    return (cleanText(value, 80) || "小何英语学习")
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
      .replace(/\s+/g, " ")
      .trim();
  }

  function presentationSlides(args) {
    return (Array.isArray(args.slides) ? args.slides : []).slice(0, 12).map((slide, index) => ({
      title: cleanText(slide?.title, 100) || `第 ${index + 1} 页`,
      bullets: (Array.isArray(slide?.bullets) ? slide.bullets : [])
        .slice(0, 8)
        .map((item) => cleanText(item, 260))
        .filter(Boolean)
    })).filter((slide) => slide.bullets.length);
  }

  async function createPresentation(args, checkActive) {
    const slides = presentationSlides(args);
    if (!slides.length) return { ok: false, error: "EMPTY_PRESENTATION" };
    const PptxGenJS = await loadPptxGen();
    checkActive();
    const pptx = new PptxGenJS();
    const title = cleanText(args.title, 120) || "小何英语学习";
    const subtitle = cleanText(args.subtitle, 220);

    pptx.layout = "LAYOUT_WIDE";
    pptx.author = "小何英语学习 Agent";
    pptx.company = "何鑫英语学习";
    pptx.subject = title;
    pptx.title = title;
    pptx.lang = "zh-CN";
    pptx.theme = {
      headFontFace: "Aptos Display",
      bodyFontFace: "Aptos",
      lang: "zh-CN"
    };

    const cover = pptx.addSlide();
    cover.background = { color: "F7F7F5" };
    cover.addText("XIAO HE · ENGLISH LEARNING", {
      x: 0.8, y: 0.72, w: 11.7, h: 0.34,
      fontFace: "Aptos", fontSize: 11, bold: true, color: "777777", charSpacing: 1.8,
      margin: 0, breakLine: false
    });
    cover.addText(title, {
      x: 0.8, y: 1.55, w: 11.5, h: 1.5,
      fontFace: "Aptos Display", fontSize: 34, bold: true, color: "202020",
      margin: 0.02, valign: "mid", breakLine: false
    });
    if (subtitle) cover.addText(subtitle, {
      x: 0.82, y: 3.3, w: 10.9, h: 1.05,
      fontFace: "Aptos", fontSize: 18, color: "666666",
      margin: 0, breakLine: false, valign: "top"
    });
    cover.addText("Generated by 小何", {
      x: 0.82, y: 6.75, w: 4.2, h: 0.25,
      fontFace: "Aptos", fontSize: 10, color: "929292", margin: 0, breakLine: false
    });

    slides.forEach((item, index) => {
      const slide = pptx.addSlide();
      slide.background = { color: index % 2 ? "F5F5F2" : "FFFFFF" };
      slide.addText(String(index + 1).padStart(2, "0"), {
        x: 0.72, y: 0.45, w: 0.72, h: 0.4,
        fontFace: "Aptos", fontSize: 11, bold: true, color: "999999", margin: 0, breakLine: false
      });
      slide.addText(item.title, {
        x: 1.55, y: 0.42, w: 10.8, h: 0.72,
        fontFace: "Aptos Display", fontSize: 27, bold: true, color: "202020",
        margin: 0, breakLine: false, fit: "shrink"
      });
      const body = item.bullets.map((bullet) => `•  ${bullet}`).join("\n\n");
      slide.addText(body, {
        x: 1.55, y: 1.55, w: 10.45, h: 4.95,
        fontFace: "Aptos", fontSize: item.bullets.length > 6 ? 17 : 20,
        color: "333333", margin: 0.04, breakLine: false,
        breakLineOnOverflow: false, fit: "shrink", valign: "top", paraSpaceAfterPt: 12
      });
      slide.addText("小何英语学习", {
        x: 10.7, y: 6.85, w: 1.55, h: 0.2,
        fontFace: "Aptos", fontSize: 8, color: "AAAAAA", align: "right", margin: 0, breakLine: false
      });
    });

    const fileName = `${safeFileName(args.fileName || title)}.pptx`;
    await pptx.writeFile({ fileName, compression: true });
    return { ok: true, fileName, slideCount: slides.length + 1, title };
  }

  function describe(call, policy = {}) {
    const args = call?.args || {};
    const display = (value, limit) => cleanText(value, limit).replace(/[\r\n\u202a-\u202e\u2066-\u2069]+/g, " ");
    const target = policy.lesson
      ? `第${policy.lesson.number}课《${display(policy.lesson.title, 180)}》`
      : display(args.lesson, 180);
    const change = args.operation === "rename"
      ? `将${target}改名为《${display(args.title, 180)}》`
      : `向${target}添加${args.operation === "add_word" ? "单词" : "句子"} ${display(args.english, 1200)}（${display(args.chinese, 1200) || "翻译待补充"}）`;
    const updates = { favorite: "收藏", unfavorite: "取消收藏", mastered: "标为已掌握", review: "加入待复习" };
    const labels = {
      create_lesson: `新建课程《${display(args.title, 180) || "未命名课程"}》`,
      edit_lesson: change,
      delete_lesson: `删除整节课程 ${target}，包括其中的单词和句子。`,
      update_word_state: `${updates[args.action] || "更新单词状态"} ${display(args.word, 160)}`,
      export_lesson: `导出${target || "全部课程"}及学习记录为 ${display(args.format, 10).toUpperCase()}`,
      create_presentation: `生成并下载 PPT《${display(args.title, 180) || "英语学习演示"}》`
    };
    return labels[call?.name] || cleanText(call?.name, 80);
  }

  function toolErrorMessage(error) {
    const messages = {
      USER_DENIED: "已取消这项操作。",
      ACTION_NOT_REQUESTED: "本条消息没有明确要求这项操作，已跳过。",
      TARGET_MISMATCH: "没有找到唯一匹配的操作对象，请明确指定课程或单词。",
      CONFIRMATION_REQUIRED: "这项操作需要先由你确认。",
      LESSON_NOT_FOUND: "没有找到指定课程，所以没有完成修改。",
      LESSON_READ_ONLY: "这节课当前不可编辑，所以没有完成修改。",
      WORD_NOT_FOUND: "没有在课程中找到这个单词，所以没有更新学习状态。",
      WORD_NOT_SAVED: "这个在线词典单词还没有收藏，请先收藏后再标记学习状态。",
      DICTIONARY_UNAVAILABLE: "在线词典暂时不可用，请刷新页面后重试。",
      DICTIONARY_LOOKUP_FAILED: "在线词典没有找到这个单词，请检查拼写后重试。",
      ACTION_STATUS_UNKNOWN: "任务中断前可能已经执行这一步。请先在学习记录中核对结果。",
      ACTION_NOT_VERIFIED: "操作已经尝试执行，但核验没有通过，我没有把它当作成功。请刷新数据后重试。",
      IMPORTER_UNAVAILABLE: "课程保存功能暂时不可用，请刷新页面后重试。",
      TOOLS_UNAVAILABLE: "网页工具暂时不可用，请刷新页面后重试。"
    };
    return messages[cleanText(error, 80)] || "有一步没有执行成功，请再试一次。";
  }

  function summarizeSuccess(call, result) {
    const args = call?.args || {};
    const lessonTitle = cleanText(result?.lesson?.title || args.lesson, 100);
    if (call?.name === "create_lesson") {
      const words = (Array.isArray(result.addedWords) ? result.addedWords : [])
        .map((word) => cleanText(word, 80))
        .filter(Boolean);
      const wordText = words.length
        ? `，并加入${words.length === 1 ? `单词 ${words[0]}` : `${words.length} 个单词（${words.slice(0, 3).join("、")}${words.length > 3 ? "等" : ""}）`}`
        : "";
      const sentenceCount = Number(result.addedSentenceCount) || 0;
      const sentenceText = sentenceCount ? `和 ${sentenceCount} 个学习句子` : "";
      return `已创建课程“${lessonTitle || cleanText(args.title, 100) || "新课程"}”${wordText}${sentenceText}，并放到课程列表最前面。`;
    }
    if (call?.name === "edit_lesson") {
      if (result.operation === "rename") return `已把课程改名为“${lessonTitle || cleanText(args.title, 100)}”。`;
      if (result.operation === "add_word") {
        const word = cleanText(result.item?.english || args.english, 100);
        return `已把单词 ${word || "该词"} 添加到课程“${lessonTitle || "指定课程"}”。`;
      }
      if (result.operation === "add_sentence") return `已把句子添加到课程“${lessonTitle || "指定课程"}”。`;
    }
    if (call?.name === "delete_lesson") return `已删除课程“${cleanText(result.deleted?.title, 100) || "指定课程"}”。`;
    if (call?.name === "update_word_state") {
      const actions = { favorite: "收藏", unfavorite: "取消收藏", mastered: "标记为已掌握", review: "加入待复习" };
      const detail = result.source === "online_dictionary" && result.action === "favorite"
        ? `${cleanText(result.ipa, 100) ? ` ${cleanText(result.ipa, 100)}` : ""}${cleanText(result.chinese, 240) ? `：${cleanText(result.chinese, 240)}` : ""}`
        : "";
      const already = result.alreadySaved ? "（此前已收藏）" : "";
      return `已将 ${cleanText(result.word, 100) || cleanText(args.word, 100)} ${actions[result.action] || "更新状态"}${already}${detail}。`;
    }
    if (call?.name === "lookup_dictionary_word") {
      return `${cleanText(result.word, 100)}${cleanText(result.ipa, 100) ? ` ${cleanText(result.ipa, 100)}` : ""}：${cleanText(result.chinese, 500)}`;
    }
    if (call?.name === "navigate_to_page") return "已为你打开对应页面。";
    if (call?.name === "export_lesson") return `已完成 ${cleanText(result.format, 10).toUpperCase()} 导出。`;
    if (call?.name === "create_presentation") return `已生成并下载“${cleanText(result.fileName, 120) || "英语学习演示.pptx"}”。`;
    return "";
  }

  function summarizeTrace(trace) {
    const summaries = [];
    const failures = [];
    (Array.isArray(trace) ? trace : []).forEach((round) => {
      const calls = Array.isArray(round?.calls) ? round.calls : [];
      const results = Array.isArray(round?.results) ? round.results : [];
      results.forEach((entry, index) => {
        const call = calls[index] || { name: entry?.name, args: {} };
        const result = entry?.result || {};
        if (result.ok) {
          const summary = summarizeSuccess(call, result);
          if (summary && !summaries.includes(summary)) summaries.push(summary);
        } else {
          const message = result.message || toolErrorMessage(result.error);
          if (message && !failures.includes(message)) failures.push(message);
        }
      });
    });
    if (summaries.length) return [...summaries, ...failures].join("\n");
    if (failures.length) return failures.join("\n");
    return "我没有完成这次操作，请再说一次你要修改的课程和内容。";
  }

  async function execute(call, { checkActive = () => {}, message = "", approved = false, operationKey, retrieval } = {}) {
    const args = call?.args && typeof call.args === "object" ? call.args : {};
    const policy = actionPolicy(call, message);
    if (policy.error) return { ok: false, error: policy.error };
    if (operationKey && operationKey !== policy.key) return { ok: false, error: "TARGET_MISMATCH" };
    if (requiresConfirmation(call, message) && approved !== true) return { ok: false, error: "CONFIRMATION_REQUIRED" };
    const handlers = {
      get_learning_overview: () => ({ ok: true, ...learningOverview() }),
      list_lessons: () => ({ ok: true, lessons: (policy.lessonFilter ? lessons().filter(policy.lessonFilter) : lessons()).map(lessonSummary) }),
      get_lesson_detail: () => lessonDetail(args.lesson, args.includeExamples === true, policy.lessonFilter),
      search_course: () => searchCourse(args.query, checkActive, retrieval, policy.lessonFilter),
      lookup_dictionary_word: () => lookupDictionaryWord(args),
      get_review_material: () => reviewMaterial(args),
      create_lesson: () => createLesson(args),
      edit_lesson: () => editLesson(args, policy.lesson),
      delete_lesson: () => deleteLesson(policy.lesson),
      update_word_state: () => updateWordState(args, checkActive),
      navigate_to_page: () => navigate(args),
      export_lesson: () => exportLesson(args, policy.lesson),
      create_presentation: () => createPresentation(args, checkActive)
    };
    if (!Object.prototype.hasOwnProperty.call(handlers, call?.name)) return { ok: false, error: "UNKNOWN_TOOL" };
    try {
      checkActive();
      return await handlers[call.name]();
    } catch (error) {
      return { ok: false, error: cleanText(error?.code || error?.message || "TOOL_FAILED", 300) };
    }
  }

  function takeReloadRequest() {
    const requested = reloadRequested;
    reloadRequested = false;
    return requested;
  }

  window.XiaoHeTools = Object.freeze({
    context,
    requestIntent,
    commandText,
    exclusions,
    lessons,
    lessonSummary,
    execute,
    verify,
    describe,
    summarizeTrace,
    matchDirectCommand,
    isNonAction,
    actionPolicy,
    requiresConfirmation,
    isMutation: (call) => MUTATING_TOOLS.has(call?.name),
    takeReloadRequest
  });
})();
