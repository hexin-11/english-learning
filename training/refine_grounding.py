"""Synthetic tool replies for the 7B teacher. Uses no accounts or question banks."""
from random import Random

from examples import call, compact


# Each row supplies a word, its translation and a bilingual sentence for a
# fictional lesson. Use the same vocabulary for different information needs.
CARDS = (
    ("画室里的颜色", "brush", "画笔", "I washed my brush.", "我洗了画笔。"),
    ("微风下的纸鸢", "kite", "风筝", "Our kite flew high.", "我们的风筝飞得很高。"),
    ("果园采摘日", "pear", "梨", "He picked a pear.", "他摘了一个梨。"),
    ("旧书修补课", "glue", "胶水", "Pass me the glue.", "把胶水递给我。"),
    ("湖边野餐记", "basket", "篮子", "The basket is empty.", "篮子空了。"),
    ("山地骑行", "helmet", "头盔", "Always wear a helmet.", "一定要戴头盔。"),
    ("风中的烛光", "candle", "蜡烛", "A candle lit the room.", "一支蜡烛照亮了房间。"),
    ("河谷漫步", "stream", "小溪", "We crossed a stream.", "我们过了一条小溪。"),
    ("家庭音乐会", "flute", "长笛", "Mum plays the flute.", "妈妈会吹长笛。"),
    ("盆栽养护", "soil", "土壤", "Keep the soil moist.", "让土壤保持湿润。"),
    ("雨天送信", "envelope", "信封", "The envelope got wet.", "信封湿了。"),
    ("A Winter Walk", "scarf", "围巾", "I lost my red scarf.", "我弄丢了红围巾。"),
    ("公寓里的绿意", "balcony", "阳台", "We sat on the balcony.", "我们坐在阳台上。"),
    ("门口的访客", "bell", "铃", "Who rang the bell?", "谁按了铃？"),
    ("去海岛度假", "ferry", "渡轮", "The ferry leaves at six.", "渡轮六点出发。"),
    ("烘焙第一课", "flour", "面粉", "Sift the flour twice.", "把面粉筛两遍。"),
    ("The Magic Box", "coin", "硬币", "The coin disappeared.", "硬币消失了。"),
    ("冬夜观星", "planet", "行星", "Can you see that planet?", "你能看到那颗行星吗？"),
    ("制作布偶", "needle", "针", "I need a needle.", "我需要一根针。"),
    ("甜品店的午后", "cream", "奶油", "Would you like some cream?", "你想要点奶油吗？"),
    ("公园里的秋天", "leaf", "树叶", "A leaf fell on my hat.", "一片树叶落在我的帽子上。"),
    ("卧室布置", "pillow", "枕头", "This pillow feels soft.", "这个枕头摸起来很软。"),
    ("竹林探访", "panda", "熊猫", "A panda ate the bamboo.", "一只熊猫吃了竹子。"),
    ("手工陶艺", "clay", "黏土", "Mia shaped the clay.", "米娅给黏土塑了形。"),
)


def sample(question, answer, tool, result, **args):
    return ("grounding", [
        {"role": "user", "content": question},
        {"role": "assistant", "content": call(tool, **args)},
        {"role": "tool", "content": compact(result)},
    ], answer, False)


def catalogues(rng):
    openings = ("准备排个学习计划。", "想核对一下之前导入的课。", "我在整理笔记。", "我刚换了设备。", "我需要一份清单。", "想选今天的内容。", "我想先浏览一下。", "")
    queries = (
        "按顺序写下每节课的完整名称。", "这边能看到哪些课程？只报课名。", "给我整个课程目录的标题。", "请把所有课名逐一列全。",
        "有什么课可以学？写全标题就行。", "把每一课的名字都发来，不需要编号。",
        "列全课号和对应的课程名称。", "我有哪些课？课名和课号都要。", "给我带编号的完整课程表。", "帮我逐项核对课程编号及名称。",
    )
    for i, start in enumerate(openings):
        for j, q in enumerate(queries):
            size = (2, 3, 2, 4, 3, 5, 1, 2)[(i + j) % 8]
            nums = sorted(rng.sample(range(1, 160), size))
            items = [{"number": n, "title": c[0]} for n, c in zip(nums, rng.sample(CARDS, size))]
            labels = [(f"第{x['number']}课" if j >= 6 else "") + f"《{x['title']}》" for x in items]
            yield sample(start + q, "、".join(labels) + "。", "list_lessons", {"lessons": items})
    for q in ("我这里有课吗？有的话列一下名字。", "我刚注册，有哪些课能学？", "能把整份课名清单发给我吗？"):
        yield sample(q, "当前没有可列出的课程。", "list_lessons", {"lessons": []})


