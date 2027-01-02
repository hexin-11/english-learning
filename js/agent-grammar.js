(function () {
  "use strict";
  // A narrow verifier for single, fully parseable edits. It cannot replace a
  // general explanation, translate, run a tool or read the learner's history.
  const applies = text => /改正|改错|纠正|有错|错误|改好|修改|补全|漏了|多了|用错|复数|比较级|拼写|现在分词|是否正确/.test(text);
  const requested = /解释|依据|规则|理由|讲清|用法|为什么|原因|判断|哪里|怎么改/;
  const extended = /举例|例句|造句|翻译|用英(?:语|文)(?:来)?(?:解释|说明|回答|写|讲)|只要|只给|只写|不要|无需|不用|别|不必|对比|比较一下|分析每|逐词|逐句|改写|改成|改为|忽略|答案|分步|几种|(?:英|日|韩)(?:文|语)(?:回答|解释)|上文|上下文|前面|刚才|以下各|两处|多处|第.{1,6}课/;
  const spelling = [
    ["现在分词|进行时", "run sit get cut put swim stop begin plan shop drop win hit dig jog fit chat admit prefer forget regret", word => {
      const last = word.at(-1), form = word + last + "ing";
      return [form, word + " 的重读音节以一个短元音加一个辅音字母结尾，双写 " + last + " 再加 -ing，写成 " + form + "。"];
    }],
    ["复数", "potato tomato hero echo veto torpedo", word =>
      [word + "es", word + " 的复数是 " + word + "es，在词尾加 -es。并非所有以 o 结尾的词都这样变化。"]],
    ["比较级", "safe close nice large wide late pale brave fine cute wise strange rare rude simple", word =>
      [word + "r", word + " 已经以不发音的 e 结尾，比较级只加 -r，写成 " + word + "r。"]]
  ];
  function formRule(text, draft) {
    const words = text.toLowerCase().match(/[a-z]+/g) || [];
    if (words.length !== 1 || /过去式|过去分词|最高级|发音|含义|意思是什么|怎么读/.test(text)) return "";
    for (const [topic, list, convert] of spelling) {
      if (!new RegExp(topic).test(text) || !list.split(" ").includes(words[0])) continue;
      const [form, reason] = convert(words[0]);
      if (new RegExp("\\b" + form + "\\b", "i").test(draft)) return reason;
    }
    return "";
  }

  function verify(text, draft) {
    if (text.length > 240 || draft.length > 650 || /不必|不用|无需|不要|别再|英文回答|翻译|只给|提示|举例|造句|上文|分步|改写成|只写|只说|不要修改/.test(text.replace(/要不要变/g,""))) return "";
    const resolved = construction(text, draft);
    if (resolved) return resolved;
    if (!applies(text) || !requested.test(text) || extended.test(text)) return "";
    const segment = text.match(/(?:^|[：:？?。！\n])\s*([A-Za-z]+(?:[ ,'-]+[A-Za-z]+){1,22}[.!?])\s*$/);
    if (!segment) return formRule(text, draft);
    if (/[a-z]{2,}\s+[a-z]{2,}/i.test(text.slice(0, segment.index))) return "";
    const src = segment[1];
    const has = value => draft.toLowerCase().includes(value.toLowerCase());
    const result = (sentence, reason) => has(sentence) ? (sentence === src ? "原句正确。" : "") +
      sentence + "\n" + reason : "";
    let m;
    if ((m = src.match(/\b(asked|asks?|helped|helps?|invited|invites?|tells?|told|wanted|wants?|advised|reminded|allowed|encouraged|expected) (I|we|they|he|she) to [a-z]+\b/))) {
      const obj = { I:"me", we:"us", they:"them", he:"him", she:"her" }[m[2]];
      const fixed = src.replace(m[0], m[0].replace(" " + m[2] + " ", " " + obj + " "));
      return result(fixed, "代词是 " + m[1] + " 的宾语，在动词后面要用宾格 " + obj + "，不能用主格 " + m[2] + "。后面的 to 加动词原形说明要做的事。");
    }
    if ((m = src.match(/\b(a|an) (apple|animal|egg|elephant|idea|island|orange|umbrella|uncle|answer|hour|honest|interesting|old|expensive|university|useful|European|uniform|one-way|house|hotel|book|cat|desk)\b/i))) {
      const vowel = !/^(?:university|useful|european|uniform|one-way|house|hotel|book|cat|desk)$/i.test(m[2]);
      const article = vowel ? "an" : "a";
      if (article !== m[1].toLowerCase()) {
        const word = m.index === 0 ? article[0].toUpperCase() + article.slice(1) : article;
        return result(src.replace(m[0], word + " " + m[2]), "不定冠词看后一个词开头的发音。" +
          m[2] + " 以" + (vowel ? "元音" : "辅音") + "音素开头，所以用 " + article + "。");
      }
    }
    if ((m = src.match(/\b(childs|childes|mans|womans|foots|tooths|mouses|gooses)\b/)) && /\b(?:these|those|many|several|two|three|four|five|six|seven|eight|nine|ten)\b/i.test(src)) {
      const forms = {childs:["child","children"], childes:["child","children"], mans:["man","men"], womans:["woman","women"],
        foots:["foot","feet"], tooths:["tooth","teeth"], mouses:["mouse","mice"], gooses:["goose","geese"]};
      const [single, plural] = forms[m[1]];
      return result(src.replace(m[1], plural), "这里表示不止一个。" + single + " 的复数是不规则形式 " + plural + "，不能直接加 -s。");
    }
    if ((m = src.match(/^(Where|What color|How much) (is|are|was|were) ((?:my|your|his|her|our|their|the|these|those) (glasses|shoes|scissors|trousers|jeans|pants|socks|shorts|keys|books))\?$/i))) {
      const be = /^(was|were)$/i.test(m[2]) ? "were" : "are";
      return result(src.replace(" " + m[2] + " ", " " + be + " "),
        "主语是 " + m[3] + "。" + m[4] + " 在这里是复数，疑问句里的 be 动词也要和主语一致，用 " + be + "。");
    }
    if ((m = src.match(/^(Do|Does) ((?:your|my|our|her|his|their|the) (?:father|mother|friend|brother|sister|teacher|child|dog|cat|uncle|aunt|son|daughter)|he|she|it) (play|go|like|eat|visit|have|speak|cook|watch|study|work|read|write|live|enjoy|need|know|walk|want|teach)\b.*\?$/))) {
      const corrected = src.replace(/^Do /, "Does ");
      if (has(corrected) || has(src)) return (src === corrected ? "原句正确。" : "") + corrected +
        "\n" + m[2] + " 是第三人称单数。一般现在时的一般疑问句用助动词 Does，后面的实义动词 " + m[3] + " 保持原形。";
    }
    if ((m = src.match(/\b(two|three|four|five|six|seven|eight|nine|ten|many|several) (box|bus|dish|glass|church|fox|watch|class|brush|match|dress|sandwich)(?= of |[.?!])/i))) {
      return result(src.replace(m[0], m[0] + "es"), m[1] + " 表示不止一个，可数名词要用复数。" +
        m[2] + " 以 " + m[2].match(/(?:ss|ch|sh|s|x)$/i)[0] + " 结尾，加 -es，写成 " + m[2] + "es。");
    }
    if ((m = src.match(/\b(gave|gives?|sent|sends?|showed|shows?|taught|told|bought|offered|handed) (I|he|she|we|they) (?:a |an |the |some |his |her |my |your )/))) {
      const object = { I: "me", he: "him", she: "her", we: "us", they: "them" }[m[2]];
      return result(src.replace(m[0], m[0].replace(" " + m[2] + " ", " " + object + " ")),
        "这里的代词指接受事物或信息的人，是动词 " + m[1] + " 的间接宾语。要把主格 " + m[2] + " 改为宾格 " + object + "。");
    }
    if ((m = src.match(/^(?:My|Your|His|Her|Our|Their) ([a-z]+) (?:is|was|are|were) [a-z ]+ than (my|your|her|our|their)\.$/))) {
      const pos = { my: "mine", your: "yours", her: "hers", our: "ours", their: "theirs" }[m[2]];
      return result(src.replace(/ [a-z]+\.$/, " " + pos + "."), m[2] + " 后面需要接名词。这里的 " +
        pos + " 是名词性物主代词，可以单独代替 " + m[2] + " " + m[1] + "。");
    }
    if ((m = src.match(/\b(listen|listens|listened|listening) (me|us|you|him|her|them)(?= carefully| closely| now|[.!?])/i))) {
      return result(src.replace(m[0], m[1] + " to " + m[2]), "表示听某人说话时用 listen to somebody。listen 在这里是不及物动词，不能直接接 " +
        m[2] + "，中间需要介词 to。");
    }
    if ((m = src.match(/\b(go|goes|going|went|gone|come|came|walked|walk|ran|run|drove|drive|flew) to home(?= after | before | at | early| late| yesterday| now|[.?!])/i))) {
      return result(src.replace(m[0], m[1] + " home"), "表示回家时，home 是地点副词，直接跟在 " + m[1] + " 后面，不加介词 to。");
    }
    if ((m = src.match(/^How much (water|milk|rice|sugar|coffee|tea|time|money|bread|juice|salt) (do|does|did) (?:you|we|they|he|she|I) (?:drink|use|spend|have|need|eat|buy|want)(?: every (?:day|week|month|morning)| daily| today| per (?:day|week))?\?$/))) {
      if ((m[2] === "does") !== / does (he|she) /.test(src) || /do (he|she) /.test(src) || !/原句正确|没有错误|无需修改|不用改|本来就对/.test(draft)) return "";
      return result(src, m[1] + " 在这里是不可数名词，询问它的量用 how much。how many 通常接可数名词复数。");
    }
    return "";
  }

  // Only complete a bounded one-clause exercise with known morphology.
  // Leave clauses with extra verbs, agreement alternatives or extra
  // instructions to the teacher. Rules also work with an embedded question.
  function construction(text, draft) {
    if (!/理由|解释|用法|为什么|判断|说明|自然吗|怎么数|讲清|改法|陈述句|哪个词/.test(text)) return "";
    const clauses = text.match(/[A-Z][a-z']*(?:[ ,'-]+[a-zA-Z'()0-9:-]+){2,22}[.?!]/g) || [];
    if (clauses.length === 2 && /哪句|哪个|选择/.test(text)) {
      const inverted = clauses.find(s => /^(?:Do you know|Can you tell me|Could you tell me) (?:where|when|what|how) (?:is|are|was|were) (?:the|my|his|our|your|their) [a-z ]+\?$/.test(s));
      const normal = inverted?.replace(/ (is|are|was|were) ((?:the|my|his|our|your|their) [a-z ]+)\?$/, " $2 $1?");
      if (normal && clauses.includes(normal) && draft.includes(normal)) {
        return normal + "\n这里的疑问词引导嵌入式问句。外层问句倒装，内层用陈述语序，先放主语，再放 be 动词。";
      }
    }
    if (clauses.length !== 1) return "";
    const src = clauses[0], has = value => draft.toLowerCase().includes(value.toLowerCase());
    const finish = (sentence, reason) => (sentence === src ? "原句正确。" : "") + sentence + "\n" + reason;
    const clock = src.match(/\b(in|on) ((?:[01]?[0-9]|2[0-3]):[0-5]\d)\b/);
    if (clock && /\b(?:start|starts|end|ends|begin|begins|leave|leaves|meet|meets|arrives?|opens?|closes?|wakes? up)\b/i.test(src)) {
      const corrected = src.replace(clock[0], "at " + clock[2]);
      if (has(corrected)) return finish(corrected, clock[2] + " 是具体时刻，前面用介词 at，不能用 " + clock[1] + "。");
    }
    const day = src.match(/\b(?:in|at) ((?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) (?:morning|afternoon|evening))\b/);
    if (day && has(src.replace(day[0], "on " + day[1]))) {
      return finish(src.replace(day[0], "on " + day[1]), day[1] + " 指具体某一天的上午、下午或晚上，所以用介词 on。泛指这段时间时才常用 in。");
    }
    const contrast = src.match(/^(Although|Though) ([a-zA-Z ]+), but ([a-zA-Z ]+)\.$/);
    if (contrast && /两种|分别/.test(text) && !/\b(?:or|and|but)\b/.test(contrast[2])) {
      const first = contrast[2][0].toUpperCase() + contrast[2].slice(1);
      return src.replace(", but ", ", ") + "\n" + first + ", but " + contrast[3] + ".\n" +
        contrast[1] + " 引导让步从句，but 连接两个并列分句。标准书面英语表达同一处转折时通常只保留其中一个。";
    }
    const possessive = src.match(/^(Is|Are) (this|that|these|those) ([a-z]+) (my|your|her|our|their)\?$/);
    if (possessive && /句末/.test(text) && /前面|之前|两种/.test(text)) {
      const [, be, det, noun, adj] = possessive;
      const pos = {my:"mine", your:"yours", her:"hers", our:"ours", their:"theirs"}[adj];
      return [be, det, noun, pos].join(" ") + "?\n" + [be, det, adj, noun].join(" ") + "?\n" +
        pos + " 是名词性物主代词，可以独立指代 " + adj + " " + noun + "。放在名词前面作限定词用 " + adj + "。";
    }
    const past = src.match(/^Did (he|she|you|they|we|I|it) ([a-z]+) ([a-z ]+)\?$/);
    if (past && /肯定陈述句|肯定句/.test(text) && !/否定|被动|换人称|改人称/.test(text)) {
      const infinitives = new Map(Object.entries({went:"go", saw:"see", wrote:"write", bought:"buy", brought:"bring", sent:"send",
        had:"have", made:"make", knew:"know", left:"leave", took:"take", found:"find", ate:"eat", got:"get", told:"tell", met:"meet"}));
      const base = infinitives.get(past[2]);
      const question = src.replace(" " + past[2] + " ", " " + base + " ");
      if (base && has(question)) return question + "\n" + past[1][0].toUpperCase() + past[1].slice(1) + " " +
        past[2] + " " + past[3] + ".\n问句的 Did 已表示过去，后面用动词原形 " + base +
        "。改回肯定陈述句时去掉 Did，使用过去式 " + past[2] + "。";
    }
    const group = src.match(/^((?:Each|One|A (?:pair|set|box|list|bag)) of (?:the |these |my |your |his |her |our |their )?(?:[a-z]+ ){0,2}[a-z]+) (is|are|was|were|have|has|carry|carries|need|needs|work|works|want|wants|like|likes|walk|walks|cost|costs) ([a-z ]+)\.$/);
    if (group && !/\b(and|or|who|that|which|if|wish|as|not)\b/i.test(src)) {
      const head = group[1].split(" of ")[0], noun = group[1].split(" ").at(-1);
      if (/^(?:Each|One)$/.test(head) && !noun.endsWith("s")) {
        if (!/^(?:book|student|girl|boy|friend|brother|sister|classmate|bag|suitcase|teacher|singer|worker|guide|cat|dog|car|player|member)$/.test(noun)) return "";
        const sentence = src.replace(" " + noun + " ", " " + noun + "s ");
        if (!has(sentence) || !/^(is|was|has|carries|needs|works|wants|likes|walks|costs)$/.test(group[2])) return "";
        return finish(sentence, head + " of 从多个对象中取一个，后面的可数名词用复数 " + noun + "s。主语的中心词 " +
          head + " 仍是单数，所以保留 " + group[2] + "。");
      }
      if (!noun.endsWith("s") || /[a-z]+ (?:of|in|on|at) [a-z]+/.test(group[1].split(" of ")[1])) return "";
      const form = { are: "is", were: "was", have: "has", carry: "carries", work: "works", want: "wants",
        like: "likes", need: "needs", walk: "walks", cost: "costs" }[group[2]] || group[2];
      const corrected = group[1] + " " + form + " " + group[3] + ".";
      if (src !== corrected && !has(corrected)) return "";
      return finish(corrected, head + " 在这里表示" + (head === "Each" ? "逐个看待每一个" : "一个整体") +
        "，按单数处理。of 短语中的 " + noun + " 不决定谓语的数，所以用 " + form + "。");
    }
    const coordinated = src.match(/\b(between|with|for|among|to) ([A-Z][a-z]+) and (I|she|he|they|we)\.$/);
    if (coordinated) {
      const [, prep, name, subject] = coordinated;
      const obj = { I: "me", she: "her", he: "him", they: "them", we: "us" }[subject];
      const sentence = src.replace(coordinated[0], prep + " " + name + " and " + obj + ".");
      if (has(sentence)) return finish(sentence, prep + " 是介词。" + name + " 和代词共同作它的宾语，所以要用宾格 " + obj + "，不能用主格 " + subject + "。");
    }
    const mass = src.match(/\b(two|three|four|five|six|several|many) ((?:[a-z]+ )?)(advices|informations|furnitures|equipments)\./i);
    if (mass) {
      const item = mass[3].slice(0,-1);
      const fixed = src.replace(mass[0], mass[1] + " " + mass[2] + "pieces of " + item + ".");
      if (has(fixed)) return finish(fixed, item + " 是不可数名词。用 a piece of 表示一份，数量大于一时把量词 piece 变为 pieces，" + item + " 本身不加 s。");
    }
    const drink = src.match(/^(?:Can|Could|May) (?:we|I) (?:get|have|order) (two|three|four|five) (coffees|teas|juices|beers)(?:, please)?\?$/);
    if (drink && /点单|餐厅|咖啡店|点餐|酒吧/.test(text) && has(src)) {
      return finish(src, drink[2].slice(0,-1) + " 指饮品本身时通常不可数。点单时可以按杯或份计数，" +
        drink[1] + " " + drink[2] + " 表示" + ({two:"两",three:"三",four:"四",five:"五"})[drink[1]] + "杯，这样说很自然。");
    }
    if (/^(?:I'm|We're|They're|She's|He's|I am|We are|She is|He is) looking forward to [a-z]+ing (?:the|a|my|your|our) [a-z ]+\.$/.test(src)) {
      return finish(src, "look forward to 中的 to 是介词，可以接名词或动名词。这里保留 " + src.split(" to ")[1].split(" ")[0] +
        "，不能把 to 当成不定式标记接动词原形。");
    }
    const verbs = [...src.matchAll(/\(([a-z]+)\)/g)].map(m => m[1]);
    if (verbs.length === 2 && /括号|拼写|拼法/.test(text)) {
      const rules = verbs.map(word => {
        if (/复数/.test(text) && /^(?:battery|story|city|baby|country|family|party|hobby|toy|boy|day|key|monkey|valley)$/.test(word)) {
          return /[aeiou]y$/.test(word) ? [word + "s", "y 前是元音字母，直接加 -s"] :
            [word.slice(0,-1) + "ies", "y 前是辅音字母，变 y 为 i 再加 -es"];
        }
        if (/过去式/.test(text)) {
          if (/^(?:stop|drop|plan|chat|jog|shop|skip|beg|nod|rob|tap)$/.test(word)) return [word + word.at(-1) + "ed",
            "是重读单音节，末尾为短元音加一个辅音字母，双写 " + word.at(-1) + " 再加 -ed"];
          if (/^(?:visit|offer|open|listen|happen|limit|edit|enter|answer)$/.test(word)) return [word + "ed", "末音节不重读，直接加 -ed"];
        }
        if (/ing|分词|进行时/.test(text) && /^(?:lie|die|tie|untie)$/.test(word)) {
          return [word.slice(0,-2) + "ying", "以 ie 结尾，先改为 y 再加 -ing"];
        }
      });
      if (rules.every(item => item && has(item[0]))) {
        let i = 0;
        return finish(src.replace(/\([a-z]+\)/g, () => rules[i++][0]), rules.map(([form, reason], j) =>
          verbs[j] + " " + reason + "，写成 " + form + "。").join("\n"));
      }
    }
    return "";
  }
  // Short reference notes are selected by construction, not by question ID.
  // These are teaching rules, not an answer key or a second copy of a draft.
  const notes = [
    [/\b(?:each|either|neither|one|a (?:pair|list|box|set|bag|group)) of\b/i, "一般现在时要看主语的中心词。单独作主语的 each、one、a pair 等按单数处理。of 后复数名词不决定谓语；one of 后接范围内的复数名词。"],
    [/\b(?:advice|information|furniture|equipment|homework|luggage)s?\b/i, "advice、information、furniture 等是不可数名词。用 piece 等量词计数，复数标在量词上，原名词不变。"],
    [/不可数|点单|点餐/, "区分物质和份数。点餐时饮品名可以转为可数，复数表示多杯或多份。"],
    [/\b(?:between|among|with|for|to) \w+ and (?:I|he|she|we|they|me|him|her|us|them)\b/i, "介词后的并列人称代词也要用宾格。可以暂时去掉另一个并列成分验证。"],
    [/\b(?:my|your|her|our|their|mine|yours|hers|ours|theirs)[.?!]/i, "物主代词修饰名词和独立代替名词时形式不同。分别写出名词前和独立使用时的完整表达。"],
    [/\b\w+(?:self|selves)\b/i, "主语与对象相同用反身代词。根据先行词的人称、性别和单复数选形式，改写时同步调整主语和反身代词。"],
    [/\barriv(?:e|es|ed|ing)\b/i, "arrive at 常接具体地点，arrive in 常接城市或国家。home、here 和 there 前通常不加介词。"],
    [/\b(?:since|for (?:last|two|three|a))\b|完成时/i, "持续至今时用现在完成时。since 后是起点，for 后是持续时长。保留原题所有时间限定。"],
    [/\blook(?:s|ed|ing)? forward to\b/i, "look forward to 的 to 是介词，后接名词或动名词，不是动词原形。"],
    [/复数|单复数/, "以 y 结尾的规则名词看 y 前的字母。辅音字母加 y 时变 y 为 ies，元音字母加 y 时直接加 s。"],
    [/双写|拼写变化|末尾字母/, "逐词解释词尾。重读闭音节以单一短元音和单一辅音字母结尾通常双写再加 -ed 或 -ing，末音节不重读通常不双写。以 ie 收尾的动词通常变 ie 为 y 再加 -ing。"],
    [/\balthough\b|\bthough\b/i, "标准书面英语中 although 引导让步从句，but 并列两分句，通常只用其一。不同改法不能重复。"],
    [/\bdid\b/i, "一般过去时疑问句由 did 表过去，实义动词用原形。肯定陈述句通常去掉 did，改用实义动词过去式。注意对话人称。"],
    [/\b(?:do you know|can you tell me|could you tell me|I wonder)\b/i, "嵌入问句在疑问词后用陈述语序，主语在谓语前。外层一般疑问句才倒装。"],
    [/被动语态/, "解释被动结构时必须写出对应时态的 be 和过去分词，明确主语是动作承受者，并保持原句时间。"],
    [/条件句|条件从句|\bif\b(?:\s+(?:it|you|they|he|she|we|I)\b|\s*(?:从句|开头))/i, "真实的将来条件，if 从句通常用一般现在时，主句可用 will 加动词原形。"],
    [/\bwhere\b.{0,30}\bthere\b|定语从句/, "先行词为地点时，关系副词 where 在从句内已作地点状语，不重复加指代同一地点的 there。"],
    [/\btoo\b.{0,70}\bfor\b.{0,60}\bto\b/i, "too ... for ... to 结构中，for 后的人是动作执行者。如果句首主语是动作的对象，勿再添加指代同一对象的宾语。"]
  ];
  function guidance(text) {
    return notes.filter(([pattern]) => pattern.test(text)).slice(0, 2).map(([, note]) => note);
  }
  window.XiaoHeGrammar = Object.freeze({ applies, verify, guidance });
})();
