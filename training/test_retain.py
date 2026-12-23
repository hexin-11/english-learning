"""Reproduce the data mix and the paired analysis on CPU."""
import itertools
import unittest
from collections import Counter

from compare_dual import load_rows, score, summarize, phrase_hit
from compare_refined import check_live
from refine_checks import cases, references
from report_retained import track, trajectory, LABEL, load_reviews
from retain_dual import ADAPTER, START, PRIOR, OUT, SMALL, MAX_LR, STEPS, core, data, large, read
from retain_dual import audit, learning_rate, sixth


class RetentionTests(unittest.TestCase):
    def test_mixed_epoch(self):
        rows, val, teacher_val, meta = audit(verify_weights=False)
        self.assertEqual(len({ADAPTER, START, SMALL, large.ADAPTER, core.ADAPTER}), 5)
        self.assertEqual((len(rows), len(val), len(teacher_val)), (1600, 80, 54))
        self.assertEqual((meta["pre_r6_replay"], meta["r6_replay"], meta["new_examples"]), (844, 440, 316))
        prior, _, _, info = sixth.audit(verify_weights=False)
        old = large.previous.split()[0]
        old_ids = {data.key(data.question(m)) for m, a in old}
        recent_ids = {data.key(data.question(m)) for m, a in prior[:info["new_grammar"]+info["new_grounding"]]}
        self.assertTrue(old_ids.isdisjoint(recent_ids))
        for batch in core.batches(rows):
            keys = {data.key(data.question(m)) for m, _ in batch}
            self.assertEqual(len(keys), 4)
            self.assertGreaterEqual(len(keys & old_ids), 2)
            self.assertGreaterEqual(len(keys & recent_ids), 1)
            for m, target in batch:
                self.assertEqual(m[0], core.prompt([], [])[0])
                self.assertFalse(target.lstrip().startswith(("{", "[")))
        if (OUT / "training.json").exists():
            log = read(OUT / "training.json")
            for key, value in meta.items():
                self.assertEqual(log[key], value)
            self.assertEqual([r["updates"] for r in log["epochs"]], [STEPS])
            self.assertNotEqual(log["initial_adapter_sha256"], log["candidate_sha256"])

    def test_learning_rate(self):
        rates = [learning_rate(i) for i in range(1, STEPS+1)]
        self.assertEqual(max(rates), MAX_LR)
        self.assertEqual(sorted(rates[:20]), rates[:20])
        self.assertEqual(sorted(rates[19:], reverse=True), rates[19:])
        self.assertAlmostEqual(rates[-1], .15*MAX_LR)

    def test_tracking(self):
        all_paths = list(itertools.product((True, False), repeat=3))
        self.assertEqual({trajectory(*path) for path in all_paths}, set(LABEL))
        items = [dict(id=i, fifth={"passed": a}, baseline={"passed": b}, candidate={"passed": c})
                 for i, (a, b, c) in enumerate(all_paths)]
        result = track(items, False)
        for field in ("kept", "prior_gains", "prior_losses", "improved", "regressed"):
            self.assertEqual(result[field], 2)
        self.assertEqual(trajectory(True, False, True), "recovered")
        self.assertEqual(trajectory(False, True, True), "retained")

    @unittest.skipUnless((OUT / "comparison.json").exists(), "needs the recorded comparison")
    def test_identical_conditions(self):
        old, new = [read(p / "comparison.json") for p in (PRIOR, OUT)]
        for key in ("batch", "max_tokens", "decoding", "model", "routes"):
            self.assertEqual(old[key], new[key])
        for key, count in (("fresh", 72), ("regression", 300)):
            prev, rows = [load_rows(p / (key + ".jsonl")) for p in (PRIOR, OUT)]
            self.assertEqual([len(prev), len(rows)], [count, count])
            self.assertEqual(data.digest(prev), old["outputs"][key])
            self.assertEqual(data.digest(rows), new["outputs"][key])
            self.assertEqual(Counter(r["path"] for r in rows), new["routes"][key])
            for before, row in zip(prev, rows):
                for f in ("id", "category", "messages", "expected", "tools", "path"):
                    self.assertEqual(before[f], row[f])
                self.assertEqual(before["candidate"], row["baseline"])
                result = row["candidate"]
                if row["path"] == "tool":
                    self.assertEqual(result, row["baseline"])
                if key == "regression":
                    case = (row["category"], row["messages"], row["expected"], row["path"] == "tool")
                    self.assertEqual(score(case, (result["answer"], result["truncated"], result["tokens"])), result)
                else:
                    self.assertEqual(phrase_hit(result["answer"], row["expected"]["sentence"]), result["sentence_hit"])
            if key == "regression":
                self.assertEqual(summarize(rows, ("baseline", "candidate")), new[key])

    @unittest.skipUnless((OUT / "tools_dual.json").exists(), "needs the recorded query checks")
    def test_query_checks(self):
        before, after = [read(p / "tools_dual.json") for p in (PRIOR, OUT)]
        check_live(before, after)
        self.assertEqual(sum(r["pass"] for r in after["cases"]), after["passed"])
        self.assertEqual(sum(r["call_pass"] for r in after["cases"]), after["correct_calls"])
        prev, current = [read(p / "supplement.json") for p in (PRIOR, OUT)]
        self.assertEqual(data.digest(cases()), current["inputs"])
        self.assertEqual(len(current["cases"]), 12)
        for a, b, case, ref in zip(prev["cases"], current["cases"], cases(), references()):
            self.assertEqual(a["candidate"], b["baseline"])
            self.assertEqual((b["messages"], b["expected"], b["reference"]), (case[1], case[2], ref))
            r = b["candidate"]
            self.assertEqual(score(case, (r["answer"], r["truncated"], r["tokens"])), r)
        self.assertEqual(summarize(current["cases"], ("baseline", "candidate"))["all"], current["results"])

    @unittest.skipUnless((OUT / "review_summary.json").exists(), "needs the completed review")
    def test_review_summary(self):
        summary = read(OUT / "review_summary.json")
        grammar, main, *_ = load_reviews()
        for key, rows in (("fresh", grammar), ("regression", main)):
            stats = track(rows, key == "fresh")
            self.assertEqual(stats, summary[key])
            self.assertEqual(stats["candidate"], stats["baseline"] + stats["improved"] - stats["regressed"])
            self.assertEqual(stats["kept"], stats["baseline"] - stats["regressed"])
            self.assertEqual(sum(len(v) for v in stats["groups"].values()), len(rows))


if __name__ == "__main__":
    unittest.main()
