"""Check live and batched routing without loading weights."""
import unittest
from collections import Counter
from unittest.mock import MagicMock, Mock

import compare_dual as experiment
from examples import call
from xiaohe_dual import NAME, StopOnText, dispatch
from compare_dual import plan, teach


class DualRouting(unittest.TestCase):
    def setUp(self):
        self.req = {"id": "test", "messages": [{"role": "user", "content": "我的课表"}],
                    "tools": [{"name": "list_lessons"}]}
        self.request = {"id": "local-0", "name": "list_lessons", "args": {}}
        self.reply = {"reply": "已收到。", "toolCalls": [], "usage": {"inputTokens": 30, "outputTokens": 5}}

    def test_valid_selection(self):
        run = Mock(return_value={"reply": "", "toolCalls": [self.request]})
        result = dispatch(self.req, run)
        self.assertEqual(result["model"], NAME)
        self.assertEqual(result["toolCalls"], [self.request])
        self.assertEqual(result["id"], "test")
        run.assert_called_once_with("2b", self.req)

    def test_discard_draft_and_preserve_input(self):
        for first in [{"reply": "草稿", "usage": {"inputTokens": 24, "outputTokens": 1}},
                      {"error": "INVALID_TOOL_CALL"}, {"error": "EMPTY_GENERATION"}]:
            run = Mock(side_effect=[first, self.reply])
            result = dispatch(self.req, run)
            self.assertEqual(result["reply"], self.reply["reply"])
            self.assertEqual(run.call_args_list[1][0], ("7b", dict(self.req, tools=[])))
            self.assertEqual(len(self.req["tools"]), 1)
            if "usage" in first:
                self.assertEqual(result["usage"]["selectorOutputTokens"], 1)
                self.assertEqual(result["usage"]["outputTokens"], 5)

    def test_skip_selection(self):
        trace = [*self.req["messages"], {"role": "tool", "content": "[]"}]
        for req in [dict(self.req, messages=trace), dict(self.req, tools=[]),
                    dict(self.req, tools=[{"name": "delete_lesson"}])]:
            run = Mock(return_value=self.reply)
            dispatch(req, run)
            run.assert_called_once_with("7b", dict(req, tools=[]))

    def test_bad_calls_and_errors(self):
        for calls in [[dict(self.request, name="delete_lesson")], [dict(self.request, name="get_review_material")],
                      [dict(self.request, args={"extra": "x"})], [self.request, self.request]]:
            self.assertEqual(dispatch(self.req, Mock(return_value={"toolCalls": calls}))["error"], "INVALID_TOOL_CALL")
        run = Mock(side_effect=[self.reply, {"toolCalls": [self.request]}])
        self.assertEqual(dispatch(self.req, run)["error"], "INVALID_TOOL_CALL")
        run = Mock(return_value={"error": "CONTEXT_LIMIT"})
        self.assertEqual(dispatch(self.req, run)["error"], "CONTEXT_LIMIT")
        self.assertEqual(run.call_count, 1)
        self.assertEqual(dispatch(dict(self.req, tools="all"), run)["error"], "INVALID_REQUEST")

    def test_stop_only_for_plain_text(self):
        tok, ids = Mock(), MagicMock()
        tok.decode.side_effect = ["  ", '{"name":']
        check = StopOnText(tok, 4)
        for _ in range(3):
            self.assertFalse(check(ids, None))
        self.assertEqual(tok.decode.call_count, 2)
        other = Mock()
        other.decode.return_value = "你好"
        self.assertTrue(StopOnText(other, 4)(ids, None))

    def test_routing_is_label_free(self):
        m = self.req["messages"]
        tasks = [(m, True), (m, True), (m, False), ([{"role": "tool", "content": "[]"}], True), (m, True)]
        selector = Mock(return_value=[(call("list_lessons"), False, 12), ("草稿", False, 1),
                                      (call("delete_lesson"), False, 12)])
        teacher = Mock(return_value=[("回答", False, 4)] * 4)
        choices = teach(tasks, plan(tasks, selector), teacher)
        self.assertEqual([d["path"] for d in choices], ["tool", "teacher", "direct", "direct", "rejected"])
        self.assertTrue(all(not enabled for _, enabled in teacher.call_args[0][0]))
        self.assertEqual([d["output"][0] for d in choices], [call("list_lessons")] + ["回答"] * 4)

    @unittest.skipUnless((experiment.OUT / "comparison.json").exists(), "requires saved dual outputs")
    def test_saved_comparison(self):
        metrics = experiment.read_json(experiment.OUT / "comparison.json")
        for key, count in (("fresh", 72), ("regression", 300)):
            rows = experiment.load_rows(experiment.OUT / (key + ".jsonl"))
            previous = experiment.load_rows(experiment.large.OUT / (key + ".jsonl"))
            self.assertEqual(len(rows), count)
            self.assertEqual(len(previous), count)
            self.assertEqual(experiment.data.digest(rows), metrics["outputs"][key])
            self.assertEqual(Counter(r["path"] for r in rows), metrics["routes"][key])
            for row, old in zip(rows, previous):
                for field in ("id", "category", "messages", "expected", "tools"):
                    self.assertEqual(row[field], old[field])
                self.assertEqual(row["small"], old["baseline"])
                self.assertEqual(row["baseline"], old["candidate"])
                allowed = experiment.wants_selection(row["messages"], row["tools"])
                self.assertEqual(allowed, row["path"] != "direct")
                result = row["candidate"]
                is_call = row["path"] == "tool"
                if is_call:
                    self.assertTrue(experiment.core.parse_call(result["answer"], experiment.SIGNATURES))
                if key == "regression":
                    case = (row["category"], row["messages"], row["expected"], is_call)
                    raw = (result["answer"], result["truncated"], result["tokens"])
                    self.assertEqual(experiment.score(case, raw), result)
                else:
                    self.assertFalse(is_call)
                    hit = experiment.phrase_hit(result["answer"], row["expected"]["sentence"])
                    self.assertEqual(hit, result["sentence_hit"])
            if key == "regression":
                summary = experiment.summarize(rows, ("small", "baseline", "candidate"))
                self.assertEqual(summary, metrics[key])


if __name__ == "__main__":
    unittest.main()
