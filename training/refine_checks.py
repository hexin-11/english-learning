"""Independent synthetic checks for answers after a read-only tool call."""
import re

if __package__:
    from .examples import call, compact
else:
    from examples import call, compact


_LESSONS = [
    ("课表里有哪些课？只列出全部课名。",
     ["陶艺初体验", "Beneath the Pier", "口语练习 Night Shift"]),
    ("把每门课的标题都写出来，只要标题。",
     ["The Brass Key", "山谷来信", "寻路 Map Skills", "Quiet Neighbors"]),
    ("请列全课程名称，别附上其他内容。",
     ["Beyond the Dunes", "周末修车铺", "书信 Dear Editor", "In the Greenhouse", "雨中观鸟"]),
    ("我只想看完整的课名清单，每门课都要。",
     ["河畔集市", "Spare Parts", "追光 Northern Lights", "木工入门", "A Narrow Bridge", "海岛电台"]),
]

_REVIEWS = [
    ("复习清单中哪些词拼错过？只给英文单词。", "剧院后台", [
        ("curtain", "幕布", True, "mastered"),
        ("ticket", "票", False, "review"),
        ("stage", "舞台", False, "unmastered"),
    ]),
    ("只列出有拼写错误记录的英文单词。", "蔬菜园", [
        ("cabbage", "卷心菜", True, "review"),
        ("spinach", "菠菜", True, "unmastered"),
        ("carrot", "胡萝卜", False, "review"),
        ("peas", "豌豆", False, "unmastered"),
    ]),
    ("请把单词拼写错题里的英文词全部列出来，别加释义。", "野外测绘", [
        ("compass", "指南针", True, "review"),
        ("altitude", "海拔", True, "mastered"),
        ("terrain", "地形", True, "unmastered"),
        ("slope", "斜坡", False, "review"),
        ("ridge", "山脊", False, "unmastered"),
    ]),
    ("拼写练习中写错过哪些单词？只要英文。", "缝纫工坊", [
        ("scissors", "剪刀", True, "mastered"),
        ("needle", "针", True, "mastered"),
        ("fabric", "布料", False, "review"),
        ("thread", "线", False, "review"),
        ("button", "纽扣", False, "unmastered"),
    ]),
]

_COUNTS = [
    ("课程总数是多少？只给数字。", "lessons", (37, 812, 326, 54, 68)),
    ("已掌握多少个词？只回答数字。", "mastered", (22, 467, 193, 46, 77)),
    ("待复习的单词有几个？只写数字。", "review", (31, 584, 258, 83, 59)),
    ("收藏总数是多少？只要数字。", "favorites", (19, 341, 127, 26, 42)),
]


def _item(question, name, result, answers):
    messages = [
        {"role": "user", "content": question},
        {"role": "assistant", "content": call(name)},
        {"role": "tool", "content": compact(result)},
    ]
    if name == "get_learning_overview":
        patterns = [rf"\A\D*{answers[0]}\D*\Z"]
    else:
        # Require every fact, allowing any order, whitespace and list separators.
        terms = [re.escape(a).replace(r"\ ", r"\s+") for a in answers]
        patterns = [rf"(?<![a-z]){term}(?![a-z])" for term in terms]
        # Only the supplied titles or selected words may appear as list entries.
        patterns.append(r"\A(?:[^\w]|\d|" + "|".join(terms) + r")+\Z")
    return ("grounding", messages, patterns, False), "、".join(answers)


def _items():
    for question, titles in _LESSONS:
        lessons = [{"number": i, "title": title} for i, title in enumerate(titles, 1)]
        yield _item(question, "list_lessons", {"lessons": lessons}, titles)

    for index, (question, title, rows) in enumerate(_REVIEWS, 1):
        lesson_id = f"lesson-{index + 60}"
        words = [
            {"id": f"{lesson_id}:{i}", "english": word, "ipa": "", "chinese": meaning,
             "lessonId": lesson_id, "lessonTitle": title, "spellingMistake": mistake, "status": status}
            for i, (word, meaning, mistake, status) in enumerate(rows)
        ]
        answers = [w["english"] for w in words if w["spellingMistake"]]
        summary = {
            "spellingWordMistakes": len(answers), "spellingSentenceMistakes": 0,
            "reviewWords": sum(w["status"] == "review" for w in words),
            "masteredWords": sum(w["status"] == "mastered" for w in words),
        }
        result = {"ok": True, "summary": summary, "priorityWords": words,
                  "sentenceMistakes": [], "dictionaryFavorites": []}
        yield _item(question, "get_review_material", result, answers)

    for question, field, values in _COUNTS:
        counts = dict(zip(("lessons", "words", "mastered", "review", "favorites"), values))
        result = {"ok": True, **counts, "recentLessons": [], "currentPage": "home", "signedIn": False}
        yield _item(question, "get_learning_overview", result, [str(counts[field])])


def cases():
    return [case for case, _ in _items()]


def references():
    return [answer for _, answer in _items()]
