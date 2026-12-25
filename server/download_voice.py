"""Install pinned Qwen speech weights outside the website, with SHA-256 checks."""
import hashlib
from pathlib import Path

from huggingface_hub import snapshot_download

MODELS = {
    "Qwen3-ASR-0.6B": (
        "5eb144179a02acc5e5ba31e748d22b0cf3e303b0",
        {"model.safetensors": "79d6cbd4c98c7bbffe9db2edac07f56cd6637d0d5944b27f6c2b8353840323ea"},
    ),
    "Qwen3-TTS-12Hz-1.7B-Base": (
        "fd4b254389122332181a7c3db7f27e918eec64e3",
        {
            "model.safetensors": "38fc7fc51c5e776e840414b6fd443962e9411b9654888fd7913e4da643cb857c",
            "speech_tokenizer/model.safetensors": "836b7b357f5ea43e889936a3709af68dfe3751881acefe4ecf0dbd30ba571258",
        },
    ),
}


def install():
    for name, (revision, weights) in MODELS.items():
        path = Path.home() / ".xiaohe" / "models" / name
        snapshot_download(
            repo_id="Qwen/" + name, revision=revision, local_dir=path,
            allow_patterns=["*.json", "*.txt", "*.safetensors"],
        )
        for filename, expected in weights.items():
            with (path / filename).open("rb") as f:
                if hashlib.file_digest(f, "sha256").hexdigest() != expected:
                    raise RuntimeError(f"Invalid weights: {name}/{filename}")
        print(f"{name} verified")


if __name__ == "__main__":
    install()
