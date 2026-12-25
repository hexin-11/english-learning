"""Match blind grades to exact question/answer pairs, never by a test number alone."""
import json
import random
import statistics
import sys
from pathlib import Path


ROOT = Path(__file__).parent / "teaching_checks"


def rows(name):
    return [json.loads(s) for s in (ROOT / (name + ".jsonl")).read_text(encoding="utf-8").splitlines()]


def read(name):
    return json.loads((ROOT / (name + ".json")).read_text(encoding="utf-8"))


def pair(row, field="reply"):
    return row["question"], row[field]


def prepare():
    existing = {pair(r) for name in ("review_input", "supplement_input") for r in rows(name)}
    items = []
    for group in ("independent", "holdout", "fresh", "regression", "validation"):
        source = {"independent": "questions", "holdout": "holdout_questions",
                  "validation": "validation_questions"}.get(group, "../round7/" + group)
        questions = {q["id"]: q for q in rows(source)}
        for r in rows("validation_initial" if group == "validation" else group):
            if group == "regression" and r["category"] not in {"grammar", "teaching"}:
                continue
            q = questions[r["id"]]
            if group == "regression":
                criterion = ("按用户要求检查例句、词形、翻译和解释的正确性与完整性。允许等义表达。"
                             if r["category"] == "teaching" else "改句和语法理由均须正确。")
            else:
                criterion = q.get("criteria") or q["expected"]["reason"]
            variants = ["after"] if group == "fresh" or r.get("category") == "grammar" else ["before", "after"]
            for field in variants:
                key = pair(r, field)
                if key in existing or (group == "regression" and r["category"] == "grammar"
                                       and r["before"] == r["after"]):
                    continue
                existing.add(key)
                items.append({"question": key[0], "reply": key[1], "criteria": criterion})
    random.Random(6105).shuffle(items)
    return [{"id": i, **r} for i, r in enumerate(items, 1)]


def reviews():
    grades = {}
    for prefix in ("review", "supplement", "final"):
        items = rows(prefix + "_input")
        if prefix == "final":
            assert items == prepare(), "New responses require blind review"
        judges = [read(prefix + "_" + name)["grades"] for name in ("a", "b")]
        assert all(len(j) == len(items) for j in judges)
        for item in items:
            decisions = [j[str(item["id"])] for j in judges]
            assert set(decisions) <= {"C", "S", "R"}
            if decisions[0] != decisions[1]:
                print("Disagreement", prefix, item["id"], decisions)
            grades[pair(item)] = decisions == ["C", "C"]
    return grades


def summary():
    grades = reviews()
    old = read("../round7/judge_a")
    old.update(read("../round7/decisions")["resolutions"])
    main = read("../round7/judge_main")
    fresh = rows("fresh")
    regression = rows("regression")
    assert all(r["same_as_archive"] for r in fresh + regression)
    assert len(fresh) == 72 and len(regression) == 300
    agreement = {q["id"] for q in rows("../round7/fresh") if q["expected"]["topic"] == "agreement"}

    def show(label, group, before, after):
        scores = [(r["id"], before(r), after(r)) for r in group]
        print(label, len(group), "before", sum(b for _, b, _ in scores), "after", sum(a for _, _, a in scores),
              "missed", [i for i, _, ok in scores if not ok], "lost", [i for i, b, a in scores if b and not a])

    for name, cases in [("grammar", fresh), ("agreement", [r for r in fresh if r["id"] in agreement])]:
        show(name, cases, lambda r: old[str(r["id"])] == "C", lambda r: grades[pair(r, "after")])
    for name in ("all", "teaching"):
        cases = [r for r in regression if name == "all" or r["category"] == name]
        show(name, cases, lambda r: r["was_ok"], lambda r: r["ok"])
    base = lambda r: main[str(r["id"])] == "C"
    show("main-grammar", [r for r in regression if r["category"] == "grammar"], base,
         lambda r: base(r) if r["before"] == r["after"] else grades[pair(r, "after")])
    for name, cases in [("independent", rows("independent")), ("holdout initial", rows("holdout_initial")),
                        ("holdout", rows("holdout")), ("validation initial", rows("validation_initial")),
                        ("validation", rows("validation")),
                        ("teaching review", [r for r in regression if r["category"] == "teaching"])]:
        show(name, cases, lambda r: grades[pair(r, "before")], lambda r: grades[pair(r, "after")])
    for fast in (False, True):
        totals = []
        for run in (1, 2, 3):
            trials = [r for r in read("team_timing") if r["optimized"] == fast and r["run"] == run]
            assert len(trials) == 3
            usage = [u for trial in trials for u in trial["usage"]]
            totals.append((len(usage), sum(u["inputTokens"] + u["outputTokens"] for u in usage),
                           round(sum(t["ms"] for t in trials), 2)))
        print("Fast path", fast, "median calls / tokens / ms", *(statistics.median(col) for col in zip(*totals)))


if __name__ == "__main__":
    if "--prepare" in sys.argv:
        result = prepare()
        with (ROOT / "final_input.jsonl").open("x", encoding="utf-8") as file:
            for row in result:
                file.write(json.dumps(row, ensure_ascii=False) + "\n")
        print("New blind items", len(result))
    else:
        summary()
