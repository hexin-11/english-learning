"""Paired, pure-model scoring. No production routing, teaching fixes or browser guardrails."""
from collections import Counter
from contextlib import contextmanager
import json
import re
import time

import torch

import expanded_data as data
from benchmark import matches, test_cases
from examples import SIGNATURES, prompt
import xiaohe_lora as lora


BATCH = 12
MAX_NEW = 112


@contextmanager
def last_logits_only(model):
    # No labels in greedy generation. Project only the next token's hidden
    # state on prefill to avoid the batch x prompt x vocabulary allocation.
    handle = model.lm_head.register_forward_pre_hook(
        lambda module, args: (args[0][:, -1:, :],))
    try:
        yield
    finally:
        handle.remove()


@torch.inference_mode()
def generate(tokenizer, model, cases, limit, *, render=prompt):
    prefixes = [lora.encode(tokenizer, render(messages, SIGNATURES if allowed else []))
                for _, messages, _, allowed in cases]
    order = sorted(range(len(cases)), key=lambda i: len(prefixes[i]))
    results = [None] * len(cases)
    end = model.generation_config.eos_token_id
    stops = set(end if isinstance(end, list) else [end])
    stops.add(tokenizer.pad_token_id)
    start = time.monotonic()
    with last_logits_only(model):
        for offset in range(0, len(order), BATCH):
            group = order[offset:offset+BATCH]
            width = max(len(prefixes[i]) for i in group)
            assert width <= 4096
            ids = torch.tensor([[tokenizer.pad_token_id] * (width - len(prefixes[i])) + prefixes[i]
                                for i in group], dtype=torch.long, device="cuda")
            generated = model.generate(input_ids=ids, attention_mask=ids.ne(tokenizer.pad_token_id).long(),
                                       pad_token_id=tokenizer.pad_token_id, use_cache=True,
                                       max_new_tokens=limit, do_sample=False)[:, width:].tolist()
            for i, row in zip(group, generated):
                stop = next((j for j, token in enumerate(row) if token in stops), len(row))
                text = tokenizer.decode(row[:stop], skip_special_tokens=True).strip()
                results[i] = (text, stop >= limit, stop)
            if offset // BATCH % 5 == 0 or offset + len(group) == len(order):
                lora.log("generated", offset + len(group), "/", len(order),
                         "elapsed", round(time.monotonic() - start, 1), "s")
    return results


def score(case, generated, legacy=False):
    category, messages, expected, tools = case
    answer, truncated, count = generated
    issues = []
    call = lora.parse_call(answer, SIGNATURES if tools else [])
    if not answer:
        issues.append("empty")
    if category == "tool":
        if call != expected:
            issues.append("wrong_arguments" if call and call["name"] == expected["name"] else "wrong_tool")
    else:
        if call or answer.startswith(("{", "[", chr(96) * 3)) or ('"name"' in answer and '"args"' in answer):
            issues.append("unexpected_call")
        if legacy:
            if not matches(answer, expected):
                issues.append("missing_phrase")
        else:
            for i, pattern in enumerate(expected):
                if not re.search(pattern, answer, re.I):
                    issues.append("criterion_" + str(i + 1))
    if not legacy:
        if truncated:
            issues.append("length_limit")
        if re.search(r"(.{8,120})\1\1", answer, re.S):
            issues.append("repetition")
    return {"answer": answer, "passed": not issues, "issues": issues, "tokens": count, "truncated": truncated}


def summarize(rows, variants):
    categories = sorted({record["category"] for record in rows}) + ["all"]
    table = {}
    for group in categories:
        subset = [r for r in rows if group == "all" or r["category"] == group]
        total = len(subset)
        old = [r["baseline"]["passed"] for r in subset]
        new = [r["candidate"]["passed"] for r in subset]
        table[group] = {
            "count": total, **{name: sum(r[name]["passed"] for r in subset) for name in variants},
            "improved": sum(b and not a for a, b in zip(old, new)),
            "regressed": sum(a and not b for a, b in zip(old, new)),
            "delta_pp": round(100 * (sum(new) - sum(old)) / total, 2)
        }
    return table


def compare(tests, baseline, candidate, info):
    from experiment import save_report
    tokenizer, model = lora.load()
    old = list(test_cases())
    variants = {"base": None, "baseline": baseline, "candidate": candidate}
    rows = [{"id": i, "category": c[0], "messages": c[1], "expected": c[2], "tools": c[3]}
            for i, c in enumerate(tests + old, 1)]
    metrics = {}
    for name, directory in variants.items():
        if directory:
            lora.restore(model, directory)
        lora.log("Variant", name)
        outputs = generate(tokenizer, model, tests, MAX_NEW)
        outputs.extend(generate(tokenizer, model, old, 80))
        for i, (case, output) in enumerate(zip(tests + old, outputs)):
            rows[i][name] = score(case, output, legacy=i >= len(tests))
        metrics[name] = dict(Counter(issue for r in rows[:len(tests)] for issue in r[name]["issues"]))
        lora.log(name, "pass", sum(r[name]["passed"] for r in rows[:len(tests)]), "of", len(tests))
        (data.RESULTS / "answers.jsonl").write_bytes(data.serialize(rows))
    summary = {
        "model": info["model"], "model_revision": info["revision"], "train_sha256": info["data_sha256"],
        "holdout_sha256": data.digest(tests), "baseline_sha256": info["baseline_sha256"],
        "candidate_sha256": info["candidate_sha256"], "batch_size": BATCH, "new_token_limit": MAX_NEW,
        "decoding": "greedy", "test": summarize(rows[:len(tests)], variants),
        "issues": metrics, "legacy22": summarize(rows[len(tests):], variants),
    }
    save_report(data.RESULTS / "comparison.json", summary)
    print(json.dumps(summary["test"], indent=2))
