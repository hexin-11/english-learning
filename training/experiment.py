"""Run the larger dataset experiment without replacing the live adapter."""
import argparse
import collections
import hashlib
import json
import shutil

import expanded_data as data

SNAPSHOT = data.ROOT / "checkpoints" / "baseline_318"
CANDIDATE = data.ROOT / "checkpoints" / "candidate_1500"
WEIGHTS = "adapter_model.safetensors"
OUT = data.RESULTS
REPORT = OUT / "training.json"


def fingerprint(directory):
    return hashlib.sha256((directory / WEIGHTS).read_bytes()).hexdigest()


def save_report(path, obj):
    path.write_bytes((json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))


def preserve():
    source = data.ROOT / "adapter"
    if not SNAPSHOT.exists():
        SNAPSHOT.mkdir(parents=True)
        for name in (WEIGHTS, "config.json"):
            shutil.copy2(source / name, SNAPSHOT / name)
    if not (SNAPSHOT / "config.json").exists() or not (SNAPSHOT / WEIGHTS).is_file():
        raise ValueError("Missing initial adapter")
    print("Baseline fingerprint", fingerprint(SNAPSHOT), flush=True)


def train():
    import xiaohe_lora as lora
    preserve()
    train_set, val_set = data.data_splits()
    for examples in (train_set, val_set):
        for messages, target in examples:
            if target.startswith("{"):
                assert lora.parse_call(target, data.SIGNATURES), target
            for item in messages:
                if item["role"] == "assistant" and item["content"].startswith("{"):
                    assert lora.parse_call(item["content"], data.SIGNATURES), item
    OUT.mkdir(exist_ok=True)
    tokenizer, model = lora.load()
    # Fresh LoRA initialization on the same base. Do not load the previous
    # adapter until the candidate has been selected on validation data.
    metadata = {
        "data_sha256": data.digest(train_set),
        "validation_sha256": data.digest(val_set),
        "baseline_sha256": fingerprint(SNAPSHOT),
        "initialization": "base",
        "distinct_final_user_questions": len({data.key(data.question(m)) for m, _ in train_set}),
        "tool_targets": dict(collections.Counter(json.loads(target)["name"] for _, target in train_set if target.startswith("{"))),
        "has_tool_result": sum(messages[-1]["role"] == "tool" for messages, _ in train_set),
        "trained_answer_tokens_only": True
    }
    info = lora.train(tokenizer, model, training=train_set, validation=val_set, lr=0.00015,
                      directory=CANDIDATE, report=REPORT, metadata=metadata)
    info["candidate_sha256"] = fingerprint(CANDIDATE)
    lora.restore(model, SNAPSHOT)
    info["baseline_validation_loss"] = lora.validation_loss(tokenizer, model, lora.prepare(tokenizer, val_set))
    save_report(REPORT, info)
    print("Selected epoch", info["best_epoch"], "baseline loss", info["baseline_validation_loss"])


def audit():
    train_set, val_set = data.data_splits()
    tests = data.audit(train_set, val_set)
    print("Disjoint train/validation/test", len(train_set), len(val_set), len(tests))
    print(collections.Counter(group for group, *_ in tests))
    print("Holdout fingerprint", data.digest(tests))
    return train_set, val_set, tests


def export_data():
    splits = audit()
    directory = OUT / "data"
    directory.mkdir(parents=True, exist_ok=True)
    for name, split in zip(("train", "validation", "test"), splits):
        (directory / (name + ".jsonl")).write_bytes(data.serialize(split))


def checked_inputs():
    train_set, val_set, tests = audit()
    info = json.loads(REPORT.read_text(encoding="utf-8"))
    assert data.digest(train_set) == info["data_sha256"]
    assert data.digest(val_set) == info["validation_sha256"]
    assert fingerprint(SNAPSHOT) == info["baseline_sha256"]
    assert fingerprint(CANDIDATE) == info["candidate_sha256"]
    return info, tests


def evaluate():
    info, tests = checked_inputs()
    from compare import compare
    compare(tests, SNAPSHOT, CANDIDATE, info)


def legacy():
    """Repeat the old benchmark through the original one-request inference path."""
    from benchmark import benchmark
    import xiaohe_lora as lora
    info, _ = checked_inputs()
    tokenizer, model = lora.load()
    results = {}
    for name, directory in (("base", None), ("baseline", SNAPSHOT), ("candidate", CANDIDATE)):
        if directory:
            lora.restore(model, directory)
        results[name] = benchmark(lambda request: lora.infer(tokenizer, model, request))
        print(name, sum(group["passed"] for group in results[name].values()), "of 22", flush=True)
    save_report(OUT / "legacy_single.json", {
        "baseline_sha256": info["baseline_sha256"], "candidate_sha256": info["candidate_sha256"],
        "results": results,
    })


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    steps = {"preserve": preserve, "audit": audit, "train": train, "evaluate": evaluate,
             "export": export_data, "legacy": legacy}
    parser.add_argument("step", choices=steps)
    step = parser.parse_args().step
    steps[step]()
