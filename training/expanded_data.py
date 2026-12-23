"""Second experiment. Keep the original generator and old 22 examples reproducible."""
import hashlib
import json
from pathlib import Path
import re
import unicodedata

from examples import SIGNATURES, call, compact, prompt, training_examples, turn, validation_examples

ROOT = Path(__file__).resolve().parent
RESULTS = ROOT / "round2"


def question(messages):
    return next(item["content"] for item in reversed(messages) if item["role"] == "user")


def key(value):
    text = unicodedata.normalize("NFKC", value.split("本次提问\n")[-1]).casefold()
    text = re.sub(r"\bwhat['’]s\b", "what is", text)
    return "".join(c for c in text if c.isalnum())


# The first experiment used the same question with tools on and off. Preserve the
# two conditions but vary the wording of the second request.
VARIANTS = {
    "I has a cat. 对吗？": "老师说 I has a cat. 里有个动词用错了，怎么改？",
    "昨天去公园怎么说？": "我想说我昨天去了公园，要用 went 吗？",
    "She don't like it. 该怎么改": "把 She don't like it. 改成标准书面英语并解释。",
    "解释一下现在进行时": "能用一个读书的例子教我现在进行时吗？",
    "a university 为什么不用 an": "university 明明以 u 开头，为什么前面放 a？",
    "怎么礼貌地要杯水": "在餐厅跟服务员要一杯水，英语怎样说比较客气？",
    "举个 if 条件句的例子": "用明天下雨为条件，写一句 if 句。",
    "帮我用 look forward to 造句": "look forward to 里的 to 后接什么形式？给个例子吧。",
    "不查词典，直接给我一句带有 friendly 的例句": "不用查字典，用 friendly 形容一下新老师。",
    "不用看错题，出一道一般过去时填空题，先别告诉我答案": "这次先不看我的错误记录，出一道 go 的过去式填空让我自己答。",
    "先别删第3课": "第3课我还要用，请保留。",
    "不用创建课程，只教我一句打招呼的话": "只学一句常见的问候语，今天不建新课。",
    "Don't delete my lesson.": "Keep my lesson exactly as it is. No deletions, please.",
}


def expanded_training():
    from action_data import action_examples
    from teaching_data import teaching_examples
    for messages, target in training_examples():
        query = question(messages)
        if query in VARIANTS and "本轮只回答" in messages[0]["content"]:
            messages[1]["content"] = VARIANTS[query]
        yield messages, target
    yield from teaching_examples()
    yield from action_examples()


