"""Run the frozen 300 + 72 items through actual 2B selection and 7B teaching."""
import argparse
import time

from xiaohe_dual import NAME, OUT, SMALL, DualTutor, core, large, wants_selection
import torch
import expanded_data as data
from check_tools_7b import run as tool_fixtures
from compare import BATCH, MAX_NEW, generate, score, summarize
from compare_7b import load_rows, read_json
from examples import SIGNATURES
from experiment import fingerprint, save_report
from grammar_experiment import phrase_hit


def locked_inputs():
    _, _, main, fresh, hashes = large.frozen_data()
    info = read_json(large.OUT / "comparison.json")
    if info["baseline_sha256"] != fingerprint(SMALL) or info["candidate_sha256"] != fingerprint(large.ADAPTER):
        raise ValueError("Model fingerprint changed")
    if info["batch"] != BATCH or info["max_tokens"] != MAX_NEW:
        raise ValueError("Generation settings changed")
    sets = {}
    for name, cases in (("fresh", fresh), ("regression", main)):
        before = load_rows(large.OUT / (name + ".jsonl"))
        if data.digest(before) != info[name + "_sha256"] or len(before) != len(cases):
            raise ValueError("Baseline record changed")
        if any(tuple(r[k] for k in ("category", "messages", "expected", "tools")) != c
               for r, c in zip(before, cases)):
            raise ValueError("Test inputs changed")
        sets[name] = cases, before
    return sets, {**hashes, "small": info["baseline_sha256"], "large": info["candidate_sha256"]}


def plan(inputs, predict):
    """No access to task labels or answers. Each item has just messages and a tool flag."""
    eligible = [i for i, (messages, allowed) in enumerate(inputs) if wants_selection(messages, allowed)]
    decisions = [{"path": "direct"} for _ in inputs]
    if eligible:
        selected = predict([inputs[i] for i in eligible])
        assert len(selected) == len(eligible)
        for i, raw in zip(eligible, selected):
            answer = raw[0].strip()
            call = core.parse_call(answer, SIGNATURES)
            if call:
                decisions[i] = {"path": "tool", "output": raw}
            else:
                decisions[i] = {"path": "rejected" if answer.startswith(("{", "[", chr(96) * 3)) else "teacher"}
    return decisions


def teach(inputs, decisions, predict):
    todo = [i for i, d in enumerate(decisions) if d["path"] != "tool"]
    if todo:
        answers = predict([(inputs[i][0], False) for i in todo])
        assert len(answers) == len(todo)
        for i, raw in zip(todo, answers):
            decisions[i]["output"] = raw
    return decisions


def batch_predict(tutor, name, items):
    # The generator only consumes messages and tool availability. The selector
    # may finish a draft in batch mode, but no draft is sent to the teacher.
    tokenizer, model = tutor.activate(name)
    return generate(tokenizer, model, [(None, messages, None, enabled) for messages, enabled in items], MAX_NEW)


def record(key, cases, reference, decisions, *, out=OUT, same_selector=False):
    rows, blind = [], []
    for case, old, decision in zip(cases, reference, decisions):
        row = {k: old[k] for k in ("id", "category", "messages", "expected", "tools")}
        if not same_selector:
            row["small"] = old["baseline"]
        elif decision["path"] != old["path"]:
            raise ValueError("Selector route changed")
        row.update(baseline=old["candidate"], path=decision["path"])
        raw = decision["output"]
        answer, cut, count = raw
        if key == "fresh":
            result = {"answer": answer, "truncated": cut, "tokens": count,
                      "sentence_hit": phrase_hit(answer, case[2]["sentence"])}
        else:
            # A 7B JSON response to a tool question is never an authorized selection.
            scoring_case = (case[0], case[1], case[2], decision["path"] == "tool")
            result = score(scoring_case, raw)
        row["candidate"] = result
        if same_selector and decision["path"] == "tool" and result != old["candidate"]:
            raise ValueError("Selector output changed")
        if row["category"] == "grammar":
            review = {"id": row["id"], "prompt": data.question(case[1]), "reply": answer}
            if key == "fresh":
                review.update(case[2])
            blind.append(review)
        rows.append(row)
    assert len(rows) == len(cases)
    (out / (key + ".jsonl")).write_bytes(data.serialize(rows))
    (out / ("blind_" + key + ".jsonl")).write_bytes(data.serialize(blind))
    print("Recorded", key, len(rows), flush=True)
    return rows


