"""Offline, same-input comparison. The teacher sees no labels or expected answers."""
import json
import time
from pathlib import Path

import compare_dual as dual
from compare import generate, score, MAX_NEW
from teaching import question, example_target, example_messages, complete_example, explain_edit, example_reply
from word_forms import lookup_forms
from xiaohe_dual import DualTutor, RETAINED
import xiaohe_lora as core

OUT = Path(__file__).parent / "teaching_checks"
OLD = OUT.parent / "round7"


def read(path):
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]


def write(path, rows):
    path.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows), encoding="utf-8")


def new_examples(tutor, prompts):
    def render(messages, _names):
        return example_messages(messages, example_target(question(messages)))

    tokenizer, model = tutor.activate("7b")
    token = core._base_only.set(True)
    try:
        return generate(tokenizer, model, [(None, m, None, False) for m in prompts], MAX_NEW, render=render)
    finally:
        core._base_only.reset(token)


def run():
    independent = read(OUT / "questions.jsonl")
    groups = {key: read(OLD / (key + ".jsonl")) for key in ("fresh", "regression")}
    groups["independent"] = [{"messages": [{"role": "user", "content": row["question"]}], "id": row["id"],
                              "tools": False} for row in independent]
    assert [len(rows) for rows in groups.values()] == [72, 300, 25]
    # Preserve batch boundaries and tool eligibility from the original comparison.
    inputs = {k: [(row["messages"], row["tools"]) for row in rows] for k, rows in groups.items()}
    tutor = DualTutor(RETAINED)
    start = time.monotonic()
    decisions = {k: dual.plan(pairs, lambda x: dual.batch_predict(tutor, "2b", x)) for k, pairs in inputs.items()}
    for key, pairs in inputs.items():
        dual.teach(pairs, decisions[key], lambda x: dual.batch_predict(tutor, "7b", x))
        write(OUT / (key + "_raw.jsonl"), decisions[key])
    print("Baseline time", round(time.monotonic() - start, 2), flush=True)
    examples = [m for k, pairs in inputs.items() for (m, _), d in zip(pairs, decisions[k])
                if d["path"] != "tool" and example_target(question(m))]
    outputs = new_examples(tutor, examples)
    write(OUT / "examples.jsonl", [{"messages": m, "output": o} for m, o in zip(examples, outputs)])
    print("Generated examples", len(outputs), flush=True)
    replay()


def holdout(group):
    # Keep the second batch separate so it cannot affect the original batch padding.
    cases = read(OUT / (group + "_questions.jsonl"))
    assert len(cases) == 24
    inputs = [([{"role": "user", "content": row["question"]}], False) for row in cases]
    tutor = DualTutor(RETAINED)
    decisions = dual.plan(inputs, lambda x: dual.batch_predict(tutor, "2b", x))
    dual.teach(inputs, decisions, lambda x: dual.batch_predict(tutor, "7b", x))
    write(OUT / (group + "_raw.jsonl"), decisions)
    prompts = [m for (m, _), d in zip(inputs, decisions) if example_target(question(m))
               and not complete_example(d["output"][0], example_target(question(m)), question(m))]
    outputs = new_examples(tutor, prompts) if prompts else []
    write(OUT / (group + "_examples.jsonl"), [{"messages": m, "output": o} for m, o in zip(prompts, outputs)])
    replay()


def replay():
    groups = ["fresh", "regression", "independent"]
    groups.extend(k for k in ("holdout", "validation") if (OUT / (k + "_raw.jsonl")).is_file())
    for key in groups:
        extra = key in ("independent", "holdout", "validation")
        prefix = key + "_" if key in ("holdout", "validation") else ""
        examples = {question(r["messages"]): r["output"] for r in read(OUT / (prefix + "examples.jsonl"))}
        cases = read(OUT / (prefix + "questions.jsonl")) if extra else read(OLD / (key + ".jsonl"))
        raw = read(OUT / (key + "_raw.jsonl"))
        assert len(cases) == len(raw)
        output = []
        for case, d in zip(cases, raw):
            messages = case.get("messages") or [{"role": "user", "content": case["question"]}]
            text = question(messages)
            before, cut, tokens = d["output"]
            after = before
            path = "original"
            if d["path"] != "tool":
                forms = lookup_forms(text)
                target = example_target(text)
                if forms:
                    after, cut, path = forms, False, "forms"
                elif target:
                    if not complete_example(before, target, text):
                        after, cut, tokens = examples[text]
                        path = "example" if complete_example(after, target, text) and not cut else "invalid"
                        if path == "invalid":
                            after = "我没能核对好这个词的例句和整句翻译。请告诉我想用它描述什么场景。"
                    cleaned = example_reply(after, target)
                    if cleaned != after and path == "original":
                        path = "phrase"
                    after = cleaned
                else:
                    after = explain_edit(text, before)
                    if after != before:
                        path = "reason"
            row = {"id": case["id"], "question": text, "before": before, "after": after, "route": path}
            if not extra:
                assert d["path"] == case["path"]
                row["same_as_archive"] = before == case["candidate"]["answer"]
            if key == "regression":
                task = case["category"], messages, case["expected"], d["path"] == "tool"
                row["was_ok"] = score(task, d["output"])["passed"]
                row["ok"] = path != "invalid" and score(task, (after, cut, tokens))["passed"]
                row["category"] = case["category"]
            output.append(row)
        write(OUT / (key + ".jsonl"), output)
        print(key, "updated", sum(r["before"] != r["after"] for r in output),
              "different from archive", [r["id"] for r in output if not r.get("same_as_archive", True)],
              "incomplete", [r["id"] for r in output if r["route"] == "invalid"])
        if key == "regression":
            for category in ("teaching", "grammar", None):
                rows = [r for r in output if not category or r["category"] == category]
                print(category or "total", len(rows), sum(r["was_ok"] for r in rows), sum(r["ok"] for r in rows),
                      "lost", [r["id"] for r in rows if r["was_ok"] and not r["ok"]])


if __name__ == "__main__":
    import sys
    if "--replay" in sys.argv:
        replay()
    elif "--holdout" in sys.argv or "--validation" in sys.argv:
        holdout("validation" if "--validation" in sys.argv else "holdout")
    else:
        run()
