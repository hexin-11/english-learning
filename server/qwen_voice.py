"""Private, offline Qwen speech service for tutor-bridge.js (JSON lines)."""

import base64
import contextlib
import gc
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import tempfile

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"

ROOT = Path.home() / ".xiaohe"
ASR = ROOT / "models" / "Qwen3-ASR-0.6B"
TTS = ROOT / "models" / "Qwen3-TTS-12Hz-1.7B-Base"
CACHE = ROOT / "voice-prompts"
RATE = 24000
VERSION = b"qwen3-asr-0.6b+tts-1.7b-12hz-icl-v1\0"


class MissingPrompt(Exception):
    pass


def audio_bytes(encoded):
    if not isinstance(encoded, str) or not 192000 <= len(encoded) <= 640000:
        raise ValueError("invalid audio size")
    raw = base64.b64decode(encoded, validate=True)
    if len(raw) % 2 or not RATE * 6 <= len(raw) <= RATE * 20:
        raise ValueError("expected 3 to 10 seconds of PCM16")
    return raw


def prompt_path(voice_id):
    if not isinstance(voice_id, str) or not re.fullmatch("[a-f0-9]{64}", voice_id):
        raise ValueError("invalid voice id")
    return CACHE / (voice_id + ".safetensors")


def save_prompt(path, item):
    from safetensors.torch import save_file

    tensors = {
        "ref_code": item.ref_code.detach().cpu().contiguous(),
        "ref_spk_embedding": item.ref_spk_embedding.detach().cpu().contiguous(),
    }
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        temp = Path(tmp.name)
    try:
        save_file(tensors, str(temp), metadata={"transcript": item.ref_text})
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)
    # Keep a bounded, rebuildable cache outside the website and cloud sync.
    files = sorted(path.parent.glob("*.safetensors"), key=lambda p: p.stat().st_mtime, reverse=True)
    for old in files[64:]:
        old.unlink(missing_ok=True)


def load_prompt(path):
    if not path.is_file():
        raise MissingPrompt()
    from qwen_tts import VoiceClonePromptItem
    from safetensors import safe_open

    try:
        with safe_open(str(path), framework="pt", device="cpu") as f:
            text = f.metadata()["transcript"]
            if not isinstance(text, str) or not 0 < len(text) <= 600:
                raise ValueError("invalid transcript")
            return VoiceClonePromptItem(
                # Detach from the memory-mapped file so Windows can replace it.
                ref_code=f.get_tensor("ref_code").clone(),
                ref_spk_embedding=f.get_tensor("ref_spk_embedding").clone(),
                x_vector_only_mode=False, icl_mode=True, ref_text=text,
            )
    except Exception as exc:
        # A stale or unreadable prompt can be rebuilt from the browser copy.
        raise MissingPrompt() from exc


def model_options():
    import torch

    if not torch.cuda.is_available():
        raise RuntimeError("CUDA required")
    torch.set_num_threads(min(4, os.cpu_count() or 1))
    dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
    return dict(dtype=dtype, device_map="cuda:0", attn_implementation="sdpa",
                local_files_only=True)


def transcribe(samples):
    from qwen_asr import Qwen3ASRModel
    from scipy.signal import resample_poly

    model = Qwen3ASRModel.from_pretrained(
        str(ASR), max_inference_batch_size=1, max_new_tokens=160, **model_options()
    )
    result = model.transcribe(audio=(resample_poly(samples, 2, 3), 16000))[0]
    text = " ".join(result.text.split())
    if not text or len(text) > 600 or not any(c.isalnum() for c in text):
        raise ValueError("no speech recognized")
    return text


class VoiceService:
    tts = None

    def release(self):
        self.tts = None
        gc.collect()
        if "torch" in sys.modules:
            sys.modules["torch"].cuda.empty_cache()

    def synthesizer(self):
        if self.tts is None:
            from qwen_tts import Qwen3TTSModel

            self.tts = Qwen3TTSModel.from_pretrained(str(TTS), **model_options())
        return self.tts

    def prepare(self, encoded):
        import numpy as np

        raw = audio_bytes(encoded)
        voice_id = hashlib.sha256(VERSION + raw).hexdigest()
        path = prompt_path(voice_id)
        try:
            item = load_prompt(path)
        except MissingPrompt:
            samples = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768
            if np.std(samples) < 0.001:
                raise ValueError("silent reference")
            # The laptop cannot keep both models resident during inference.
            self.release()
            transcript = transcribe(samples)
            self.release()
            item = self.synthesizer().create_voice_clone_prompt(
                ref_audio=(samples, RATE), ref_text=transcript, x_vector_only_mode=False
            )[0]
            save_prompt(path, item)
        return dict(voiceId=voice_id, transcript=item.ref_text)

    def speak(self, voice_id, text):
        import numpy as np
        import torch

        if (not isinstance(text, str) or not 1 <= len(text) <= 280 or
                not text.isprintable() or not re.search("[a-zA-Z]", text)):
            raise ValueError("invalid text")
        item = load_prompt(prompt_path(voice_id))
        item.ref_code = item.ref_code.to("cuda:0")
        item.ref_spk_embedding = item.ref_spk_embedding.to("cuda:0")
        text = " ".join(text.split())
        if text[-1].isalpha():
            text += "."
        # Load before seeding so a cold start does not change the sampled voice.
        tts = self.synthesizer()
        seed = int.from_bytes(hashlib.sha256((voice_id + text).encode()).digest()[:8], "big")
        # The bridge serializes requests. Restore both CPU and CUDA RNG states
        # after each utterance, even when generation fails.
        with torch.random.fork_rng():
            torch.manual_seed(seed)
            waves, rate = tts.generate_voice_clone(
                text=text, language="English", voice_clone_prompt=[item],
                non_streaming_mode=True, max_new_tokens=360,
                temperature=0.9, subtalker_temperature=0.9,
            )
        audio = np.asarray(waves[0], dtype=np.float32).reshape(-1)
        if (rate != RATE or not RATE // 10 <= audio.size <= RATE * 30
                or not np.isfinite(audio).all() or np.std(audio) < 0.001):
            raise ValueError("invalid synthesized speech")
        pcm = np.rint(np.clip(audio, -1, 1) * 32767).astype("<i2")
        return dict(audio=base64.b64encode(pcm.tobytes()).decode("ascii"))

    def handle(self, request):
        action = request["action"]
        if action == "prepare":
            result = self.prepare(request["audio"])
        elif action == "speak":
            result = self.speak(request["voiceId"], request["text"])
        elif action == "check":
            import qwen_asr
            import qwen_tts

            model_options()
            for directory in (ASR, TTS, TTS / "speech_tokenizer"):
                for name in ("config.json", "model.safetensors"):
                    if not (directory / name).is_file():
                        raise FileNotFoundError(name)
            result = dict(ready=True)
        else:
            raise ValueError("unknown action")
        return dict(provider="local-qwen-voice", action=action, **result)


def main():
    service = VoiceService()
    for line in sys.stdin.buffer:
        line_id = None
        # Only protocol messages may reach stdout, including on first import.
        with contextlib.redirect_stdout(sys.stderr):
            try:
                request = json.loads(line)
                line_id = request["id"]
                result = service.handle(request)
            except MissingPrompt:
                result = dict(error="VOICE_NOT_FOUND")
            except Exception as exc:
                # Neither the text nor any audio or speaker data belongs in logs.
                print(type(exc).__name__, file=sys.stderr)
                service.release()
                result = dict(error="UNAVAILABLE")
        print(json.dumps(dict(id=line_id, **result), ensure_ascii=True), flush=True)


if __name__ == "__main__":
    main()
