(function () {
  "use strict";

  // This query rewrite is local only. Keep the original question for both
  // the embedding and the tutor, and treat expansions as weaker evidence.
  const concepts = [
    "买东西 购买 买入 买了 购物 网购 采购 buy buys bought buying purchase purchases purchased shopping",
    "网购 网上 online",
    "花钱 花费 付款 付钱 支付 spend spent spending cost costs pay paid payment",
    "省钱 节省 储蓄 存钱 save saving savings",
    "价格 价钱 price prices pricing",
    "便宜 实惠 廉价 cheap affordable inexpensive",
    "昂贵 很贵 昂贵的 expensive costly pricey",
    "退钱 退款 refund refunds reimbursement",
    "促销 打折 折扣 discount discounts sale",
    "航班 飞机 航空 flight flights plane airplane airline",
    "机场 airport airports",
    "晚点 延误 推迟 延迟 误点 delay delayed delays late postponed postpone",
    "预订 预定 预约 reserve reserved reservation booking booked",
    "旅店 酒店 旅馆 住宿 宾馆 hotel hotels accommodation lodging",
    "旅行 旅游 出行 travel traveling travelling journey trip",
    "地铁 subway underground metro",
    "公交 巴士 公共汽车 bus buses",
    "上班 通勤 commute commuting",
    "工作 职业 work job jobs career occupation",
    "好吃 美味 可口 delicious tasty yummy",
    "饮食 食物 食品 food foods meal meals",
    "餐厅 饭店 restaurant restaurants",
    "锻炼 运动 exercise sport sports workout",
    "生病 不舒服 生病了 ill sick unwell",
    "高兴 开心 快乐 happy glad pleased delighted",
    "悲伤 伤心 难过 sad unhappy upset",
    "担心 焦虑 紧张 worry worried anxious nervous",
    "提高 提升 改善 improve improvement enhance",
    "重要 关键 重要的 important crucial essential vital",
    "优点 好处 优势 advantage advantages benefit benefits",
    "缺点 弊端 劣势 disadvantage disadvantages drawback drawbacks",
    "开头 开始 begin beginning start started",
    "结束 完成 finish finished complete completed",
    "发音 读音 pronounce pronunciation",
    "过去式 过去时 过去时态 past",
    "进行时 进行体 progressive continuous",
    "完成时 完成体 perfect",
    "主谓一致 主语谓语一致 agreement",
    "被动语态 被动句 passive",
    "冠词 article articles",
    "介词 介系词 preposition prepositions",
    "动词 verb verbs",
    "名词 noun nouns",
    "形容词 adjective adjectives",
    "比较级 comparative",
    "听力 listening",
    "阅读 reading",
    "口语 speaking",
    "写作 writing",
    "段落匹配 匹配题 matching",
    "选择题 单选题 多选题 choice"
  ].map(group => group.split(" "));
  const ignored = new Set(("the a an and are as at be but by can could do does for from give how i in is it me my of on or our " +
    "please show some so that them then there these they this those to was we what when where which who will with would you your " +
    "course courses lesson lessons words word phrases phrase sentences sentence examples example find search tell explain about " +
    "english chinese related any previous meaning list teach using use means vocabulary topic topics key points summarize overview review").split(" "));
  const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
  const normalize = value => String(value || "").normalize("NFKC").toLowerCase().replace(/[’‘]/g, "'").trim();
  const sourceCode = /\b(?:[lags]|[ag]w)\d{2}\b/gi;
  const lessonRef = /第\s*([\d一二三四五六七八九十两零、和及与,\s]{1,32})\s*[课課]|(?:\b(?:lessons?|courses?|units?)\s*#?|제\s*)(\d{1,5}(?:\s*(?:and|&|,)\s*\d{1,5})*)\s*(?:과)?/gi;
  function lessonNumber(raw) {
    if (/^\d+$/.test(raw)) return Number(raw);
    const [a, b] = raw.replace(/两/g, "二").split("十");
    const digit = text => "零一二三四五六七八九".indexOf(text);
    return b == null ? digit(a) : (digit(a) || 1) * 10 + digit(b);
  }

  // An earlier lesson can be background rather than a restriction. A separate
  // explicit request to search all lessons is broader, but never cancels a denial.
  function lessonScope(visible) {
    const numbers = new Set(), excluded = new Set();
    const deny = /不要|不需要|不用|不必|不准|不允许|禁止|无需|忽略|跳过|排除|除了|不是\s*第|(?:别|勿|不)(?:再)?(?:查|看|搜|读|访问|用|参考|包括|要)|\b(?:don't|do not|not|never|without|avoid|skip|except|exclude|excluding|ignore)\b/;
    const background = /(?:已经|上次|昨天|以前|刚刚?|之前|先前).{0,8}(?:学|看|读|上|复习)|学完|看完|上完|\b(?:yesterday|previously|earlier|finished|studied)\b/;
    const broader = /(?:所有|全部|其他|其它|每一|各)(?:的)?课|不限课|全库|\b(?:all|other|every) (?:my )?(?:courses?|lessons?)\b/;
    const parts = visible.split(/,(?!\s*[\d一二三四五六七八九十])|[.。;!?\n]|而是|但是|然后|\bbut\b|(?=只查|只看|只搜|别查|不要查|排除|跳过|\bexcept\b|\bexcluding\b)/);
    let all = false;
    for (const part of parts) {
      const negated = deny.test(part);
      if (!negated && broader.test(part)) all = true;
      if (!negated && parts.length > 1 && background.test(part)
        && !/对比|比较|只查|只看|重点|单词|例句|\bcompare\b/.test(part)) continue;
      for (const ref of part.matchAll(lessonRef)) {
        for (const value of (ref[1] || ref[2]).split(/\s*(?:、|和|及|与|and|&|,)\s*/).filter(Boolean)) {
          (negated ? excluded : numbers).add(lessonNumber(value.trim()));
        }
      }
    }
    for (const n of excluded) numbers.delete(n);
    if (all) numbers.clear();
    const alternative = Boolean(excluded.size && (numbers.size || all)
      && !window.XiaoHeTools?.exclusions?.(visible.replace(lessonRef, " ")).lessons);
    const restricted = Boolean(numbers.size || excluded.size);
    const allowsLesson = lesson => !restricted || (all ? !excluded.has(Number(lesson.number)) : numbers.has(Number(lesson.number)));
    return { numbers, excluded, alternative, restricted, allowsLesson };
  }

  function scope(query) {
    const visible = normalize(window.XiaoHeTools?.commandText?.(query) ?? query);
    const lessons = lessonScope(visible);
    const denied = visible.split(/[,。;!\n]|\bbut\b/).filter(part =>
      /(?:不要|不用|别|无需|禁止|不准|不必|不需要|先不|do not|don't|without|avoid).{0,24}(?:雅思|ielts|知识库|题库|knowledge base)/i.test(part));
    const noKnowledge = denied.some(part => /知识库|knowledge base/i.test(part));
    const codes = new Set(visible.match(sourceCode) || []);
    const skills = [["听力", /听力|\blistening\b/], ["口语", /口语|\bspeaking\b/],
      ["阅读", /阅读|\breading\b/], ["写作", /写作|\bwriting\b/]]
      .filter(([, re]) => re.test(visible)).map(([name]) => name);
    const exam = Boolean(codes.size || /雅思|\bielts\b/.test(visible)
      || !lessons.restricted && /听力|阅读题|口语练习|错题库|题库/.test(visible));
    const request = Boolean(lessons.restricted || exam || /课程|课文|课上|学过|哪.*课|教材|知识库|\b(?:lessons?|courses?|knowledge base)\b/.test(visible));
    return { ...lessons, codes, skills, exam, request, noKnowledge, noExams: Boolean(denied.length) };
  }

  function words(value) {
    const result = [];
    const latin = value.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu, part => {
      const chars = Array.from(part);
      if (chars.length === 1) result.push(part);
      for (let i = 1; i < chars.length; i++) result.push(chars[i - 1] + chars[i]);
      return " ";
    });
    return result.concat(latin.match(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu) || []);
  }

  function rewrite(query) {
    const raw = normalize(query);
    const quoted = [...raw.matchAll(/[“「『《"]([^”」』》"\n]{1,120})[”」』》"]|(?:^|[^a-z])'([^'\n]{1,120})'(?=$|[^a-z])/g)]
      .map(m => (m[1] || m[2]).trim()).filter(Boolean);
    const topic = raw.replace(lessonRef, " ");
    const task = raw === topic ? topic : topic
      .replace(/(?:我)?(?:刚刚?|之前|上次|昨天|已经)(?:学习|看|读|上|学|复习)(?:过|完|了)?|(?:只|仅|别|不要|不用|但)(?:查|看|搜|找|参考|使用)|只要|排除|忽略|跳过|对比|比较(?!级)|基于|所有|其他|课号|(?:其实)?不是/g, " ")
      .replace(/\b(?:check|compare|but|not|don't|skip|except|without|all|exclude|only|other)\b/g, " ");
    const focused = task.replace(sourceCode, " ")
      .replace(/讲了什么|有什么|讲讲|涉及|有关|含有|表示|查一下|想找|要注意什么|需要注意什么|注意事项|怎么做|怎么用|用法|什么|帮忙|包括|包含|各自|一共|总结一下|讲一下|一词|这节|这堂/g, " ")
      .replace(/请问|请帮我|能不能|帮我|请给我|给我|我想知道|找一下|找出|列出|查找|搜索|检索|告诉我|介绍|解释|讲解|总结|说明|复习|结合|关于|相关|哪些|哪一课|哪课|其中|之前|学过|里面|课程|课文|教材|内容|重点|单词|词汇|短语|词组|例句|句子|表达|说法|英语|英文|中文|什么意思|怎么说|有哪些|雅思|错题库|错题|知识库|题型|题目|练习|做错|答错|听力|阅读|口语|写作|[哪的了呢吗请里有是跟和用能再]|(?:\b(?:ielts|listening|reading|speaking|writing|mistakes?|practice|question[s]?)\b)/g, " ")
      .replace(/[，。！？,.!?:]/g, " ").replace(/\s+/g, " ").trim();
    const original = new Set(words(focused).filter(t => !ignored.has(t) && (t.length > 1 || !cjk.test(t))));
    if (!original.size && /^[a-z]+$/.test(raw)) original.add(raw);
    if (!original.size && /用法|怎么用|词义|什么意思|造句|含义/.test(raw)) {
      for (const token of focused.match(/[a-z]+/g) || []) original.add(token);
    }
    if (/^\p{Script=Han}$/u.test(raw)) original.add(raw);
    for (const phrase of quoted) for (const word of words(phrase)) original.add(word);
    const topics = concepts.filter(group => group.some(t => cjk.test(t) ? focused.includes(t) : original.has(t)));
    const aliases = new Set(topics.flat().filter(term => !original.has(term)));
    // A single named English word can be surrounded by Chinese instructions.
    const [one] = original;
    const phrases = quoted.length ? quoted : original.size === 1 && !cjk.test(one) && cjk.test(focused) ? [one] :
      [focused].filter(p => p && original.size);
    const kind = /例句|句子|造句|\b(?:sentences?|examples?)\b/.test(raw) ? "sentences"
      : /单词|词汇|词义|短语|\b(?:words?|vocabulary)\b/.test(raw) ? "words"
      : /语法|句型|笔记|时态|\bgrammar\b/.test(raw) ? "notes" : "";
    return { original, aliases, topics, phrases, kind };
  }

  function hasTerm(text, terms, word) {
    return cjk.test(word) ? text.includes(word) : terms.has(word);
  }

  // BM25 scores the document text alone. Scope and set IDs are enforced
  // before this step, so matching a lesson label cannot override a denial.
  function candidates(query, entries, threshold = 0.6) {
    const { original, aliases, topics, phrases, kind } = rewrite(query);
    const frequencies = new Map();
    // A long question can have far more terms than a short course example.
    // Intersect from the document side and handle single Han characters separately.
    const single = Array.from(original).filter(t => cjk.test(t) && Array.from(t).length === 1);
    const expandedTerms = Array.from(aliases);
    let total = 0;
    const rows = entries.map(entry => {
      const text = normalize(entry.text);
      const tokens = words(text);
      total += tokens.length;
      const counts = new Map();
      for (const term of tokens) counts.set(term, (counts.get(term) || 0) + 1);
      const matches = Array.from(counts.keys()).filter(term => original.has(term));
      for (const term of single) if (!counts.has(term) && text.includes(term)) matches.push(term);
      for (const term of matches) frequencies.set(term, (frequencies.get(term) || 0) + 1);
      const expanded = expandedTerms.filter(term => hasTerm(text, counts, term));
      const topicMatches = topics.filter(group => group.some(term => hasTerm(text, counts, term))).length;
      for (const term of expanded) frequencies.set(term, (frequencies.get(term) || 0) + 1);
      const exact = phrases.some(phrase => normalize(entry.item?.english) === phrase || normalize(entry.item?.chinese) === phrase || text === phrase);
      const phrase = exact || phrases.some(p => cjk.test(p) ? text.includes(p) : (" " + tokens.join(" ") + " ").includes(" " + p + " "));
      return { entry, length: tokens.length, counts, matches, expanded, exact, phrase, topicMatches };
    });
    const avg = Math.max(1, total / rows.length);
    const lexical = (row, term) => {
      const tf = row.counts.get(term) || 1;
      const idf = Math.log(1 + (rows.length - frequencies.get(term) + 0.5) / (frequencies.get(term) + 0.5));
      return idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * row.length / avg));
    };
    for (const row of rows) {
      const { matches, expanded, entry } = row;
      const direct = matches.reduce((sum, t) => sum + lexical(row, t), 0);
      const synonym = expanded.reduce((best, t) => Math.max(best, lexical(row, t)), 0);
      row.bm25 = direct + 0.45 * synonym;
      row.semantic = Number.isFinite(entry.semantic) ? Math.min(1, Math.max(0, entry.semantic)) : 0;
      row.features = [
        row.bm25 / (row.bm25 + 2),
        matches.length / Math.max(1, original.size),
        Number(row.exact), Number(row.phrase),
        row.topicMatches / Math.max(1, topics.length),
        Math.max(0, (row.semantic - threshold) / (1 - threshold)),
        Number(kind && kind === entry.kind || false)
      ];
    }
    return { rows, generic: original.size === 0 && aliases.size === 0, kind, topics: topics.length };
  }

  // A compact linear reranker trained on pairwise relevance judgments.
  // Regenerate with node training/rank-pairs.cjs --print. These are ordinal
  // weights, so confidence below is an evidence rule, not a probability.
  const weights = [0.424, 0.742, 1.022, 2.264, 2.172, 1.262, 2.256];
  function rank(query, entries, { threshold = 0.6, scoped = false } = {}) {
    if (!entries.length || !query.trim()) return [];
    const { rows, generic, kind, topics } = candidates(query, entries, threshold);
    if (generic) {
      if (!scoped) return [];
      // A whole-lesson question needs examples and notes alongside vocabulary.
      const offsets = new Map();
      return entries.filter(entry => !entry.kind || !kind || entry.kind === kind).map(entry => {
        const slot = entry.lesson?.id + ":" + entry.kind;
        const position = offsets.get(slot) || 0;
        offsets.set(slot, position + 1);
        return { ...entry, confidence: "high", score: 1 / (position + 1) };
      }).sort((a, b) => b.score - a.score);
    }
    const lexical = rows.filter(row => row.bm25 || row.phrase)
      .sort((a, b) => b.bm25 - a.bm25 || Number(b.exact) - Number(a.exact)).slice(0, 64);
    const semantic = rows.filter(row => row.semantic >= threshold)
      .sort((a, b) => b.semantic - a.semantic).slice(0, 64);
    const best = semantic[0]?.semantic || 0;
    const indistinguishable = rows.length >= 3 && rows.every(row => row.semantic === best);
    const candidatesToRank = new Set([...lexical, ...semantic]);
    const ranked = [];
    for (const row of candidatesToRank) {
      const { entry, features, matches, expanded } = row;
      const strongVector = !indistinguishable && row.semantic >= Math.max(threshold + 0.05, best - 0.10);
      const grounded = row.exact || row.phrase || matches.length > 0 || expanded.length > 0;
      if (!grounded && !strongVector) continue;
      if (!strongVector && !row.phrase && !row.exact) {
        if (topics > 1 && row.topicMatches < 2) continue;
        if (!row.topicMatches && features[1] < 0.30) continue;
      }
      const confidence = row.exact || row.phrase || features[1] >= 0.75 ||
        (strongVector && (grounded || row.semantic >= threshold + 0.20)) ? "high" : "medium";
      const score = features.reduce((sum, x, i) => sum + x * weights[i], 0);
      ranked.push({ ...entry, confidence, score });
    }
    return ranked.sort((a, b) => b.score - a.score);
  }
  window.XiaoHeRanking = Object.freeze({ rank, scope, rewrite, candidates, weights: Object.freeze(weights) });
})();
