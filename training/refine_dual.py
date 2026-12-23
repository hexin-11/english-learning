"""One offline continuation of the teaching adapter. The selector remains frozen."""
from collections import Counter
import argparse
import json
import random
import re

from examples import prompt, SIGNATURES
from experiment import fingerprint, save_report
import expanded_data as data
import xiaohe_7b as large
from xiaohe_dual import SMALL, OUT as PRIOR, REFINED as ADAPTER, core

OUT = data.ROOT / "round6"


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def teacher_only(records):
    # Keep original task and evidence, but match the teacher's tool-free prompt.
    for messages, answer in records:
        if not answer.lstrip().startswith(("{", "[")):
            assert messages[0]["role"] == "system"
            yield prompt(messages[1:], []), answer


def audit(*, verify_weights=True):
    import refine_grammar, refine_grounding
    from check_tools_7b import CASES
    old, val, main, fresh, hashes = large.frozen_data()
    locked = read(PRIOR / "comparison.json")["inputs"]
    if any(locked[k] != value for k, value in hashes.items()):
        raise ValueError("Dataset changed since the fifth round")
    if verify_weights and (fingerprint(large.ADAPTER) != locked["large"] or fingerprint(SMALL) != locked["small"]):
        raise ValueError("Mismatch with the fifth round")
    blocked = {data.key(data.question(m)) for m, _ in old + val}
    blocked.update(data.key(data.question(m)) for _, m, _, _ in main + fresh)
    blocked.update(data.key(case[0]) for case in CASES)
    grammar = list(refine_grammar.examples())
    grounded = list(refine_grounding.examples())
    seen, added = set(), []
    for topic, messages, answer, enabled in grammar + grounded:
        if enabled or not answer.strip() or answer.lstrip().startswith(("{", "[")):
            raise ValueError("Only text completions by the teacher are allowed")
        roles = [m["role"] for m in messages]
        if roles == ["user", "assistant", "tool"]:
            if not core.parse_call(messages[1]["content"], SIGNATURES):
                raise ValueError("Invalid simulated call")
            json.loads(messages[2]["content"])
        elif roles != ["user"]:
            raise ValueError(roles)
        key = data.key(data.question(messages))
        identity = tuple((m["role"], data.key(m["content"])) for m in messages)
        if not key or key in blocked or identity in seen:
            raise ValueError("Duplicate input: " + data.question(messages))
        seen.add(identity)
        added.append((prompt(messages, []), answer))
    # Check English sentences separately so that changing only the instruction
    # cannot turn a test item into a training example.
    corpus = "\n".join(data.key(m["content"]) for _, ms, _, _ in grammar + grounded for m in ms)
    corpus += "\n" + "\n".join(data.key(a) for _, a in added)
    for _, messages, expected, _ in fresh:
        if any(data.key(s) in corpus for s in (data.question(messages).splitlines()[-1], expected["sentence"])):
            raise ValueError("Repeated grammar sentence")
    for cat, messages, expected, _ in main:
        if cat == "grammar":
            target = re.compile(expected[0], re.I)
            for _, ms, answer, _ in grammar:
                if target.search(answer):
                    raise ValueError("Repeated grammar correction: " + answer)
    # Replay diverse dialogue, vocabulary, translation and grammar without
    # supervision on selecting tools or highly repetitive single-record lookups.
    rng = random.Random(606)
    text = [(m, y) for m, y in teacher_only(old[:1500]) if m[-1]["role"] == "user"]
    replay = rng.sample(text, 264) + rng.sample(list(teacher_only(old[1500:])), 112)
    train = added + replay
    teacher_val = list(teacher_only(val))
    meta = dict(source=locked, initial_adapter_sha256=locked["large"], selector_sha256=locked["small"],
                data_sha256=data.digest(train), validation_sha256=data.digest(val),
                teacher_validation_sha256=data.digest(teacher_val), teacher_validation_examples=len(teacher_val),
                new_grammar=len(grammar), new_grounding=len(grounded), replay=len(replay),
                grammar_topics=dict(Counter(row[0] for row in grammar)),
                tool_types=dict(Counter(json.loads(row[1][-2]["content"])["name"] for row in grounded)),
                optimizer="AdamW, reset", gradient_checkpointing=True)
    return train, val, teacher_val, meta


def train():
    import torch
    import bitsandbytes
    rows, val, teacher_val, meta = audit()
    OUT.mkdir(exist_ok=True)
    (OUT / "train.jsonl").write_bytes(data.serialize(rows))
    tokenizer, model = large.load(training=True)
    core.restore(model, large.ADAPTER)
    meta["bitsandbytes"] = bitsandbytes.__version__
    initial = fingerprint(large.ADAPTER)
    encoded = core.prepare(tokenizer, rows)
    for measure in (lambda r: len(r[0]), lambda r: sum(t != -100 for t in r[1])):
        batch = sorted(encoded, key=measure, reverse=True)[:core.BATCH_SIZE]
        value = core.loss(tokenizer, model, batch)
        value.backward()
        if not all(p.grad is not None and torch.isfinite(p.grad).all() for p in core.parameters(model).values()):
            raise RuntimeError("Missing or invalid gradients")
        core.log("Gradient check", measure(batch[0]), "tokens, peak bytes", torch.cuda.max_memory_allocated())
        model.zero_grad(set_to_none=True)
        del value
    torch.cuda.empty_cache()
    prepared_val = core.prepare(tokenizer, teacher_val)
    meta["initial_teacher_loss"] = core.validation_loss(tokenizer, model, prepared_val)
    result = core.train(tokenizer, model, training=rows, validation=val, directory=ADAPTER, epochs=1,
                        lr=0.000075, report=OUT / "training.json", metadata=meta)
    result["initial_adapter_validation_loss"] = result.pop("base_validation_loss")
    result["final_teacher_loss"] = core.validation_loss(tokenizer, model, prepared_val)
    result["candidate_sha256"] = fingerprint(ADAPTER)
    if initial != fingerprint(large.ADAPTER) or initial == result["candidate_sha256"] or fingerprint(SMALL) != meta["selector_sha256"]:
        raise RuntimeError("Unexpected checkpoint change")
    save_report(OUT / "training.json", result)
    print("Saved", result["candidate_sha256"], "teacher validation", result["initial_teacher_loss"],
          result["final_teacher_loss"], flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("train", "audit"))
    if parser.parse_args().mode == "train":
        train()
    else:
        print(audit()[-1])
