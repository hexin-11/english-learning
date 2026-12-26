"""Run with the voice environment. No downloads, microphone, or GPU required."""
import base64
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import numpy as np
import torch
from qwen_tts import VoiceClonePromptItem

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import qwen_voice as voice


class PromptTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.cache = Path(temp.name)
        location = patch.object(voice, "CACHE", self.cache)
        location.start()
        self.addCleanup(location.stop)

    def test_reject_bad_inputs(self):
        for data in (None, "", "x" * 192001, "!" * 192000, "a" * 640004):
            with self.assertRaises(ValueError):
                voice.audio_bytes(data)
        for key in ("../file", "A" * 64, None, "0" * 63, "0" * 65):
            with self.assertRaises(ValueError):
                voice.prompt_path(key)
        service = voice.VoiceService()
        for text in ("   ", "not\none line", "a" * 281, 10):
            with self.assertRaises(ValueError):
                service.speak("0" * 64, text)
        with self.assertRaises(voice.MissingPrompt):
            service.speak("0" * 64, "Hello")
        with self.assertRaisesRegex(ValueError, "silent"):
            service.prepare("A" * 192000)

    def test_cache_round_trip(self):
        audio = base64.b64encode(np.tile(np.array([500, -500], dtype="<i2"), 36000)).decode()
        item = VoiceClonePromptItem(
            ref_code=torch.arange(48).view(3, 16), ref_spk_embedding=torch.ones(16),
            ref_text="我喜欢英语。", x_vector_only_mode=False, icl_mode=True,
        )
        with patch.object(voice, "transcribe", return_value=item.ref_text) as asr, \
                patch.object(voice.VoiceService, "synthesizer") as model:
            model.return_value.create_voice_clone_prompt.return_value = [item]
            result = voice.VoiceService().prepare(audio)
            self.assertEqual(voice.VoiceService().prepare(audio), result)
            asr.assert_called_once()
            model.assert_called_once()
            kwargs = model.return_value.create_voice_clone_prompt.call_args.kwargs
            self.assertFalse(kwargs["x_vector_only_mode"])
            self.assertEqual(kwargs["ref_text"], item.ref_text)
        path = voice.prompt_path(result["voiceId"])
        self.assertEqual(list(self.cache.iterdir()), [path])
        prompt = voice.load_prompt(path)
        self.assertTrue(prompt.icl_mode)
        self.assertTrue(torch.equal(prompt.ref_code, item.ref_code))
        self.assertTrue(torch.equal(prompt.ref_spk_embedding, item.ref_spk_embedding))
        self.assertEqual(prompt.ref_text, item.ref_text)
        path.write_bytes(b"corrupt")
        with self.assertRaises(voice.MissingPrompt):
            voice.load_prompt(path)

    def test_sampling_depends_only_on_voice_and_normalized_text(self):
        service = voice.VoiceService()
        first, second = "a" * 64, "b" * 64

        def generate(**kwargs):
            self.assertEqual(kwargs["temperature"], 0.9)
            self.assertEqual(kwargs["subtalker_temperature"], 0.9)
            return [torch.rand(3200).numpy()], voice.RATE

        with patch.object(voice, "load_prompt"), patch.object(service, "synthesizer") as model, \
                patch.object(torch.cuda, "device_count", return_value=0), \
                patch.object(torch.cuda, "manual_seed_all"):
            model.return_value.generate_voice_clone.side_effect = generate
            state = torch.get_rng_state()
            original = service.speak(first, "  Good   morning ")
            self.assertEqual(model.return_value.generate_voice_clone.call_args.kwargs["text"],
                             "Good morning.")
            self.assertNotEqual(service.speak(first, "Good evening."), original)
            self.assertNotEqual(service.speak(second, "Good morning."), original)
            self.assertEqual(service.speak(first, "Good morning."), original)
            self.assertTrue(torch.equal(state, torch.get_rng_state()))


if __name__ == "__main__":
    unittest.main()
