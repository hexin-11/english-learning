"""Audit round six without loading either model."""
from collections import Counter
import unittest

from examples import prompt
from refine_dual import ADAPTER, OUT, PRIOR, audit, core, data, large, read
from refine_checks import cases, references
from compare_dual import load_rows, score, summarize, phrase_hit
from compare_refined import check_live


class RefinedTutor(unittest.TestCase):
    def test_teacher_examples(self):
        rows, val, teaching, meta = audit(verify_weights=False)
        self.assertEqual((len(rows), len(val), len(teaching)), (1173, 80, 54))
        self.assertEqual((meta["new_grammar"], meta["new_grounding"], meta["replay"]), (476, 321, 376))
        self.assertEqual(set(meta["tool_types"]), set(core.SIGNATURES))
        self.assertEqual(len(set(data.key(data.question(m)) for m, _ in rows)), len(rows))
        self.assertNotIn(ADAPTER, (core.ADAPTER, large.ADAPTER))
        for messages, answer in rows + teaching:
            self.assertEqual(messages[0], prompt([], [])[0])
            self.assertFalse(answer.lstrip().startswith(("{", "[")))
        if (OUT / "training.json").exists():
            log = read(OUT / "training.json")
            for field, value in meta.items():
                self.assertEqual(value, log[field])
            self.assertNotEqual(log["initial_adapter_sha256"], log["candidate_sha256"])

    def test_supplement(self):
        extra = list(cases())
        answers = list(references())
        self.assertEqual(len(answers), len(extra))
        self.assertEqual(len(extra), 12)
        for case, ref in zip(extra, answers):
            self.assertFalse(case[3])
            self.assertEqual(case[1][-1]["role"], "tool")
            self.assertTrue(score(case, (ref, False, 0))["passed"])
            self.assertFalse(score(case, ("无回答", False, 0))["passed"])
        if (OUT / "supplement.json").exists():
            results = read(OUT / "supplement.json")
            self.assertEqual(results["inputs"], data.digest(extra))
            for case, row in zip(extra, results["cases"]):
                for v in ("baseline", "candidate"):
                    result = row[v]
                    self.assertEqual(result, score(case, (result["answer"], result["truncated"], result["tokens"])))
            self.assertEqual(results["results"], summarize(results["cases"], ("baseline", "candidate"))["all"])

    @unittest.skipUnless((OUT / "comparison.json").is_file(), "requires recorded sixth round")
    def test_same_inputs_and_scoring(self):
        archive = read(PRIOR / "comparison.json")
        logs = read(OUT / "comparison.json")
        for field in ("model", "batch", "max_tokens", "decoding", "routes"):
            self.assertEqual(archive[field], logs[field])
        for key, n in (("fresh", 72), ("regression", 300)):
            rows = load_rows(OUT / (key + ".jsonl"))
            old = load_rows(PRIOR / (key + ".jsonl"))
            self.assertEqual(len(rows), n)
            self.assertEqual(len(old), n)
            self.assertEqual(data.digest(old), archive["outputs"][key])
            self.assertEqual(data.digest(rows), logs["outputs"][key])
            self.assertEqual(Counter(r["path"] for r in rows), logs["routes"][key])
            for r, prev in zip(rows, old):
                for field in ("id", "category", "messages", "expected", "tools", "path"):
                    self.assertEqual(r[field], prev[field])
                self.assertEqual(r["baseline"], prev["candidate"])
                res = r["candidate"]
                if r["path"] == "tool":
                    self.assertEqual(res, r["baseline"])
                if key == "regression":
                    case = (r["category"], r["messages"], r["expected"], r["path"] == "tool")
                    self.assertEqual(score(case, (res["answer"], res["truncated"], res["tokens"])), res)
                else:
                    self.assertEqual(phrase_hit(res["answer"], r["expected"]["sentence"]), res["sentence_hit"])
            if key == "regression":
                self.assertEqual(summarize(rows, ("baseline", "candidate")), logs[key])

    @unittest.skipUnless((OUT / "tools_dual.json").is_file(), "requires recorded website results")
    def test_same_website_queries(self):
        before, after = [read(path / "tools_dual.json") for path in (PRIOR, OUT)]
        check_live(before, after)
        for results in (before, after):
            self.assertEqual(results["passed"], sum(case["pass"] for case in results["cases"]))
            self.assertEqual(results["correct_calls"], sum(case["call_pass"] for case in results["cases"]))


if __name__ == "__main__":
    unittest.main()
