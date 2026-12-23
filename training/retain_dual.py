"""A single anchored replay epoch for the teacher. No gradients on selector or test items."""
import argparse
import math
import random
import re
import time
from collections import Counter, defaultdict

from examples import prompt
from experiment import fingerprint, save_report
import refine_dual as sixth
from refine_dual import ADAPTER as START, OUT as PRIOR, SMALL, core, data, large, read, teacher_only
from xiaohe_dual import RETAINED as ADAPTER

OUT = data.ROOT / "round7"
STEPS, SEED, MAX_LR, ANCHOR = 400, 707, 0.000035, 0.006


def old_replay(old, rng):
    from grammar_data import extra_training
    # Preserve earlier instruction-following and memory tasks and broad tutoring.
    groups = []
    for section, count in [(old[:318], 100), (old[318:678], 96), (old[678:1360], 150)]:
        pool = [(m, a) for m, a in teacher_only(section) if m[-1]["role"] == "user"]
        groups.extend(rng.sample(pool, count))
    groups.extend(teacher_only(old[1360:1500]))
    evidence = [(m, a) for m, a in teacher_only(old[:1360]) if m[-1]["role"] == "tool"]
    groups.extend(rng.sample(evidence, 496 - len(groups)))
    by_topic = defaultdict(list)
    for label, pair in extra_training():
        by_topic[label].append(pair)
    # Review each grammar family, with extra coverage of plural and participle forms.
    quota = dict(agreement=36, auxiliary=24, article=34, plural=68, progressive=34, past=28,
                 be=35, already_correct=18, participle=49, modal=22)
    for topic, n in quota.items():
        groups.extend(teacher_only(rng.sample(by_topic[topic], n)))
    assert len(groups) == 844
    return groups


def check_novelty(focus, old, recent, val, main, fresh):
    from refine_checks import cases
    from check_tools_7b import CASES
    seen = {data.key(data.question(m)) for m, _ in old + recent + val}
    blocked = {data.key(data.question(m)) for _, m, _, _ in main + fresh + cases()}
    blocked.update(data.key(c[0]) for c in CASES)
    if seen.intersection(blocked):
        raise ValueError("Prior examples overlap evaluation inputs")
    result = []
    for topic, messages, target, allowed in focus:
        assert not allowed and [x["role"] for x in messages] == ["user"]
        assert target.strip() and not target.lstrip().startswith(("{", "["))
        key = data.key(data.question(messages))
        if not key or key in seen or key in blocked:
            raise ValueError("Duplicate input: " + data.question(messages))
        seen.add(key)
        result.append((prompt(messages, []), target))
    corpus = "\n".join(data.key(data.question(m)) + "\n" + data.key(a) for m, a in result)
    for _, messages, expected, _ in fresh:
        for text in (data.question(messages).splitlines()[-1], expected["sentence"]):
            if data.key(text) in corpus:
                raise ValueError("Repeated grammar sentence")
    for category, messages, expected, _ in main:
        if category == "grammar":
            pattern = re.compile(expected[0], re.I)
            if any(pattern.search(a) for _, a in result):
                raise ValueError("Repeated correction")
    return result


def mix(legacy, recent, new, rng):
    # With batch size four, keep two old tasks and at least one recent example
    # in every update. Shuffle only within the strata and each minibatch.
    assert core.BATCH_SIZE == 4 and len(legacy) >= 2 * STEPS and len(recent) >= STEPS
    rng.shuffle(legacy)
    rng.shuffle(recent)
    other = new + legacy[2 * STEPS:] + recent[STEPS:]
    assert len(other) == STEPS
    rng.shuffle(other)
    train = []
    for i in range(STEPS):
        batch = legacy[2*i:2*i+2] + [recent[i], other[i]]
        rng.shuffle(batch)
        train.extend(batch)
    return train


