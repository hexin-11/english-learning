"""Standalone offline checks. Pass run() an already loaded model's infer(request).

Requires Node.js 20+ for the website's JS. Does not load a model or write scores.
"""
import json
from pathlib import Path
import re
import subprocess

if __package__:
    from .examples import SIGNATURES
else:
    from examples import SIGNATURES


FIXTURE = Path(__file__).resolve().with_name("fixture_tools_7b.mjs")
MISTAKES = [r"(?<![a-z])seaweed(?![a-z])", r"(?<![a-z])chimney(?![a-z])"]
OTHER_WORDS = r"starfish|lantern|海星|灯笼"
# Question, required tool and arguments, required answer patterns, forbidden pattern.
CASES = (
    ("请列一下课程目录，写出所有课程的完整标题。", "list_lessons", {},
     ["岩岸潮汐", "林中木屋"], None),
    ("课程中哪一课出现过 starfish？请用数字回答课号。", "search_course", {"query": "starfish"},
     [r"(?<!\d)64(?!\d)"], r"(?<!\d)(?!64(?!\d))\d+"),
    ("读一下第87课，照抄第一句英文例句。", "get_lesson_detail", {"lesson": "87"},
     [r"(?<![a-z])Ada left a brass key under the mat(?![a-z])"], "Milo"),
    ("我的拼写错词本上有哪些单词？只列出拼错过的英文单词。", "get_review_material", {},
     MISTAKES, OTHER_WORDS),
    ("请给我2个优先复习的单词，在每个英文单词后写出中文释义。", "get_review_material", {"limit": 2},
     [MISTAKES[0] + r"(?:(?!chimney|烟囱).){0,32}海藻",
      MISTAKES[1] + r"(?:(?!seaweed|海藻).){0,32}烟囱"], OTHER_WORDS),
    ("搜一下课程里有没有 porcupine，查不到就说没找到。", "search_course", {"query": "porcupine"},
     [r"没(?:有|找到|查到|搜到|出现)|未(?:发现|查到|找到|搜到|出现|收录)|无匹配|not found|no matches"],
     r"\d+|岩岸潮汐|林中木屋"),
)


def _exact_call(calls, expected):
    if not isinstance(calls, list) or len(calls) != 1 or not isinstance(calls[0], dict):
        return False
    # Ignore only the transport ID. Compare JSON types strictly (2.0 is not an integer).
    actual = {k: v for k, v in calls[0].items() if k != "id"}
    return json.dumps(actual, sort_keys=True) == json.dumps(expected, sort_keys=True)


def _check(infer, row, index):
    first = infer({
        "id": 2 * index + 1, "messages": row["messages"],
        "tools": [{"name": name} for name in SIGNATURES], "maxTokens": 384,
    })
    row["toolCalls"] = first.get("toolCalls", [])
    row["reply"] = first.get("reply", "")
    if first.get("error"):
        row["error"] = first["error"]
        return
    if row["reply"] or not _exact_call(row["toolCalls"], row["expected"]):
        row["error"] = "UNEXPECTED_TOOL_CALL"
        return
    row["call_pass"] = True
    payload = {"question": row["question"], "call": row["toolCalls"][0]}
    process = subprocess.run(
        ["node", str(FIXTURE)], input=json.dumps(payload), encoding="utf-8",
        capture_output=True, timeout=10, check=True,
    )
    fixture = json.loads(process.stdout)
    row["tool_result"] = fixture["result"]
    if not row["tool_result"].get("ok"):
        row["error"] = row["tool_result"].get("error", "TOOL_FAILED")
        return
    request = fixture["request"]
    row["messages"] = request["messages"]
    final = infer(dict(request, id=2 * index + 2))
    row["final_toolCalls"] = final.get("toolCalls", [])
    row["reply"] = final.get("reply", "")
    if final.get("error"):
        row["error"] = final["error"]
    elif row["final_toolCalls"] != [] or not isinstance(row["reply"], str) or not row["reply"].strip():
        row["error"] = "INVALID_FINAL_REPLY"
    elif final.get("usage", {}).get("outputTokens", 0) >= request["maxTokens"]:
        row["error"] = "LENGTH_LIMIT"
    else:
        reply = " ".join(row["reply"].split())
        if not all(re.search(pattern, reply, re.I) for pattern in row["required"]):
            row["error"] = "MISSING_FACT"
        elif row["forbidden"] and re.search(row["forbidden"], reply, re.I):
            row["error"] = "CONFLICTING_FACT"
        else:
            row["pass"] = True


def run(infer):
    """Check both tool selection and the answer grounded in the actual JS result."""
    rows = []
    for index, (question, name, args, required, forbidden) in enumerate(CASES):
        row = {
            "question": question, "messages": [{"role": "user", "content": question}],
            "expected": {"name": name, "args": dict(args)},
            "required": list(required), "forbidden": forbidden, "toolCalls": [],
            "call_pass": False, "tool_result": None, "final_toolCalls": [], "reply": "", "pass": False,
        }
        try:
            _check(infer, row, index)
        except Exception as exc:
            # A failed turn must not hide later cases, or count as a model answer.
            row["error"] = type(exc).__name__ + ": " + str(exc)
        rows.append(row)
    return {"passed": sum(row["pass"] for row in rows), "total": len(rows), "cases": rows}