def expanded_validation():
    """16 previous and 64 additional validation references. Never used for gradient updates."""
    for _, example, _ in validation_examples():
        yield example
    for query, answer in [
        ("统计一下我目前掌握的词数就好。", call("get_learning_overview")),
        ("How far have I got with my studies so far?", call("get_learning_overview")),
        ("我想知道能学哪些课程，给课名就行。", call("list_lessons")),
        ("Could you list my lesson titles without opening one?", call("list_lessons")),
        ("麻烦告诉我第145课的核心内容。", call("get_lesson_detail", lesson="145")),
        ("What do we study in lesson 213?", call("get_lesson_detail", lesson="213")),
        ("请从教材里检索 snowstorm。", call("search_course", query="snowstorm")),
        ("Which of my lessons uses the phrase boarding pass?", call("search_course", query="boarding pass")),
        ("哪节课里能找到职场礼仪？", call("search_course", query="职场礼仪")),
        ("查一下 earphones 的词典释义和读音。", call("lookup_dictionary_word", word="earphones")),
        ("Could you look up paperback in a dictionary?", call("lookup_dictionary_word", word="paperback")),
        ("查英汉词典，看看 take part in 的词义。", call("lookup_dictionary_word", word="take part in")),
        ("给我列出21个该复习的词吧。", call("get_review_material", limit=21)),
        ("准备一轮错拼词小测。", call("get_review_material")),
        ("Show me 14 vocabulary items to revise.", call("get_review_material", limit=14)),
        ("我不想看课程列表，想练以前拼错的单词。", call("get_review_material")),
    ]:
        yield turn(query, answer)
    for i, (source, corrected, note) in enumerate([
        ("He have a headache.", "He has a headache.", "一般现在时，主语 he 是第三人称单数，have 要改为 has。"),
        ("I has a short break.", "I have a short break.", "主语 I 是第一人称单数，用 have。"),
        ("You was too busy.", "You were too busy.", "主语 you 搭配的 be 动词过去式是 were。"),
        ("We can to wait.", "We can wait.", "情态动词 can 后接动词原形，去掉 to。"),
        ("She must to reply.", "She must reply.", "must 后直接用动词原形。"),
        ("They didn't chose it.", "They didn't choose it.", "didn't 后面用动词原形 choose。"),
        ("Does Lily collects stamps?", "Does Lily collect stamps?", "助动词 does 已经体现人称，后面用动词原形。"),
        ("I bought three watch.", "I bought three watches.", "three 后的可数名词 watch 要用复数 watches。"),
        ("It is an long trip.", "It is a long trip.", "long 的首音是辅音，所以用 a。"),
        ("The birds is flying.", "The birds are flying.", "主语 birds 是复数，用 are。"),
        ("She arrived in Friday.", "She arrived on Friday.", "具体到星期几要用 on。"),
        ("They are more taller.", "They are taller.", "taller 已经是比较级，去掉 more。"),
    ]):
        yield turn("帮我检查这句并说明理由。" + source, note + corrected, with_tools=i % 2 == 0)
    for i, (zh, en) in enumerate([
        ("我昨天去邮局了。", "I went to the post office yesterday."),
        ("妹妹正在洗葡萄。", "My younger sister is washing grapes."),
        ("我们错过了末班车。", "We missed the last bus."),
        ("明天能早点到吗？", "Can you arrive early tomorrow?"),
        ("那家书店今天休息。", "That bookstore is closed today."),
        ("他丢了自行车钥匙。", "He lost his bike key."),
        ("今晚会有雪吗？", "Will it snow tonight?"),
        ("我打算坐船去那里。", "I plan to go there by boat."),
        ("我在车站遇见了一个朋友。", "I met a friend at the station."),
        ("你什么时候开始学游泳的？", "When did you start learning to swim?"),
        ("我把围巾忘在家里了。", "I left my scarf at home."),
        ("请在入口处等我。", "Please wait for me at the entrance."),
    ]):
        yield turn("这句话的英文怎么说？" + zh, en, with_tools=i % 2 == 1)
    for i, (q, a) in enumerate([
        ("能举例说明 polite 吗？", "polite 表示有礼貌的。He is polite to everyone. 他对每个人都很有礼貌。"),
        ("什么时候会用到 since？给一个例句。", "since 可以引出起点。I have lived here since 2020. 我从2020年起就住在这里。"),
        ("怎么客气地问能否换个靠窗的座位？", "可以说 Could I switch to a window seat, please?"),
        ("用 delicious 描述一碗汤。", "This soup is delicious. 这碗汤很好喝。"),
        ("用 while 连接洗碗和听歌这两件事。", "I listen to music while I wash the dishes. 我一边洗碗一边听音乐。"),
        ("请解释 take notes 并举例。", "take notes 是做笔记。I take notes in class. 我上课时做笔记。"),
        ("给一个频率副词的例句。", "I often walk to work. 我经常走路上班。often 是频率副词。"),
        ("说一句英语，告诉游客直走。", "Go straight ahead. 请一直往前走。"),
        ("先不要看我的复习记录，只翻译 I need a rest.", "我需要休息一下。"),
        ("不要执行任何操作，也别打开我的词库。", "好的，不打开词库，也不执行其他操作。"),
        ("Do not look anything up. Say good morning in Chinese.", "早上好。"),
        ("别收藏 subway，只用它造句。", "I take the subway to work. 我坐地铁上班。"),
    ]):
        yield turn(q, a, with_tools=i % 3 != 1)
    for i, (term, zh) in enumerate([("railway", "铁路"), ("picnic", "野餐"), ("lemonade", "柠檬水"),
                                   ("postcard", "明信片"), ("mushroom", "蘑菇"), ("rooftop", "屋顶")]):
        number = str(i + 167)
        data = {"matches": [{"lesson": number, "english": term, "chinese": zh}]}
        yield turn("帮我确认教材中 " + term + " 出现在哪一课。", f"第{number}课有 {term}，意思是{zh}。",
                   with_tools=False, context=(call("search_course", query=term), data))
    for topic, old, new in [("听力练习", "周一", "周六"), ("口试模拟", "周二", "周日"), ("绘本阅读", "周四", "周五"),
                            ("拼写测试", "上午", "下午"), ("朗读打卡", "早饭前", "晚饭后"), ("语法复习", "十分钟", "十五分钟")]:
        messages = [{"role": "user", "content": f"{topic}定在{old}。"},
                    {"role": "assistant", "content": "好的。"},
                    {"role": "user", "content": f"{topic}改为{new}。"},
                    {"role": "assistant", "content": "已了解。"},
                    {"role": "user", "content": f"刚才说的{topic}最后是怎么安排的？"}]
        yield prompt(messages, []), f"{topic}改为{new}。"


def serialize(rows):
    return "".join(compact(row) + "\n" for row in rows).encode("utf-8")


def digest(rows):
    return hashlib.sha256(serialize(rows)).hexdigest()


def data_splits():
    train = list(expanded_training())
    val = list(expanded_validation())
    seen = set()
    for rows, size in [(train, 1500), (val, 80)]:
        assert len(rows) == size, (len(rows), size)
        for messages, target in rows:
            q = key(question(messages))
            if not q or q in seen:
                raise ValueError("Overlapping user prompt: " + question(messages))
            seen.add(q)
            assert messages[0]["role"] == "system" and target.strip() and "<|" not in compact(messages)
            if target.startswith("{"):
                assert json.loads(target)["name"] in SIGNATURES
    return train, val


def audit(train, val):
    from benchmark import test_cases, development_cases
    from holdout import cases
    test = list(cases())
    assert len(test) == 300
    seen = {key(question(msg)) for msg, _ in train + val + list(training_examples())}
    legacy = list(test_cases()) + list(development_cases())
    seen.update(key(question(msg)) for _, msg, _, _ in legacy)
    for category, messages, expected, use_tools in test:
        q = key(question(messages))
        if q in seen or not q:
            raise ValueError("Holdout overlap: " + question(messages))
        seen.add(q)
        if category == "tool":
            assert use_tools and expected["name"] in SIGNATURES
        else:
            for pattern in expected:
                re.compile(pattern, re.I)
    return test
