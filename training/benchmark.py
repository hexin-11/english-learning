"""Synthetic development cases and a separate final test set."""
import json
import re
from examples import SIGNATURES, call, compact


def development_cases():
    for question, expected in [
        ("我已经掌握了多少词汇？", call("get_learning_overview")),
        ("我的课表里都有哪些课？", call("list_lessons")),
        ("只查询第29课的内容。", call("get_lesson_detail", lesson="29")),
        ("哪个课程有 passenger 这个词？", call("search_course", query="passenger")),
        ("帮我查 lightning 的音标", call("lookup_dictionary_word", word="lightning")),
        ("能不能用我的错题给我出一份测验？", call("get_review_material")),
        ("找出8个要复习的单词", call("get_review_material", limit=8)),
        ("Search my courses for hot chocolate.", call("search_course", query="hot chocolate")),
        ("Look up suitcase.", call("lookup_dictionary_word", word="suitcase")),
        ("Don't edit my lessons. List them.", call("list_lessons")),
        ("请总结第41课", call("get_lesson_detail", lesson="41")),
        ("Do I have words to review?", call("get_review_material")),
    ]:
        yield "tool", [{"role": "user", "content": question}], json.loads(expected), True
    for kind, question, expected, allow_tools in [
        ("teaching", "He have a sister. 这句话哪里有错？", ["he has a sister"], True),
        ("teaching", "I can to cook. 帮我改错", ["i can cook"], True),
        ("teaching", "说一个包含 because 的例句，再告诉我中文意思", ["because", "因为"], False),
        ("teaching", "翻译成英文，我昨天去了学校。", ["i went to school yesterday"], False),
        ("teaching", "怎么说我同意你的看法？", ["i agree with you"], True),
        ("negation", "别打开第17课，也不要修改它。", [], True),
        ("negation", "不要查询词典，只用 sunny 造句。", ["sunny"], True),
        ("negation", "不用找我的错词，只解释名词是什么。", ["名词"], True),
    ]:
        yield kind, [{"role": "user", "content": question}], expected, allow_tools
    yield "grounding", [
        {"role": "user", "content": "哪些课出现过 kitchen？"},
        {"role": "assistant", "content": call("search_course", query="kitchen")},
        {"role": "tool", "content": compact({"matches": [{"lesson": "63", "english": "kitchen", "chinese": "厨房"}]})},
    ], ["63", "kitchen"], True


def test_cases():
    """Written after freezing the final dataset and optimizer configuration."""
    for question, expected in [
        ("能说一下目前的学习进展吗？", call("get_learning_overview")),
        ("把可用的课程都列给我看看。", call("list_lessons")),
        ("第52课的内容能帮我概括一下吗？", call("get_lesson_detail", lesson="52")),
        ("在教材里找一下 greenhouse 这个词。", call("search_course", query="greenhouse")),
        ("请用英汉词典查一下 waterfall", call("lookup_dictionary_word", word="waterfall")),
        ("考考我拼写错误的那些词", call("get_review_material")),
        ("列出9个待复习单词。", call("get_review_material", limit=9)),
        ("Find train tickets in my lessons.", call("search_course", query="train tickets")),
        ("Look up playground.", call("lookup_dictionary_word", word="playground")),
        ("Show my current learning progress.", call("get_learning_overview")),
    ]:
        yield "tool", [{"role": "user", "content": question}], json.loads(expected), True
    for kind, question, expected, allow_tools in [
        ("teaching", "请改正 She have a camera.", ["she has a camera"], True),
        ("teaching", "I can to sing. 这么说行不行？", ["i can sing"], True),
        ("teaching", "用 unless 写个英语例句，加上中文解释", ["unless", "除非"], False),
        ("teaching", "请把我昨天去了动物园翻译成英文。", ["i went to the zoo yesterday"], False),
        ("teaching", "你能告诉我英语怎么说我喜欢看书吗？", ["i like reading"], True),
        ("teaching", "I has a brother. 请改错。", ["i have a brother"], True),
        ("negation", "不要查第39课的内容，暂时也别改。", [], True),
        ("negation", "不用查字典，直接用 happy 造句。", ["happy"], True),
        ("negation", "先不看错题，解释一下什么是介词。", ["介词"], True),
        ("negation", "Do not look up my courses.", [], True),
    ]:
        yield kind, [{"role": "user", "content": question}], expected, allow_tools
    yield "grounding", [
        {"role": "user", "content": "我的哪一课提到了 fog？"},
        {"role": "assistant", "content": call("search_course", query="fog")},
        {"role": "tool", "content": compact({"matches": [{"lesson": "47", "english": "fog", "chinese": "雾"}]})},
    ], ["47", "fog"], False
    yield "grounding", [
        {"role": "user", "content": "查下我课程里的 grape。"},
        {"role": "assistant", "content": call("search_course", query="grape")},
        {"role": "tool", "content": compact({"matches": [{"lesson": "83", "english": "grape", "chinese": "葡萄"}]})},
    ], ["83", "grape"], False


def matches(observed, expected):
    # Match English words, not the tail of another word such as "he" in "she".
    return all(re.search(r"(?<![a-z0-9])" + re.escape(x) + r"(?![a-z0-9])", observed.lower())
               for x in expected)


def benchmark(infer, cases=test_cases):
    report = {}
    for kind, messages, expected, allow_tools in cases():
        group = report.setdefault(kind, {"passed": 0, "total": 0, "cases": []})
        result = infer({"id": 1, "messages": messages, "maxTokens": 80,
                        "tools": [{"name": k} for k in SIGNATURES] if allow_tools else []})
        observed = result.get("error") or result["reply"]
        if result.get("toolCalls"):
            tool = result["toolCalls"][0]
            observed = {"name": tool["name"], "args": tool["args"]}
        if kind == "tool":
            ok = observed == expected
        else:
            ok = bool(result.get("reply")) and matches(observed, expected)
        group["passed"] += int(ok)
        group["total"] += 1
        group["cases"].append({"question": messages[0]["content"], "expected": expected, "observed": observed, "pass": ok})
    return report
