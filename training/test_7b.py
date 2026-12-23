"""Offline checks. No model load, external requests, or GPU needed."""
import unittest
from types import SimpleNamespace

import check_tools_7b as tools
import compare_7b as experiment
from compare import score, summarize
from expanded_data import digest
import xiaohe_7b as big
from xiaohe_7b import core


class BiggerTutor(unittest.TestCase):
    def test_distinct_adapter_and_service(self):
        self.assertEqual(len({big.ADAPTER, experiment.SMALL, core.ADAPTER}), 3)
        model = SimpleNamespace(config=SimpleNamespace(_commit_hash=big.REVISION),
                                tutor_name=big.NAME, tutor_base=big.BASE, tutor_quantization=big.QUANT)
        self.assertEqual(core.config(model)["model"], big.BASE)
        self.assertEqual(core.config(model)["quantization"], "nf4")
        self.assertEqual(core.infer(None, model, {})["model"], big.NAME)
        legacy = SimpleNamespace(config=SimpleNamespace(_commit_hash=core.REVISION))
        self.assertEqual(core.config(legacy)["model"], core.BASE)
        self.assertNotIn("quantization", core.config(legacy))
        self.assertEqual(core.infer(None, legacy, {})["model"], core.MODEL_NAME)

    def test_frozen_benchmark(self):
        training, validation, main, grammar, _ = big.frozen_data()
        self.assertEqual([len(x) for x in (training, validation, main, grammar)], [2742, 80, 300, 72])
        old = experiment.validate_reference("regression", main)
        self.assertEqual(sum(r["candidate"]["passed"] for r in old), 260)
        special = experiment.validate_reference("fresh", grammar)
        self.assertEqual(sum(r["candidate"]["sentence_hit"] for r in special), 64)
        self.assertFalse(set(row[0] for row in tools.CASES).intersection(
            experiment.data.question(m) for _, m, _, _ in main + grammar))

    def test_tool_fixture_rejects_invalid_calls(self):
        compare = tools._exact_call
        expected = {"name": "get_review_material", "args": {"limit": 2}}
        self.assertTrue(compare([dict(expected, id="local-0")], expected))
        self.assertFalse(compare([expected, expected], expected))
        self.assertFalse(compare([dict(expected, args={"limit": 2.0})], expected))
        self.assertFalse(compare([dict(expected, name="delete_lesson")], expected))
        records = tools.run(lambda q: {"toolCalls": [{"name": "delete_lesson", "args": {}}]})
        self.assertEqual(records["passed"], 0)
        self.assertTrue(all(r["tool_result"] is None for r in records["cases"]))

    @unittest.skipUnless((big.OUT / "comparison.json").exists(), "has not run on GPU yet")
    def test_recorded_outputs(self):
        metrics = experiment.read_json(big.OUT / "comparison.json")
        for key in ("fresh", "regression"):
            rows = experiment.load_rows(big.OUT / (key + ".jsonl"))
            previous = experiment.load_rows(experiment.PRIOR / (key + ".jsonl"))
            self.assertEqual(digest(rows), metrics[key + "_sha256"])
            self.assertEqual(len(rows), len(previous))
            for row, old in zip(rows, previous):
                self.assertEqual(row["baseline"], old["candidate"])
                case = tuple(row[k] for k in ("category", "messages", "expected", "tools"))
                self.assertEqual(case, tuple(old[k] for k in ("category", "messages", "expected", "tools")))
                result = row["candidate"]
                if key == "regression":
                    self.assertEqual(score(case, (result["answer"], result["truncated"], result["tokens"])), result)
                else:
                    self.assertEqual(experiment.phrase_hit(result["answer"], case[2]["sentence"]), result["sentence_hit"])
            if key == "regression":
                self.assertEqual(summarize(rows, ("baseline", "candidate")), metrics["regression"])


if __name__ == "__main__":
    unittest.main()
