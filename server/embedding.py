"""Offline, CPU-only sentence embeddings. Keep GPU memory free for the tutor."""
import json
import sys

import torch
from transformers import AutoModel, AutoTokenizer

MODEL = "sentence-transformers/paraphrase-multilingual-mpnet-base-v2"
torch.set_num_threads(min(4, torch.get_num_threads()))
tokenizer = AutoTokenizer.from_pretrained(MODEL, local_files_only=True)
model = AutoModel.from_pretrained(MODEL, local_files_only=True).eval()


@torch.inference_mode()
def encode(texts):
    encoded = tokenizer(texts, padding=True, truncation=True, max_length=128, return_tensors="pt")
    hidden = model(**encoded).last_hidden_state
    mask = encoded["attention_mask"].unsqueeze(-1)
    pooled = (hidden * mask).sum(1) / mask.sum(1).clamp_min(1)
    return torch.nn.functional.normalize(pooled, dim=1).tolist()


for line in sys.stdin:
    request = json.loads(line)
    try:
        response = {"model": MODEL, "data": encode(request["texts"])}
    except Exception:
        response = {"error": "EMBEDDING_FAILED"}
    print(json.dumps({"id": request["id"], **response}, allow_nan=False), flush=True)
