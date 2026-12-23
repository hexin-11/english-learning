"""Local Qwen2-VL 7B text model. One epoch of QLoRA with the round-three data."""
import argparse
import gc
import json

import xiaohe_lora as core
from experiment import fingerprint, save_report
import grammar_experiment as previous


BASE = "Qwen/Qwen2-VL-7B-Instruct"
REVISION = "eed13092ef92e448dd6875b2a00151bd3f7db0ac"
NAME = "Qwen2-VL-7B-Instruct+xiaohe-lora"
ADAPTER = core.ROOT / "checkpoints" / "qwen7b_r4"
OUT = core.ROOT / "round4"
QUANT = {"quantization": "nf4", "double_quant": True, "compute_dtype": "bfloat16"}


def load(training=False):
    from transformers import BitsAndBytesConfig
    import torch
    torch.manual_seed(core.SEED)
    if not (torch.cuda.is_available() and torch.cuda.is_bf16_supported()):
        raise RuntimeError("7B requires BF16 CUDA support and bitsandbytes.")
    quantization = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type=QUANT["quantization"],
                                     bnb_4bit_use_double_quant=QUANT["double_quant"],
                                     bnb_4bit_compute_dtype=torch.bfloat16)
    tokenizer = core.AutoTokenizer.from_pretrained(BASE, revision=REVISION, local_files_only=True)
    model = core.Qwen2VLForConditionalGeneration.from_pretrained(
        BASE, revision=REVISION, local_files_only=True, torch_dtype=torch.bfloat16,
        device_map={"": "cuda:0"}, quantization_config=quantization)
    if model.config._commit_hash != REVISION or not model.is_loaded_in_4bit:
        raise RuntimeError("Unexpected model revision or precision")
    # The local bridge accepts text only. Do not keep the vision encoder on GPU.
    model.visual = None
    gc.collect()
    torch.cuda.empty_cache()
    model.tutor_base, model.tutor_name, model.tutor_quantization = BASE, NAME, QUANT
    model.requires_grad_(False)
    for layer in model.model.layers[-core.LAYERS:]:
        for name in core.TARGETS:
            setattr(layer.self_attn, name, core.LoRA(getattr(layer.self_attn, name)))
    model.eval()
    model.generation_config.do_sample = False
    for attr in ("temperature", "top_p", "top_k"):
        setattr(model.generation_config, attr, None)
    if training:
        # Non-reentrant checkpoints work when inputs to the first adapter are frozen.
        model.model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
        model.model.train()
    core.log("CUDA memory after loading", torch.cuda.mem_get_info())
    return tokenizer, model


def frozen_data():
    train, val, regression, grammar, meta = previous.audit()
    old = json.loads((previous.OUT / "training.json").read_text(encoding="utf8"))
    hashes = {key: meta[key] for key in ("data_sha256", "validation_sha256", "regression_sha256", "fresh_sha256")}
    if any(old[key] != value for key, value in hashes.items()):
        raise ValueError("Data no longer match the previous experiment")
    return train, val, regression, grammar, hashes


def train():
    import bitsandbytes
    import torch
    train_rows, val, _, _, metadata = frozen_data()
    OUT.mkdir(exist_ok=True)
    metadata.update(initialization="7B base, new adapters", bitsandbytes=bitsandbytes.__version__,
                    gradient_checkpointing=True, precision="4-bit frozen linear weights, fp32 adapters")
    tokenizer, model = load(training=True)
    # Check gradients and memory on long samples before the first optimizer update.
    longest = sorted(core.prepare(tokenizer, train_rows), key=lambda item: -len(item[0]))[:core.BATCH_SIZE]
    loss = core.loss(tokenizer, model, longest)
    loss.backward()
    if not all(p.grad is not None and torch.isfinite(p.grad).all() for p in core.parameters(model).values()):
        raise RuntimeError("Missing or invalid gradients")
    if not all(p.grad.abs().max() > 0 for k, p in core.parameters(model).items() if k.endswith(".b")):
        raise RuntimeError("No signal reached an adapter")
    core.log("Long batch", len(longest[0][0]), "tokens, loss", loss.item(),
             "peak memory", torch.cuda.max_memory_allocated(), "free", torch.cuda.mem_get_info())
    model.zero_grad(set_to_none=True)
    del loss, longest
    torch.cuda.empty_cache()
    result = core.train(tokenizer, model, training=train_rows, validation=val, directory=ADAPTER,
                        report=OUT / "training.json", metadata=metadata, epochs=1, lr=0.0001)
    result["candidate_sha256"] = fingerprint(ADAPTER)
    save_report(OUT / "training.json", result)
    print("Trained", result["candidate_sha256"], flush=True)


def serve():
    from compare import last_logits_only
    tokenizer, model = load()
    core.restore(model, ADAPTER)
    with last_logits_only(model):
        core.serve(tokenizer, model)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    actions = {"train": train, "serve": serve}
    parser.add_argument("mode", choices=actions)
    actions[parser.parse_args().mode]()
