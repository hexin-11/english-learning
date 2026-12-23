"""Frozen comparison against round six, including its 12 extra evidence questions."""
import argparse

from compare_refined import frozen_fifth, check_live, trial
from experiment import save_report, fingerprint
from refine_checks import cases, references
from retain_dual import ADAPTER, OUT, PRIOR, START, SMALL, data, read


def check_adapters():
    training = read(OUT / "training.json")
    if (training["initial_adapter_sha256"] != fingerprint(START) or
            training["selector_sha256"] != fingerprint(SMALL) or
            training["candidate_sha256"] != fingerprint(ADAPTER)):
        raise ValueError("Adapter mismatch")
    return training


def frozen_sixth():
    original, hashes = frozen_fifth()
    training = check_adapters()
    prior = read(PRIOR / "comparison.json")
    if (prior["inputs"] != hashes or prior["batch"] != trial.BATCH or prior["max_tokens"] != trial.MAX_NEW
            or prior["decoding"] != "greedy" or training["source_data_sha256"] != hashes["training_r6"]):
        raise ValueError("Settings changed")
    sets = {}
    for key, (questions, reference) in original.items():
        old = trial.load_rows(PRIOR / (key + ".jsonl"))
        if len(old) != len(questions) or data.digest(old) != prior["outputs"][key]:
            raise ValueError("Archived results changed")
        for r, ref in zip(old, reference):
            if any(r[k] != ref[k] for k in ("id", "category", "messages", "expected", "tools", "path")):
                raise ValueError("Evaluation input or tool route changed")
        sets[key] = questions, old
    return sets, {**hashes, "teacher_r7": training["candidate_sha256"],
                  "training_r7": training["data_sha256"], "reference": prior["outputs"]}


def supplement(tutor):
    questions = cases()
    before = read(PRIOR / "supplement.json")
    if before["inputs"] != data.digest(questions) or len(questions) != len(before["cases"]) or len(questions) != 12:
        raise ValueError("Supplemental questions changed")
    for item, (category, messages, expected, enabled), ref in zip(before["cases"], questions, references()):
        assert not enabled and (category, messages, expected, ref) == (
            item["category"], item["messages"], item["expected"], item["reference"])
    tokenizer, model = tutor.activate("7b")
    answers = trial.generate(tokenizer, model, questions, trial.MAX_NEW)
    rows = []
    for old, question, answer in zip(before["cases"], questions, answers):
        rows.append({**old, "baseline": old["candidate"], "candidate": trial.score(question, answer)})
    assert len(rows) == 12
    results = trial.summarize(rows, ("baseline", "candidate"))["all"]
    save_report(OUT / "supplement.json", {"results": results, "cases": rows, "inputs": before["inputs"]})
    print("Supplemental checks", results, flush=True)


def evaluate():
    sets, fingerprints = frozen_sixth()
    tutor = trial.DualTutor(ADAPTER)
    trial.evaluate_pairs(sets, fingerprints, tutor, OUT, same_selector=True)
    supplement(tutor)


def live():
    check_adapters()
    trial.live(OUT, ADAPTER)
    check_live(read(PRIOR / "tools_dual.json"), read(OUT / "tools_dual.json"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("evaluate", "live"))
    {"evaluate": evaluate, "live": live}[parser.parse_args().mode]()
