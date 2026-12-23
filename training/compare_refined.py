"""Compare the two dual tutors with identical input order, selector and decoding."""
import argparse

import compare_dual as trial
from experiment import save_report
from refine_dual import ADAPTER, OUT, PRIOR, read, fingerprint, data


def frozen_fifth():
    original, hashes = trial.locked_inputs()
    prior = read(PRIOR / "comparison.json")
    training = read(OUT / "training.json")
    if (prior["inputs"] != hashes or hashes != training["source"] or
            prior["batch"] != trial.BATCH or prior["max_tokens"] != trial.MAX_NEW or prior["decoding"] != "greedy"):
        raise ValueError("Previous experiment settings differ")
    if training["candidate_sha256"] != fingerprint(ADAPTER):
        raise ValueError("New teacher checkpoint mismatch")
    sets = {}
    for key, (cases, base) in original.items():
        previous = trial.load_rows(PRIOR / (key + ".jsonl"))
        if len(previous) != len(cases) or data.digest(previous) != prior["outputs"][key]:
            raise ValueError("Previous results do not match the saved report")
        for row, old in zip(previous, base):
            if any(row[k] != old[k] for k in ("id", "category", "messages", "expected", "tools")):
                raise ValueError("Question or grading criteria changed")
        sets[key] = cases, previous
    return sets, {**hashes, "teacher_r6": training["candidate_sha256"],
                  "training_r6": training["data_sha256"], "reference": prior["outputs"]}


def evaluate():
    sets, fingerprints = frozen_fifth()
    tutor = trial.DualTutor(ADAPTER)
    trial.evaluate_pairs(sets, fingerprints, tutor, OUT, same_selector=True)
    check_generalization(tutor)


def check_generalization(tutor):
    """After the frozen comparison, evaluate unseen tool responses separately."""
    from refine_checks import cases, references
    questions = list(cases())
    train, val, main, fresh, _ = trial.large.frozen_data()
    latest = trial.load_rows(OUT / "train.jsonl")
    known = {data.key(data.question(m)) for m, _ in train + val + latest}
    known.update(data.key(data.question(m)) for _, m, _, _ in main + fresh)
    known.update(data.key(item["question"]) for item in read(PRIOR / "tools_dual.json")["cases"])
    keys = {data.key(data.question(m)) for _, m, _, _ in questions}
    assert len(keys) == len(questions) == 12 and known.isdisjoint(keys)
    rows = []
    for i, ((category, messages, expected, enabled), ref) in enumerate(zip(questions, references()), 1):
        assert messages[-1]["role"] == "tool" and not enabled
        assert trial.score(questions[i-1], (ref, False, 0))["passed"]
        rows.append(dict(id=i, category=category, messages=messages, expected=expected, reference=ref))
    assert len(rows) == 12
    tokenizer, model = tutor.activate("7b")
    for key, weights in (("candidate", ADAPTER), ("baseline", trial.large.ADAPTER)):
        trial.core.restore(model, weights)
        answers = trial.generate(tokenizer, model, questions, trial.MAX_NEW)
        for row, question, answer in zip(rows, questions, answers):
            row[key] = trial.score(question, answer)
    summary = trial.summarize(rows, ("baseline", "candidate"))["all"]
    save_report(OUT / "supplement.json", {"results": summary, "cases": rows, "inputs": data.digest(questions)})
    print("Additional teacher checks", summary, flush=True)


def check_live(before, current):
    if len(before["cases"]) != len(current["cases"]) or current["total"] != 6:
        raise ValueError("Incorrect number of tool examples")
    for a, b in zip(before["cases"], current["cases"]):
        for field in ("question", "expected", "required", "forbidden", "messages", "toolCalls", "tool_result"):
            if a[field] != b[field]:
                raise ValueError("Changed website inputs or selector: " + field)


def live():
    if read(OUT / "training.json")["candidate_sha256"] != fingerprint(ADAPTER):
        raise ValueError("New teacher checkpoint mismatch")
    trial.live(OUT, ADAPTER)
    check_live(read(PRIOR / "tools_dual.json"), read(OUT / "tools_dual.json"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("evaluate", "live"))
    {"evaluate": evaluate, "live": live}[parser.parse_args().mode]()