def reviews(rng):
    starts = ("我明早要听写。", "准备重做一遍。", "帮我整理拼写练习。", "我在做复习卡。", "查一下之前的拼写记录。", "老师要我核对错题。", "今天先练单词。", "")
    prompts = (
        "以前拼错过哪些单词？只给英文。", "从错词记录里抄出每个英语单词。", "我的拼写错题有哪些？只要英文单词。",
        "帮我列全拼写错误的英文词，不要翻译。", "拼写错词本里的单词都写一遍，只写英文。", "找出拼错的词并写出对应的中文意思。",
        "拿前{}个优先复习词配上中文。", "按优先级写出{}个复习词的英文和意思。", "给我{}个待复习的词，加上中文翻译。",
        "列出最该复习的{}个单词以及各自的词义。", "挑{}个重点词，英文后面标明中文意思。",
    )
    for i, start in enumerate(starts):
        for j, q in enumerate(prompts):
            filtered = j < 6
            count = (2, 3, 2, 1, 3, 2, 4, 2)[(i + j) % 8]
            mistakes = (0, 1, 2, 2, 1, 2, 3, 2)[(i + j * 3) % 8]
            if not filtered:
                mistakes = min(mistakes, count)
            size = min(3, mistakes + (1 if i % 2 or not mistakes else 0)) if filtered else count
            words = []
            for k, (title, en, zh, _, _) in enumerate(rng.sample(CARDS, size)):
                uid = "unit" + str(1 + [t[0] for t in CARDS].index(title))
                words.append(dict(id=uid + ":" + chr(97 + k), english=en, ipa="", chinese=zh, lessonId=uid,
                                  lessonTitle=title, spellingMistake=k < mistakes,
                                  status="review" if k == 0 else "unmastered"))
            summary = dict(spellingWordMistakes=mistakes, spellingSentenceMistakes=0, reviewWords=1, masteredWords=0)
            result = dict(ok=True, summary=summary, priorityWords=words, sentenceMistakes=[], dictionaryFavorites=[])
            items = words[:mistakes] if filtered else words
            if not items:
                answer = "没有查到拼错的单词。"
            elif j < 5:
                answer = ", ".join(w["english"] for w in items)
            else:
                answer = "\n".join(w["english"] + " " + w["chinese"] for w in items)
            args = {} if filtered else {"limit": count}
            yield sample(start + q.format(count), answer, "get_review_material", result, **args)


def lookups(rng):
    numbers = rng.sample(range(1, 160), len(CARDS))
    for i, (title, word, zh, en, cn) in enumerate(CARDS):
        n = numbers[i]
        m = rng.randrange(n + 1, 200)
        entry = dict(english=word, chinese=zh)
        line = dict(english=en, chinese=cn)
        lesson = dict(id=f"unit{i + 1}", number=n, title=title, wordCount=1, sentenceCount=1, noteCount=0,
                      editable=False, words=[dict(english=word, ipa="", chinese=zh)], sentences=[line], notes=[])
        yield sample(f"第{n}课的第一句英文是什么？原样抄给我。", en, "get_lesson_detail",
                     dict(ok=True, lesson=lesson), lesson=str(n))
        if i % 2:
            yield sample(f"《{title}》开头的例句和译文都发给我。", en + "\n" + cn, "get_lesson_detail",
                         dict(ok=True, lesson=lesson), lesson=title)
        else:
            yield sample(f"只列《{title}》的词表和中文。", word + " " + zh, "get_lesson_detail",
                         dict(ok=True, lesson=lesson), lesson=title)
        # Contrast positive and negative lookups of the same term in different catalogues.
        matches = [dict(lesson=str(n), **entry), dict(lesson=str(m if i % 3 == 0 else n), **line)]
        if i % 3 == 0:
            q, a = f"哪几课提到 {word}？全部课号都给我。", f"第{n}课和第{m}课。"
        elif i % 3 == 1:
            q, a = f"我在哪一课见过 {word}？告诉我课号就好。", f"第{n}课。"
        else:
            q, a = f"查一下 {word} 在课文中的原句和课号。", f"第{n}课。{en}"
        yield sample(q, a, "search_course", {"matches": matches}, query=word)
        if i % 2 == 0:
            yield sample(f"教材里有没有 {word} 这个词？请按搜索结果回答。", f"本次课程搜索没有找到 {word}。",
                         "search_course", {"matches": []}, query=word)
        else:
            yield sample(f"课里的 {word} 在第几课？对应的词义是什么？", f"第{n}课。{word} 表示{zh}。",
                         "search_course", {"matches": [matches[0]]}, query=word)
        if i % 6 == 0:
            yield sample(f"帮我查查字典里的 {word}。", "词典暂时不可用，无法核对释义。",
                         "lookup_dictionary_word", {"ok": False, "error": "DICTIONARY_UNAVAILABLE"}, word=word)
        else:
            result = dict(ok=True, word=word, ipa="", chinese="n. " + zh, source="online_dictionary",
                          meanings=[dict(partOfSpeech="noun", definitions=[dict(chinese=zh)])])
            yield sample(f"用词典查 {word}，我只要词性和中文含义。", f"名词，{zh}。", "lookup_dictionary_word",
                         result, word=word)


def statistics(rng):
    prompts = (
        ("lessons", "现在能学几门课？"), ("words", "词库总共有多少词？"), ("mastered", "我已掌握多少个词？"),
        ("review", "还要复习多少词？"), ("favorites", "我的收藏里有多少词？"),
    )
    for start in ("核对数字。", "帮我记个数。", "我写周报要用。", "看下学习统计。", "我想更新进度表。", "查看个人学习概况。"):
        for field, q in prompts:
            overview = dict(ok=True, lessons=rng.randrange(1, 17), words=rng.randrange(200, 400),
                            mastered=rng.randrange(80, 150), review=rng.randrange(32, 70), favorites=rng.randrange(17, 32),
                            recentLessons=[], currentPage="home", signedIn=False)
            yield sample(start + q + "只回答数字。", str(overview[field]), "get_learning_overview", overview)


def examples():
    rng = Random(601)
    return [row for group in (catalogues, reviews, lookups, statistics) for row in group(rng)]
