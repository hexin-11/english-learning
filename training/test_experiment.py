"""No model load or GPU needed to check the expanded dataset and grading."""
import json
import unittest
from collections import Counter

import expanded_data as data
from compare import score, summarize
from examples import SIGNATURES, call
from xiaohe_lora import parse_call


class ExperimentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.train, cls.validation = data.data_splits()
        cls.tests = data.audit(cls.train, cls.validation)

    def test_separate_questions(self):
        self.assertEqual((len(self.train), len(self.validation), len(self.tests)), (1500, 80, 300))
        prompts = [data.question(m) for m, _ in self.train + self.validation]
        prompts.extend(data.question(m) for _, m, _, _ in self.tests)
        self.assertEqual(len({data.key(q) for q in prompts}), len(prompts))
        self.assertEqual(data.key("What's my score?"), data.key("本次提问\nWhat is my score?"))
        self.assertEqual(Counter(case[0] for case in self.tests), {
            "tool": 90, "grammar": 54, "translation": 40, "teaching": 30,
            "negation": 26, "grounding": 30, "memory": 30,
        })

    def test_actions(self):
        for messages, target in self.train + self.validation:
            if target.startswith("{"):
                self.assertIsNotNone(parse_call(target, SIGNATURES), target)
            for i, m in enumerate(messages):
                if m["role"] == "tool":
                    self.assertEqual(messages[i - 1]["role"], "assistant")
                    self.assertIsNotNone(parse_call(messages[i - 1]["content"], SIGNATURES))
                    json.loads(m["content"])
        for case in self.tests:
            if case[0] == "tool":
                target = json.dumps(case[2])
                self.assertTrue(score(case, (target, False, 10))["passed"])
                self.assertFalse(score(case, (target[:-1], False, 10))["passed"])

    def test_scoring_boundaries(self):
        expected = call("get_review_material", limit=7)
        case = ("tool", [], json.loads(expected), True)
        wrong = call("get_review_material", limit=8)
        self.assertEqual(score(case, (wrong, False, 8))["issues"], ["wrong_arguments"])
        case = ("translation", [], [r"she (?:is|was)", r"reading"], False)
        self.assertTrue(score(case, ("She was reading.", False, 5))["passed"])
        for answer, cut in [
            ("", False), ("She is singing.", False), ("She is reading.", True),
            ("She is reading. " * 3, False), (call("search_course", query="She is reading."), False)
        ]:
            self.assertFalse(score(case, (answer, cut, 5))["passed"])

    def test_paired_totals(self):
        rows = [{"category": "memory", "baseline": {"passed": a}, "candidate": {"passed": b}}
                for a, b in [(True, True), (False, True), (False, True), (True, False)]]
        result = summarize(rows, ["baseline", "candidate"])["all"]
        self.assertEqual(result, dict(count=4, baseline=2, candidate=3,
                                      improved=2, regressed=1, delta_pp=25))


if __name__ == "__main__":
    unittest.main()
