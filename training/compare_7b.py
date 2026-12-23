"""Use the locked 2B outputs and exactly the same examples and scoring for 7B."""
import argparse
import json
import time

import expanded_data as data
from experiment import fingerprint, save_report
from grammar_experiment import OUT as PRIOR, NEW as SMALL, phrase_hit
from xiaohe_7b import ADAPTER, OUT, core, frozen_data, load
from compare import BATCH, MAX_NEW, generate, last_logits_only, score, summarize


def read_json(path):
    return json.loads(path.read_text(encoding="utf8"))


def load_rows(path):
    return [json.loads(line) for line in path.read_text(encoding="utf8").splitlines()]


def validate_reference(key, cases):
    records = load_rows(PRIOR / (key + ".jsonl"))
    if data.digest(records) != read_json(PRIOR / "review.json")[key + "_sha256"]:
        raise ValueError("2B outputs disagree with the archived review")
    if len(records) != len(cases):
        raise ValueError("Case count changed")
    for case, r in zip(cases, records):
        if case != tuple(r[k] for k in ("category", "messages", "expected", "tools")):
            raise ValueError("A question, tool setting, or criterion changed")
        old = r["candidate"]
        if key == "regression" and score(case, (old["answer"], old["truncated"], old["tokens"])) != old:
            raise ValueError("Automatic scoring no longer matches the original")
        if key == "fresh" and phrase_hit(old["answer"], case[2]["sentence"]) != old["sentence_hit"]:
            raise ValueError("Phrase scoring changed")
    return records


def run_set(key, cases, reference, tokenizer, model):
    records, blind = [], []
    start = time.monotonic()
    outputs = generate(tokenizer, model, cases, MAX_NEW)
    elapsed = time.monotonic() - start
    for case, old, output in zip(cases, reference, outputs):
        row = {k: old[k] for k in ("id", "category", "messages", "expected", "tools")}
        row["baseline"] = old["candidate"]
        answer, truncated, tokens = output
        if key == "fresh":
            row["candidate"] = {"answer": answer, "tokens": tokens, "truncated": truncated,
                                "sentence_hit": phrase_hit(answer, case[2]["sentence"])}
        else:
            row["candidate"] = score(case, output)
        if row["category"] == "grammar":
            record = {"id": row["id"], "prompt": data.question(case[1]), "reply": answer}
            if key == "fresh":
                record.update(case[2])
            blind.append(record)
        records.append(row)
    (OUT / (key + ".jsonl")).write_bytes(data.serialize(records))
    (OUT / ("blind_" + key + ".jsonl")).write_bytes(data.serialize(blind))
    print(key, len(records), "in", round(elapsed, 1), "seconds", flush=True)
    return records, round(elapsed, 1)


def verify_tools(tokenizer, model, label):
    from check_tools_7b import run
    with last_logits_only(model):
        results = run(lambda request: core.infer(tokenizer, model, request))
    results["correct_calls"] = sum(c["call_pass"] for c in results["cases"])
    results["model"] = getattr(model, "tutor_name", core.MODEL_NAME)
    results["adapter_sha256"] = fingerprint(SMALL if label == "2b" else ADAPTER)
    save_report(OUT / ("tools_" + label + ".json"), results)
    print(label, "tool calls", results["correct_calls"], "complete", results["passed"], flush=True)


def evaluate():
    _, _, regression, fresh, hashes = frozen_data()
    info = read_json(OUT / "training.json")
    if (any(info[k] != v for k, v in hashes.items()) or info["candidate_sha256"] != fingerprint(ADAPTER)
            or fingerprint(SMALL) != read_json(PRIOR / "comparison.json")["candidate_sha256"]):
        raise ValueError("Unexpected data or adapter")
    refs = {k: validate_reference(k, cases) for k, cases in (("fresh", fresh), ("regression", regression))}
    tokenizer, model = load()
    core.restore(model, ADAPTER)
    grammar_rows, t1 = run_set("fresh", fresh, refs["fresh"], tokenizer, model)
    main_rows, t2 = run_set("regression", regression, refs["regression"], tokenizer, model)
    variants = ("baseline", "candidate")
    report = {
        "batch": BATCH, "max_tokens": MAX_NEW, "decoding": "greedy",
        "baseline_sha256": fingerprint(SMALL), "candidate_sha256": fingerprint(ADAPTER),
        "baseline_source": "round3 candidate (locked raw responses, rescored)",
        "regression": summarize(main_rows, variants),
        "fresh_sentence_hits": {v: sum(r[v]["sentence_hit"] for r in grammar_rows) for v in variants},
        "fresh_sha256": data.digest(grammar_rows), "regression_sha256": data.digest(main_rows),
        "seconds_7b": {"fresh": t1, "regression": t2},
    }
    save_report(OUT / "comparison.json", report)
    print(report["regression"]["all"], report["fresh_sentence_hits"], flush=True)
    verify_tools(tokenizer, model, "7b")


def compare_tools_small():
    OUT.mkdir(exist_ok=True)
    if fingerprint(SMALL) != read_json(PRIOR / "comparison.json")["candidate_sha256"]:
        raise ValueError("Unexpected 2B checkpoint")
    tokenizer, model = core.load()
    core.restore(model, SMALL)
    verify_tools(tokenizer, model, "2b")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    actions = {"evaluate": evaluate, "tools-2b": compare_tools_small}
    parser.add_argument("step", choices=actions)
    actions[parser.parse_args().step]()
