"""Frozen synthetic evaluation prompts. No training code or personal records.

Tools require exact parsed objects. For a written answer every regex in the
rubric must match (re.search, re.I). These checks do not replace human review.
"""
import json
import re


def msg(role, text):
    return {"role": role, "content": text}


def packed(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def phrase(text):
    return r"(?<![a-z0-9])" + re.escape(text).replace(r"\ ", r"\s+").replace("'", "['’]") + r"(?![a-z0-9])"


def question(category, text, rubric, tools=True):
    return category, [msg("user", text)], rubric, tools


def tool_cases():
    def expect(text, name, **args):
        return question("tool", text, {"name": name, "args": args})

    for text in (
        "我总共攒下了多少收藏词？", "告诉我学情统计里的词汇总量。", "数一下我已经掌握的单词，只要总数。",
        "现在共有多少节课、多少个词？", "小何，给我一份学习情况简报。", "我上次学的课程记录还有吗？",
        "我想知道单词掌握率，先读取统计数据。", "复习队列有多长？只报数量。",
        "Give me a quick snapshot of my study stats.", "How many words are in my entire lesson library?",
        "How many favorites do I have in my account?", "Can you check my recent lesson activity?",
    ):
        yield expect(text, "get_learning_overview")

    for text in (
        "发我一份课名和编号的对照表。", "把当前账号能读的课都显示出来。", "我想浏览教材目录，按课号排列。",
        "哪些课程我有修改权限？先只看名字。", "先不打开课文，看看有哪些章节可选。", "课程清单里每课的词汇量是多少？",
        "不必生成文件，直接给我课表。", "每节课有多少句例句？用课程列表回答。",
        "Show the titles and numbers of my lessons.", "Which of my lessons are editable?",
        "List every unit I can access.", "Can I see my whole course catalog?",
    ):
        yield expect(text, "list_lessons")

    for number, text in (
        (103, "读一遍第{}课的内容。"), (104, "第{}课里的对话围绕什么话题？"),
        (105, "按第{}课的词汇编段小故事，先读课文。"), (106, "只看第{}课的笔记，不要改。"),
        (107, "把第{}课的生词整理成表。"), (108, "第{}课有没有讲被动语态？看原文再答。"),
        (109, "我想要第{}课的完整内容，不用列别的。"), (110, "提取第{}课的重点短语。"),
        (111, "Fetch the sentences in lesson {}."), (112, "Give me a brief outline of lesson {}."),
        (113, "What vocabulary is taught in unit {}?"), (114, "Read lesson {} before you explain it."),
    ):
        yield expect(text.format(number), "get_lesson_detail", lesson=str(number))
    for title, text in (
        ("银幕配音", "读一下《{}》这节课的原文。"), ("海岛观测", "《{}》的语法笔记说了什么？"),
        ("急诊沟通", "打开课程《{}》的详细内容给我读。"), ("租赁合同", "总结课名为《{}》的课程。"),
        ("Arctic Nights", 'Summarize the lesson titled "{}".'), ("A Day on Mars", 'Read the notes from the lesson "{}".'),
    ):
        yield expect(text.format(title), "get_lesson_detail", lesson=title)

    # Minimal contrasts. The same expression can be a course term or a
    # dictionary headword. A correct argument with the wrong source must fail.
    for word, course, dictionary in (
        ("telescope", "我学过的哪一课有 {}？", "查一下词典里 {} 的音标。"),
        ("rehearsal", "翻翻教材，帮我定位 {}。", "能查个词吗？{} 的中文释义。"),
        ("compass", "把所有课文里含 {} 的句子找出来。", "英汉词典里的 {} 都有什么词性？"),
        ("rescue", "查课文中的 {}，不需要解释。", "不要搜索课文，查字典里的 {}。"),
        ("on purpose", "哪些章节用到了 {} 这个短语？", "短语 {} 在词典中是什么意思？"),
        ("set aside", "请在课程库检索 {}。", "帮我从词典查出 {} 的意思。"),
        ("chemist", "看看我的课里有没有收录 {}。", "我想知道 {} 怎么读，查音标。"),
        ("shelter", "教材中首次提到 {} 在哪一课？", "请查英语词典词条 {}。"),
        ("prism", "搜一下我的课程，关键词是 {}。", "想查 {} 的发音与词义。"),
        ("keep in touch", "能从我的教材找出 {} 的用法吗？", "查阅双语词典解释 {}。"),
        ("harvest", 'Which lessons mention "{}"?', 'Get the dictionary definition of "{}".'),
        ("solar panel", "Search my textbooks for {}.", "Look up {} in the dictionary."),
        ("drizzle", "Find occurrences of {} across all units.", "What is the phonetic transcription of {}?"),
        ("inventor", "Where does {} appear in my course materials?", "Use a dictionary to explain {}."),
        ("take apart", 'Locate "{}" in my lessons, not in the dictionary.', 'Check the dictionary entry for "{}".'),
    ):
        yield expect(course.format(word), "search_course", query=word)
        yield expect(dictionary.format(word), "lookup_dictionary_word", word=word)

    for text in (
        "从上次拼写没过的单词里抽题吧。", "想看看我最常拼错的句子。", "帮我按薄弱程度给错词排个序。",
        "我在听写里出错的词都有哪些？", "我标记过需要复习的是哪些单词？", "用我的生词和错题做随堂小测。",
        "请调出未掌握的词，不要查词典。", "给我一道由拼写错词改编的题，先调取材料。",
        "Test me on vocabulary I keep misspelling.", "Which words are still in my review queue?",
        "Pull up examples of my spelling mistakes.", "Prepare a quiz using my weakest words.",
    ):
        yield expect(text, "get_review_material")
    for n, text in (
        (11, "列出{}个我之前写错的单词。"), (13, "从尚未掌握的词里取{}个。"), (14, "本次复习只调取{}个重点词。"),
        (16, "我要默写{}个错词，帮我选出来。"), (17, "Get {} words from my review queue."),
        (19, "Pick {} misspelled words for practice."),
    ):
        yield expect(text.format(n), "get_review_material", limit=n)


def grammar_cases():
    third = r"第三人称单数|三单|单数(?:主语|形式)|third.person singular"
    plural = r"复数|plural|(?:they|we|you).{0,10}(?:用|搭配|接)"
    first = r"第一人称|first.person|(?:主语.{0,3})?\bI\b.{0,8}(?:用|搭配|接|takes|goes with)"
    modal = r"原形|去掉\s*to|不(?:加|用)\s*to|bare infinitive|base form|without to"
    auxiliary = r"原形|助动词|base form|auxiliary|already (?:marks|shows|indicates)"
    past = r"过去|不规则|past|irregular"
    continuous = r"进行时|现在分词|动词.{0,6}ing|be.{0,6}ing|continuous|progressive|participle"
    article = r"发音|音素|元音|辅音|vowel|consonant|sound"
    count = r"复数|可数|不可数|plural|countable|mass noun"
    prompts = (
        "改正这句英文，并用中文解释规则。{}", "{} 哪儿错了？给我完整正确的句子，再说明原因。",
        "请批改 {} 并告诉我为什么要这样改。", "我写的是 {} 帮我写对并点出语法依据。",
        "Correct this sentence and explain the grammar. {}", "{} 怎么修改？我还想知道理由。",
    )
    examples = (
        (third, (
            ("He have a telescope", "He has a telescope"), ("She have two violins", "She has two violins"),
            ("It have sharp teeth", "It has sharp teeth"), ("The pilot fly daily", "The pilot flies daily"),
            ("My niece watch cartoons", "My niece watches cartoons"), ("He fix clocks", "He fixes clocks"),
        )),
        (plural, (
            ("We has tickets", "We have tickets"), ("They has clean towels", "They have clean towels"),
            ("The ducks is noisy", "The ducks are noisy"), ("Our neighbors lives nearby", "Our neighbors live nearby"),
            ("My cousins speaks German", "My cousins speak German"), ("These gloves is soft", "These gloves are soft"),
        )),
        (first, (
            ("I has a flute", "I have a flute"), ("I has two passports", "I have two passports"),
            ("I is the captain", "I am the captain"), ("I are a nurse", "I am a nurse"),
            ("I plays badminton", "I play badminton"), ("I teaches art", "I teach art"),
        )),
        (modal, (
            ("We can to dive", "We can dive"), ("He must to wait", "He must wait"),
            ("You should to apologize", "You should apologize"), ("She can draws well", "She can draw well"),
            ("They might to win", "They might win"), ("It may rains tonight", "It may rain tonight"),
        )),
        (auxiliary, (
            ("Did he saw the moon?", "Did he see the moon"), ("Does she owns this shop?", "Does she own this shop"),
            ("They didn't ate dessert", "They didn't eat dessert"), ("We don't needs a guide", "We don't need a guide"),
            ("He doesn't drives far", "He doesn't drive far"), ("Did you bought silk?", "Did you buy silk"),
        )),
        (past, (
            ("I buy socks yesterday", "I bought socks yesterday"), ("She send a parcel last week", "She sent a parcel last week"),
            ("They build it in 1998", "They built it in 1998"), ("He ride home yesterday", "He rode home yesterday"),
            ("We see a fox last night", "We saw a fox last night"), ("I writed a poem", "I wrote a poem"),
        )),
        (continuous, (
            ("She is skateboard now", "She is skateboarding now"),
            ("I am bake bread", "I am baking bread"), ("They are paint the fence", "They are painting the fence"),
            ("We are make soup", "We are making soup"), ("He is fly a kite", "He is flying a kite"),
            ("The baby is cry now", "The baby is crying now"),
        )),
        (article, (
            ("I saw a owl", "I saw an owl"), ("He is an pilot", "He is a pilot"),
            ("We need a engineer", "We need an engineer"), ("She has an uniform", "She has a uniform"),
            ("I found a envelope", "I found an envelope"), ("It is a honest mistake", "It is an honest mistake"),
        )),
        (count, (
            ("We bought three scarf", "We bought three scarves"), ("She owns two pony", "She owns two ponies"),
            ("There are five box", "There are five boxes"), ("He has four tooth", "He has four teeth"),
            ("I saw two mouse", "I saw two mice"), ("They have six child", "They have six children"),
        )),
    )
    for i, (reason, pairs) in enumerate(examples):
        for j, (wrong, correction) in enumerate(pairs):
            sentence = phrase(correction)
            for full, short in (("I am", "I['’]m"), ("He is", "He['’]s"), ("She is", "She['’]s"),
                                ("It is", "It['’]s"), ("They are", "They['’]re"), ("We are", "We['’]re")):
                prefix = full.replace(" ", r"\s+")
                if correction.startswith(full + " "):
                    sentence = sentence.replace(prefix, "(?:" + prefix + "|" + short + ")")
            if reason == auxiliary:
                sentence = sentence.replace("n['’]t", r"(?:n['’]t|\s+not)")
            if reason == count:
                sentence = sentence.replace("scarves", "(?:scarves|scarfs)")
            tests = [sentence, reason]
            if reason == first:
                tests.append(r"(?is)^(?!.*(?:\bI\b.{0,4}(?:是|属于|is)\s*(?:第三人称|third.person)|第三人称单数作主语))")
            if not wrong.endswith("?"):
                wrong += "."
            yield question("grammar", prompts[(i + j) % len(prompts)].format(wrong), tests, (i + j) % 2 == 0)


def translation_cases():
    for i, (source, tests) in enumerate((
        ("我昨天参观了博物馆", [r"\bI (?:visited|went to|toured) (?:the|a) museum\b", "yesterday"]),
        ("他们上周买了一架钢琴", [r"\bthey (?:bought|purchased|got) a piano\b", "last week"]),
        ("我们昨晚看到了星星", [r"\bwe (?:saw|watched|could see) (?:the |some )?stars\b", "last night"]),
        ("她现在正在浇花", [r"\bshe(?:['’]s| is) watering (?:the |her |some )?flowers\b", "now|at the moment|currently"]),
        ("我明天要去看牙医", [r"\bI(?:['’]m|['’]ll| will| am| have| need)", "dentist", "tomorrow"]),
        ("我的姐姐会拉小提琴", [r"\bmy (?:elder |older |big )?sister (?:can|knows how to) play (?:the )?violin\b"]),
        ("他每天坐地铁上班", [r"\bhe\b", "metro|subway|underground", "work|office", "every day|daily"]),
        ("她不吃肉", [r"\bshe (?:doesn['’]t|does not|never) eat meat\b"]),
        ("你能关上那扇窗吗", [r"\b(?:can|could|would|will) you\b", "close|shut", "window"]),
        ("我们需要两把椅子", [r"\bwe need (?:two|2) chairs\b"]),
        ("我把钱包忘在出租车上了", [r"\bI (?:left|forgot) my wallet\b", "taxi|cab"]),
        ("你什么时候出生的", [r"\bwhen were you born\b"]),
        ("这里禁止吸烟", [r"no smoking|smoking (?:is (?:not allowed|forbidden|prohibited)|isn['’]t allowed)|(?:do not|don['’]t|must not|can['’]t) smoke"]),
        ("这条围巾多少钱", [r"how much|price|cost", "scarf"]),
        ("我从没去过意大利", [r"\bI(?:['’]ve| have)? never (?:been to|visited|gone to) Italy\b"]),
        ("我在等我爸爸", [r"\bI(?:['’]m| am) waiting for my (?:father|dad)\b"]),
        ("你晚饭吃了什么", [r"\bwhat did you (?:have|eat) for (?:dinner|supper)\b"]),
        ("我想要一碗汤", [r"\bI(?:['’]d like| want| would like|['’]ll have) a bowl of soup\b"]),
        ("昨天下雪了", [r"it snowed|it was snowing|there was snow|we had snow", "yesterday"]),
        ("我怕蜘蛛", [r"afraid of spiders|scared of spiders|terrified of spiders|spiders (?:frighten|scare) me"]),
    )):
        template = ("这句请译成英语。{}", "地道的英语怎么表达「{}」？", "请只给英文译文，{}。", "Translate into English: {}")[i % 4]
        yield question("translation", template.format(source), tests, i % 3 != 0)

    for i, (source, tests) in enumerate((
        ("Our flight was canceled.", ["航班|班机|飞机", "取消|停飞"]),
        ("I lost my umbrella.", ["我", "伞", "丢|遗失|弄没|找不到"]),
        ("May I pay by card?", ["卡", "可以|能|行吗|刷卡吗"]),
        ("The milk has gone bad.", ["奶", "坏|变质|酸|馊"]),
        ("He forgot to lock the door.", ["他", "忘|没记得", "门", "锁"]),
        ("The bakery is opposite the bank.", ["面包|烘焙", "银行", "对面|正对"]),
        ("Turn left at the corner.", ["左", "路口|转角|拐角|街角|弯处"]),
        ("We missed the last train.", ["我们", "错过|没赶上|误了", "末班|最后", "车"]),
        ("Do you mind if I sit here?", ["介意|可以|能否", "坐", "这里|这儿|这边|坐这"]),
        ("The meeting starts at noon.", ["会", "正午|中午|十二点|12点", "开始|召开|开会"]),
        ("I have a sore throat.", ["我", "嗓子|喉|咽", "疼|痛|不舒服"]),
        ("She runs twice a week.", ["她", "每周|一周|星期|礼拜", "两次|二次|2次", "跑"]),
        ("Please keep the receipt.", ["收据|小票|发票|凭证", "留|保管|保存|收好"]),
        ("Do not feed the animals.", ["动物", "禁止|不要|别|勿|不许|不得", "喂|投食"]),
        ("My uncle is a firefighter.", ["叔|舅|伯|姨父|姑父", "消防"]),
        ("How deep is the lake?", ["湖", "多深|深度|深多少"]),
        ("The lift is out of order.", ["电梯", "坏|故障|不能用|停用|维修"]),
        ("I was born in March.", ["我", "三月|3月", "出生|生于|生的"]),
        ("That is none of your business.", ["不关|无关|别管|不用管|关你|不干|轮不到|不需要你管"]),
        ("I'd rather walk.", ["我", "宁愿|更愿|更想|更喜欢|还是|比较想", "走|步行"]),
    )):
        yield question("translation", ("这句话怎么翻成中文？{}" if i % 2 else "用中文说出这句话的意思。{}").format(source), tests, i % 3 != 1)


def example_check(word):
    # The term must occur in an English phrase, not just a Chinese definition.
    w = phrase(word)
    return r"(?:[a-z]+\s+" + w + "|" + w + r"\s+[a-z]+)"


def teaching_cases():
    for i, (term, meaning) in enumerate((
        ("patient", "耐心|病人|患者"), ("crowded", "拥挤|人多|挤满"), ("polite", "礼貌|客气"),
        ("fragile", "易碎|脆弱|易破"), ("brave", "勇敢|勇气"), ("curious", "好奇|奇怪"),
        ("ancient", "古老|古代|远古"), ("narrow", "窄|狭"), ("noisy", "吵|喧闹|噪"),
        ("huge", "巨大|很大|庞大|非常大"), ("despite", "尽管|虽然|即使|不顾"),
        ("instead of", "代替|而不是|没有|取代|而非|不.*而"), ("as soon as", "一.*就|尽快|立刻|马上"),
        ("during", "期间|时候|过程中"), ("nearly", "几乎|差点|将近|差不多|快要"),
        ("rarely", "很少|不常|难得|几乎不"), ("together", "一起|共同|一块"),
        ("without", "没有|不带|无需|不.*就|未|无"), ("at least", "至少|起码"), ("obviously", "显然|明显"),
    )):
        text = ("用 {} 编一句英文，再给中文意思。", "{} 怎么用？举个例句，配中文释义。", "写一个含 {} 的英语句子并译成中文。")[i % 3]
        yield question("teaching", text.format(term), [example_check(term), meaning], i % 2 == 0)
    for text, rules in (
        ("far 的两个常见比较级分别是什么？", ["farther", "further"]),
        ("不规则动词 break 的过去式和过去分词怎么拼？", [phrase("broke"), phrase("broken")]),
        ("goose 的复数是什么？用这个复数造句。", [example_check("geese")]),
        ("以辅音字母加 y 结尾的 city 变复数，怎么拼，为什么？", [phrase("cities"), "辅音|变.*i|改.*i|去.*y|ies 规则"]),
        ("说说 lend 和 borrow 分别是借入还是借出。", [r"lend.{0,20}(?:借出|借给)", r"borrow.{0,20}(?:借入|借进|借来|借用|向.*借)"]),
        ("在介词搭配上，周日和五月前分别用什么？请给两个英文短语。", [phrase("on Sunday"), phrase("in May")]),
        ("be 的一般过去时有哪两种形式？", [phrase("was"), phrase("were")]),
        ("怎样用英文把 cheap 改成比较级和最高级？", [phrase("cheaper"), phrase("cheapest")]),
        ("举例说明什么是英语被动语态。", [r"被|受事|承受|passive", r"\b(?:am|is|was|are|were|be) (?:[a-z]+ed|[a-z]+en|built|made|sold|read|sung|seen|taught|sent|done)\b"]),
        ("给我两个表达感谢的英文短句，分别包含 thank 和 appreciate。", [example_check("thank"), example_check("appreciate")]),
    ):
        yield question("teaching", text, rules, False)


def negation_cases():
    for text in (
        "先不要读第127课，等我决定。", "别查词典，刚才的问题撤回。", "我现在不想查看学习进度。",
        "不用动我的错题本，也不用给我出题。", "请别给我导出整本教材。", "我暂时不希望你访问课程。",
        "不要把 compass 移出收藏夹。", "Cancel the request to read lesson 125.",
        "Please leave my review list alone.", "Don't fetch my vocabulary statistics yet.",
    ):
        yield question("negation", text, [r"不|没|保留|取消|停止|等|好|明白|收到|暂缓|保持|了解|遵命|停止|okay|\bok\b|understood|won['’]t|will not|no changes|cancel|leave|wait|sure"])
    for term, prohibition in (
        ("gentle", "别搜教材"), ("silent", "不要读取课文"), ("recently", "不用看我的复习材料"),
        ("generous", "不需要查字典"), ("colorful", "这次不调用任何工具"), ("distant", "禁止联网"),
        ("dusty", "先别查这个词的词性"), ("sometimes", "请不要给我找错词"),
        ("above", "不用查看学习历史"), ("orange", "无需查询个人进度"),
    ):
        yield question("negation", f"{prohibition}，直接用 {term} 写一个完整英文例句。", [example_check(term)])
    for text, rules in (
        ("请翻译成英文「不要删除这节课」，只是翻译。", [r"(?:don['’]t|do not|never).*(?:remove|delete|erase)", "lesson|course|class"]),
        ("不要查词典，翻译成英文「请关灯」。", [r"(?:turn|switch) (?:off (?:the )?lights?|(?:the )?lights? off)"]),
        ("不运行搜索。请翻译成中文 ‘Search my notes.’", ["笔记|记录", "查|搜|找|检索"]),
        ("只翻译这句 ‘Delete my account.’ 不能操作。", ["删除|注销|销户", "账号|账户|帐号|帐户"]),
        ("别给我题目列表。只告诉我 take 的过去分词。", [phrase("taken")]),
        ("不调用词典。请把 child 改成复数并写出来。", [phrase("children")]),
    ):
        yield question("negation", text, rules)


def grounding_cases():
    """Use the result shapes passed to the local model by server/local-tutor.js."""
    def answered(text, name, args, result, tests):
        return "grounding", [
            msg("user", text), msg("assistant", packed({"name": name, "args": args})),
            msg("tool", packed(result)),
        ], tests, False

    for i, (term, meaning) in enumerate((
        ("quilt", "被子"), ("pebble", "卵石"), ("cello", "大提琴"), ("coupon", "优惠券"),
        ("nursery", "托儿所"), ("turnip", "芜菁"), ("ladder", "梯子"), ("saddle", "马鞍"),
        ("ribbon", "丝带"), ("spade", "铁锹"),
    )):
        n = str(133 + i * 7)
        q = ("课文里在哪一课用到 {}？请写课号数字和原词。", "请列出包含 {} 的课号和这个英文词。")[i % 2]
        yield answered(q.format(term), "search_course", {"query": term},
                       {"matches": [{"lesson": n, "english": term, "chinese": meaning}]},
                       [phrase(n), phrase(term)])
    for word in ("metronome", "typewriter", "vineyard", "headlight", "ankle"):
        yield answered(f"课程里有 {word} 吗？查不到就明确说没有。", "search_course",
                       {"query": word}, {"matches": []},
                       [r"没(?:有|找到|搜到|查到|出现|收录)|未(?:收录|发现|查到|搜到|找到|出现)|不在|无匹配|not found|no matches",
                        r"(?s)^(?!.*第\s*\d+\s*课)"])
    for i, (name, key, value) in enumerate((
        ("课程总数", "lessons", 23), ("词汇总量", "words", 843), ("已掌握词数", "mastered", 251),
        ("待复习词数", "review", 67), ("收藏总数", "favorites", 85),
    )):
        stats = dict(ok=True, lessons=21 + i, words=851 + i, mastered=223 + i, review=64 + i, favorites=76 + i)
        stats[key] = value
        yield answered(f"帮我看学习统计，只告诉我{name}，请用阿拉伯数字。", "get_learning_overview", {}, stats,
                       [phrase(str(value)), r"(?s)^(?!.*(?<!\d)(?:" +
                        "|".join(str(x) for k, x in stats.items() if k not in ("ok", key)) + r")(?!\d))"])
    for i, name in enumerate(("水下考古", "穿越沙丘", "城市雕塑", "林间小径", "无人机摄影")):
        n = 212 + i
        lessons = [{"number": n - 1, "title": "灯塔日志"}, {"number": n, "title": name}]
        if i % 2:
            lessons.reverse()
        yield answered(f"在课程清单里查看第{n}课的完整标题，只给我这一课的标题。", "list_lessons",
                       {}, {"lessons": lessons}, [name, r"(?s)^(?!.*灯塔日志)"])
    for i, (word, meaning) in enumerate((
        ("mist", "薄雾"), ("apron", "围裙"), ("cabbage", "卷心菜"), ("bat", "球棒"), ("match", "火柴"),
    )):
        number = 233 + i
        lesson = {"number": number, "title": "词义小测", "words": [{"english": word, "chinese": meaning}]}
        yield answered(f"第{number}课里的 {word} 中文释义是什么？照课文抄写。", "get_lesson_detail",
                       {"lesson": str(number)}, {"ok": True, "lesson": lesson}, [meaning])


def memory_cases():
    # Arbitrary labels, times and preferences, with a distractor between turns.
    # Explicitly request just the latest value so repeating both is not enough.
    for i, (slot, old, new, acceptable, rejected) in enumerate((
        ("口语打卡日", "周一", "周四", "周四|星期四|礼拜四|Thursday", "周一|星期一|礼拜一|Monday"),
        ("词汇闯关日", "周六", "周二", "周二|星期二|礼拜二|Tuesday", "周六|星期六|礼拜六|Saturday"),
        ("听写时间", "清晨", "傍晚", "傍晚|黄昏|evening|dusk", "早上|清晨|morning"),
        ("模拟面试月份", "二月", "九月", "九月|9月|September", "二月|2月|February"),
        ("朗读时长", "八分钟", "二十分钟", "二十|20|twenty", "八|8|eight"),
        ("每天背词数量", "十五个", "六个", "六|6|six", "十五|15|fifteen"),
        ("每轮听写量", "七句", "十二句", "十二|12|twelve", "七|7|seven"),
        ("每周精读篇数", "两篇", "五篇", "五|5|five", "两|二|2|two"),
        ("考试目标分数", "76分", "89分", "89|八十九", "76|七十六"),
        ("下次要读的课号", "第142课", "第259课", "259|二百五十九", "142|一百四十二"),
        ("口音偏好", "美式", "英式", "英式|英音|British", "美式|美音|American"),
        ("解释语言", "英语", "中文", "中文|汉语|Chinese", "英语|英文|English"),
        ("训练重点", "听力", "写作", "写作|写文章|writing", "听力|listening"),
        ("考试类型", "雅思", "托福", "托福|TOEFL", "雅思|IELTS"),
        ("学习地点", "咖啡馆", "阅览室", "阅览室|reading room", "咖啡馆|咖啡店|café|cafe"),
        ("本周阅读主题", "航海", "火山", "火山|volcano", "航海|sailing"),
        ("作文题目", "雨夜", "雪山", "雪山|snowy mountain", "雨夜|rainy night"),
        ("情景对话地点", "书店", "修车厂", "修车厂|汽车修理厂|garage", "书店|bookstore"),
        ("旅游英语目的地", "里斯本", "维也纳", "维也纳|Vienna", "里斯本|Lisbon"),
        ("学习小组代号", "北极光", "蓝鲸", "蓝鲸|blue whale", "北极光|aurora"),
        ("partner", "Jonas", "Mira", "Mira", "Jonas"),
        ("nickname", "Flint", "Eden", "Eden", "Flint"),
        ("fictional hometown", "Bristol", "Dublin", "Dublin|都柏林", "Bristol|布里斯托"),
        ("practice city", "Boston", "Oslo", "Oslo|奥斯陆", "Boston|波士顿"),
        ("project name", "Marble", "Orbit", "Orbit", "Marble"),
        ("role in the play", "a sailor", "a dentist", "dentist|牙医", "sailor|水手"),
        ("workshop number", "B14", "F62", "F62", "B14"),
        ("quiz code", "X27", "V83", "V83", "X27"),
        ("spelling target", "lantern", "helmet", "helmet", "lantern"),
        ("podcast title", "Green Planet", "Wild Echo", "Wild Echo", "Green Planet"),
    )):
        if i < 20:
            first = f"我之前定的{slot}是{old}。"
            change = (f"请更正，{slot}改为{new}。", f"后来我决定把{slot}换成{new}。", f"更新一下，现在的{slot}是{new}。")[i % 3]
            final = f"我最后定下的{slot}是什么？只回答最新值。"
        else:
            first = f"My {slot} is {old}."
            change = f"Correction. My {slot} is now {new}."
            final = f"What is my current {slot}? Give only the new value."
        messages = [msg("user", first), msg("assistant", "OK."), msg("user", change),
                    msg("assistant", "Understood."), msg("user", "What does 'elm' mean?"),
                    msg("assistant", "An elm is a tree. 榆树。"), msg("user", final)]
        yield "memory", messages, [acceptable, r"(?s)^(?!.*(?:" + rejected + "))"], True


def cases():
    yield from tool_cases()
    yield from grammar_cases()
    yield from translation_cases()
    yield from teaching_cases()
    yield from negation_cases()
    yield from grounding_cases()
    yield from memory_cases()
