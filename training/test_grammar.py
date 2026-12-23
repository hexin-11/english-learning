"""Round-three checks. No GPU required."""
from collections import Counter
import hashlib
import json
import unittest

import expanded_data as data
import grammar_experiment as exp
from grammar_data import grammar_pairs, split
from grammar_holdout import cases


class GrammarTests(unittest.TestCase):
    def test_corrections(self):
        pairs = list(grammar_pairs())
        self.assertEqual(len(pairs), 1150)
        self.assertEqual(len(set(data.key(p[1]) for p in pairs)), len(pairs))
        self.assertEqual(len(set(data.key(p[2]) for p in pairs)), len(pairs))
        for topic, wrong, right, rule in pairs:
            self.assertNotEqual(wrong, right)
            self.assertTrue(rule.endswith("。"))
            self.assertIn(right[-1], ".?")
            self.assertEqual(wrong[-1], right[-1])
            if topic == "auxiliary":
                self.assertIn("助动词", rule)
                self.assertNotIn("情态动词", rule)
            if topic == "progressive":
                self.assertIn("现在分词", rule)
            if topic == "participle":
                self.assertIn("过去分词", rule)

    def test_preserved_targets(self):
        first, val = data.data_splits()
        replay, validation, extra = split()
        self.assertEqual(val, validation)
        self.assertEqual([r[1] for r in first], [r[1] for r in replay[:1500]])
        self.assertEqual(sum(r != s for r, s in zip(first, replay)), 120)
        self.assertEqual(extra["already_correct"], 92)
        self.assertEqual(len(replay), 2742)

    def test_fresh_topics(self):
        examples = list(cases())
        self.assertEqual(len(examples), 72)
        self.assertEqual(set(Counter((e["topic"], tools) for _, _, e, tools in examples).values()), {4})
        for _, m, e, _ in examples:
            original = data.question(m).splitlines()[-1].split()
            corrected = e["sentence"].split()
            self.assertEqual(len(original), len(corrected))
            self.assertEqual(sum(a != b for a, b in zip(original, corrected)), 1)
            self.assertTrue(e["reason"])

    def test_phrases(self):
        self.assertFalse(exp.phrase_hit("She likes tea.", "He likes tea."))
        self.assertTrue(exp.phrase_hit("建议写 I’m tired. 这样就可以了。", "I am tired."))
        self.assertFalse(exp.phrase_hit("I have an apple.", "I have a apple."))
        self.assertEqual(Counter(exp.blind_order(i)[0] for i in range(1, 73)), {"baseline": 36, "candidate": 36})

    @unittest.skipUnless((exp.OUT / "training.json").exists(), "local training record not present")
    def test_frozen_splits(self):
        train, _, _, _, meta = exp.audit()
        log = json.loads((exp.OUT / "training.json").read_text(encoding="utf8"))
        self.assertEqual(log["examples"], len(train))
        self.assertEqual(len(log["epochs"]), 1)
        for name, value in meta.items():
            self.assertEqual(log[name], value)
        if (exp.OUT / "train.jsonl").exists():
            digest = hashlib.sha256((exp.OUT / "train.jsonl").read_bytes()).hexdigest()
            self.assertEqual(digest, meta["data_sha256"])


if __name__ == "__main__":
    unittest.main()