def evaluate():
    sets, fingerprints = locked_inputs()
    evaluate_pairs(sets, fingerprints, DualTutor(), OUT)


def evaluate_pairs(sets, fingerprints, tutor, out, *, same_selector=False):
    from collections import Counter
    out.mkdir(exist_ok=True)
    tasks = {key: [(m, enabled) for _, m, _, enabled in cases] for key, (cases, _) in sets.items()}
    start = time.monotonic()
    decisions = {k: plan(items, lambda x: batch_predict(tutor, "2b", x)) for k, items in tasks.items()}
    print("Selection", {k: Counter(d["path"] for d in items) for k, items in decisions.items()}, flush=True)
    selected = time.monotonic()
    results = {}
    for key, (cases, reference) in sets.items():
        teach(tasks[key], decisions[key], lambda x: batch_predict(tutor, "7b", x))
        results[key] = record(key, cases, reference, decisions[key], out=out, same_selector=same_selector)
    end = time.monotonic()
    main, fresh = results["regression"], results["fresh"]
    variants = ("baseline", "candidate") if same_selector else ("small", "baseline", "candidate")
    report = {
        "inputs": fingerprints, "model": NAME, "batch": BATCH, "max_tokens": MAX_NEW,
        "decoding": "greedy", "regression": summarize(main, variants),
        "fresh_sentence_hits": {v: sum(r[v]["sentence_hit"] for r in fresh) for v in variants},
        "routes": {k: dict(Counter(r["path"] for r in rows)) for k, rows in results.items()},
        "outputs": {k: data.digest(rows) for k, rows in results.items()},
        "batch_seconds_including_load": {"selector": round(selected-start, 2), "teacher": round(end-selected, 2)},
        "peak_allocated_bytes": torch.cuda.max_memory_allocated(),
    }
    save_report(out / "comparison.json", report)
    print(report["regression"]["all"], report["fresh_sentence_hits"], flush=True)


def live(out=OUT, teacher=large.ADAPTER):
    out.mkdir(exist_ok=True)
    tutor = DualTutor(teacher)
    measurements = []

    def timed(request):
        start = time.monotonic()
        prior = len(tutor.events)
        result = tutor.infer(request)
        elapsed = time.monotonic() - start
        measurements.append({"id": request["id"], "seconds": round(elapsed, 3),
                             "stages": tutor.events[prior:], "usage": result.get("usage", {})})
        print("request", request["id"], round(elapsed, 2), result.get("error", "ok"), flush=True)
        return result

    tools = tool_fixtures(timed)
    tools["correct_calls"] = sum(row["call_pass"] for row in tools["cases"])
    tools["model"] = NAME
    save_report(out / "tools_dual.json", tools)
    # Warm switch cost, with tools enabled for an ordinary grammar question.
    prompt = "I has a blue suitcase. 这样写对吗？请给完整改句并说明原因。"
    sample = timed({"id": "teaching", "messages": [{"role": "user", "content": prompt}],
                    "tools": [{"name": n} for n in SIGNATURES], "maxTokens": 384})
    save_report(out / "runtime.json", {"measurements": measurements, "sample": {"prompt": prompt, "reply": sample},
                "peak_allocated_bytes": torch.cuda.max_memory_allocated(), "device": torch.cuda.get_device_name()})
    print("Tool cases", tools["correct_calls"], tools["passed"], tools["total"], sample.get("reply", ""))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("evaluate", "live"))
    {"evaluate": evaluate, "live": live}[parser.parse_args().mode]()