def audit(*, verify_weights=True):
    import retain_actions, retain_grammar
    rng = random.Random(SEED)
    old, val, main, fresh, _ = large.frozen_data()
    prior, _, teacher_val, info = sixth.audit(verify_weights=verify_weights)
    log = read(PRIOR / "training.json")
    if any(log[key] != val for key, val in info.items()):
        raise ValueError("Round-six data or selector changed")
    if verify_weights and fingerprint(START) != log["candidate_sha256"]:
        raise ValueError("Incorrect starting teacher")
    legacy = old_replay(old, rng)
    focus = list(retain_actions.examples()) + list(retain_grammar.examples())
    new = check_novelty(focus, old, prior, val, main, fresh)
    n_recent = STEPS * core.BATCH_SIZE - len(legacy) - len(new)
    boundary = info["new_grammar"]
    recent = rng.sample(prior[:boundary], n_recent - 200)
    recent += rng.sample(prior[boundary:boundary+info["new_grounding"]], 200)
    train = mix(legacy, recent, new, rng)
    if len({data.key(data.question(m)) for m, a in train}) != len(train):
        raise ValueError("Duplicate training prompt")
    meta = dict(data_sha256=data.digest(train), validation_sha256=data.digest(val),
                teacher_validation_sha256=data.digest(teacher_val), teacher_validation_examples=len(teacher_val),
                initial_adapter_sha256=log["candidate_sha256"], selector_sha256=log["selector_sha256"],
                source_data_sha256=info["data_sha256"], pre_r6_replay=len(legacy), r6_replay=len(recent),
                r6_grounding=200, r6_grammar=n_recent-200, new_examples=len(new),
                new_topics=dict(Counter(t for t, *_ in focus)), seed=SEED, batch_size=core.BATCH_SIZE,
                optimizer="AdamW (fresh state)", max_learning_rate=MAX_LR, anchor_coefficient=ANCHOR,
                schedule="20-step warmup, cosine decay to 15%", gradient_checkpointing=True)
    return train, val, teacher_val, meta


def learning_rate(step):
    if step <= 20:
        return MAX_LR * step / 20
    phase = (step - 20) / (STEPS - 20)
    return MAX_LR * (0.15 + 0.425 * (1 + math.cos(math.pi * phase)))


def train():
    import bitsandbytes
    import torch
    rows, val, teacher_val, meta = audit()
    OUT.mkdir(exist_ok=True)
    (OUT / "train.jsonl").write_bytes(data.serialize(rows))
    tokenizer, model = large.load(training=True)
    core.restore(model, START)
    params = list(core.parameters(model).values())
    anchor = [p.detach().clone() for p in params]
    optimizer = torch.optim.AdamW(params, lr=MAX_LR)
    encoded = core.prepare(tokenizer, rows)
    full, teacher = core.prepare(tokenizer, val), core.prepare(tokenizer, teacher_val)
    report = {**core.config(model), **meta, "bitsandbytes": bitsandbytes.__version__, "examples": len(rows),
              "validation_examples": len(val), "trainable_parameters": sum(p.numel() for p in params),
              "initial_teacher_loss": core.validation_loss(tokenizer, model, teacher),
              "initial_adapter_validation_loss": core.validation_loss(tokenizer, model, full)}
    core.log("Initial validation", report["initial_teacher_loss"], report["initial_adapter_validation_loss"])
    start = time.monotonic()
    total = 0.
    for step, batch in enumerate(core.batches(encoded), 1):
        optimizer.param_groups[0]["lr"] = learning_rate(step)
        optimizer.zero_grad(set_to_none=True)
        ce = core.loss(tokenizer, model, batch)
        # Penalize moving away from the actual round-six LoRA parameters,
        # not from zero. The quantized base is immutable.
        shift = torch.stack([(p-a).square().sum() for p, a in zip(params, anchor)]).sum()
        (ce + ANCHOR * shift).backward()
        if step == 1 and any(p.grad is None for p in params):
            raise RuntimeError("Missing gradients")
        torch.nn.utils.clip_grad_norm_(params, 1.0, error_if_nonfinite=True)
        optimizer.step()
        total += ce.item()
        if step % 20 == 0:
            core.log("step", step, "mean CE", round(total / step, 4), "L2", round(shift.sqrt().item(), 3),
                     "seconds", round(time.monotonic()-start, 1))
    assert step == STEPS
    report["epochs"] = [dict(epoch=1, updates=step, mean_batch_loss=round(total / step, 5),
                             validation_loss=core.validation_loss(tokenizer, model, full))]
    report["final_teacher_loss"] = core.validation_loss(tokenizer, model, teacher)
    report["peak_vram_bytes"] = torch.cuda.max_memory_allocated()
    core.save(model, ADAPTER)
    candidate = fingerprint(ADAPTER)
    if (candidate == fingerprint(START) or fingerprint(START) != meta["initial_adapter_sha256"]
            or fingerprint(SMALL) != meta["selector_sha256"]):
        raise RuntimeError("Unexpected checkpoint change")
    report["candidate_sha256"] = candidate
    save_report(OUT / "training.json", report)
    print("Saved", candidate, report["epochs"], report["final_teacher_loss"], flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("train", "audit"))
    if parser.parse_args().mode == "train":
        train()
    else:
        print(audit()[-1])
