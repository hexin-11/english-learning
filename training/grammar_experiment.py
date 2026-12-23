"""Continue the 1500-example adapter once and compare offline. Never touch the serving copy."""
from collections import Counter
import argparse
import json
import random
import re

import expanded_data as data
from experiment import CANDIDATE as PREVIOUS, REPORT, fingerprint, save_report
from grammar_data import split, grammar_pairs

NEW = data.ROOT / "checkpoints" / "grammar_r3"
OUT = data.ROOT / "round3"


def audit():
    from grammar_holdout import cases
    train, val, counts = split()
    regression = data.audit(train, val)
    fresh = list(cases())
    previous = json.loads(REPORT.read_text(encoding="utf8"))
    assert data.digest(regression) == json.loads(
        (data.RESULTS / "comparison.json").read_text(encoding="utf8"))["holdout_sha256"]
    assert data.digest(val) == previous["validation_sha256"]
    keys = [data.key(data.question(m)) for m, _ in train + val]
    keys.extend(data.key(data.question(m)) for _, m, _, _ in regression + fresh)
    assert all(keys) and len(keys) == len(set(keys))
    topics = Counter(e["topic"] for _, _, e, _ in fresh)
    assert len(fresh) == 72 and len(topics) == 9 and set(topics.values()) == {8}
    assert len(train) == 1500 + sum(counts.values())
    pairs = list(grammar_pairs())
    for index in (1, 2):
        assert len({data.key(p[index]) for p in pairs}) == len(pairs)
    # Check the actual English examples, independently of surrounding instructions.
    corpus = "\n".join(data.key(data.question(m)) + "\n" + data.key(y) for m, y in train + val)
    for _, messages, expected, _ in fresh:
        for phrase in (data.question(messages).splitlines()[-1], expected["sentence"]):
            if data.key(phrase) in corpus:
                raise ValueError("Seen English sentence: " + phrase)
    for label, messages, criteria, _ in regression:
        if label == "grammar":
            pattern = re.compile(criteria[0], re.I)
            for _, wrong, right, _ in pairs:
                if data.key(wrong) in data.key(data.question(messages)) or pattern.search(right):
                    raise ValueError("Repeated regression example: " + wrong)
    meta = {"data_sha256": data.digest(train), "validation_sha256": data.digest(val),
            "regression_sha256": data.digest(regression), "fresh_sha256": data.digest(fresh),
            "initial_adapter_sha256": previous["candidate_sha256"], "added": dict(counts),
            "replay_examples": 1500, "rephrased_replay": 120}
    print("train, validation, regression, fresh", len(train), len(val), len(regression), len(fresh))
    print(meta, flush=True)
    return train, val, regression, fresh, meta


def train_round():
    train, val, _, _, meta = audit()
    assert fingerprint(PREVIOUS) == meta["initial_adapter_sha256"]
    import xiaohe_lora as lora
    OUT.mkdir(exist_ok=True)
    (OUT / "train.jsonl").write_bytes(data.serialize(train))
    tokenizer, model = lora.load()
    lora.restore(model, PREVIOUS)
    log = lora.train(tokenizer, model, training=train, validation=val, epochs=1, lr=0.00010,
                     directory=NEW, report=OUT / "training.json", metadata=meta)
    log["initial_adapter_validation_loss"] = log.pop("base_validation_loss")
    log["candidate_sha256"] = fingerprint(NEW)
    save_report(OUT / "training.json", log)
    print("Saved", log["candidate_sha256"], flush=True)


def normalized(text):
    text = text.lower().replace("’", "'")
    text = re.sub(r"\b(i'm|we're|they're|you're|he's|she's|it's)\b", lambda m: {
        "i'm": "i am", "we're": "we are", "they're": "they are", "you're": "you are",
        "he's": "he is", "she's": "she is", "it's": "it is"
    }[m.group()], text)
    return " ".join(re.findall(r"[a-z0-9']+", text))


def phrase_hit(text, sentence):
    return " " + normalized(sentence) + " " in " " + normalized(text) + " "


def blind_order(index):
    names = ["baseline", "candidate"]
    random.Random(index * 731 + 401).shuffle(names)
    return names


def save_blind(rows, fresh):
    # Use only the inputs, references and anonymous raw answers to review reasons.
    samples = []
    for row in rows:
        if row["category"] != "grammar":
            continue
        record = {"id": row["id"], "prompt": data.question(row["messages"])}
        if fresh:
            record.update(row["expected"])
        for label, variant in zip("AB", blind_order(row["id"])):
            record[label] = row[variant]["answer"]
        samples.append(record)
    (OUT / ("blind_new.jsonl" if fresh else "blind_old.jsonl")).write_bytes(data.serialize(samples))


def evaluate():
    from compare import BATCH, MAX_NEW, generate, score, summarize
    import xiaohe_lora as lora
    _, _, regression, fresh, meta = audit()
    log = json.loads((OUT / "training.json").read_text(encoding="utf8"))
    assert all(meta[k] == log[k] for k in meta)
    assert fingerprint(PREVIOUS) == meta["initial_adapter_sha256"]
    assert fingerprint(NEW) == log["candidate_sha256"]
    names = {"baseline": PREVIOUS, "candidate": NEW}
    tokenizer, model = lora.load()
    for is_new, questions, filename in [(True, fresh, "fresh.jsonl"), (False, regression, "regression.jsonl")]:
        rows = [{"id": i, "category": c[0], "messages": c[1], "expected": c[2], "tools": c[3]}
                for i, c in enumerate(questions, 1)]
        for name, path in names.items():
            lora.restore(model, path)
            print(filename, name, flush=True)
            answers = generate(tokenizer, model, questions, MAX_NEW)
            for case, row, output in zip(questions, rows, answers):
                if is_new:
                    answer, cut, tokens = output
                    row[name] = {"answer": answer, "tokens": tokens, "truncated": cut,
                                 "sentence_hit": phrase_hit(answer, case[2]["sentence"])}
                else:
                    row[name] = score(case, output)
        (OUT / filename).write_bytes(data.serialize(rows))
        save_blind(rows, is_new)
        if is_new:
            hits = {name: sum(r[name]["sentence_hit"] for r in rows) for name in names}
            print("Fresh target sentences only", hits, flush=True)
    old = [json.loads(line) for line in (data.RESULTS / "answers.jsonl").read_text(encoding="utf8").splitlines()]
    comparison = {
        "batch": BATCH, "max_tokens": MAX_NEW, "decoding": "greedy",
        "baseline_sha256": fingerprint(PREVIOUS), "candidate_sha256": fingerprint(NEW),
        "fresh_sentence_hits": hits, "regression": summarize(rows, names),
        "changed_old_answers_on_rerun": sum(r["baseline"]["answer"] != orig["candidate"]["answer"]
                                             for r, orig in zip(rows, old)),
    }
    save_report(OUT / "comparison.json", comparison)
    print(json.dumps(comparison, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    steps = {"audit": audit, "train": train_round, "evaluate": evaluate}
    parser.add_argument("step", choices=steps)
    steps[parser.parse_args().step]()
