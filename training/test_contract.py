"""CPU-only protocol and data checks. Run python -B training/test_contract.py."""
import json
import io
import unittest
from unittest.mock import patch

from benchmark import matches, test_cases as heldout_cases
from examples import SIGNATURES, call, training_examples, validation_examples
from xiaohe_lora import infer, parse_call, read_tools, serve


class TutorContract(unittest.TestCase):
    def test_allow_list(self):
        tools = [{"name": "delete_lesson"}, {"name": "list_lessons"},
                 {"function": {"name": "search_course"}}, {"function": None}]
        self.assertEqual(read_tools(tools), {"list_lessons", "search_course"})
        self.assertIsNone(parse_call(call("delete_lesson", lesson="7"), read_tools(tools)))
        self.assertIsNone(parse_call(call("list_lessons"), set()))
        self.assertIsNone(parse_call(call("lookup_dictionary_word", word="spy"), read_tools(tools)))

    def test_call_shape(self):
        for invalid in [
            "", "[]", "{}", "not JSON", '[{"name":"list_lessons","args":{}}]',
            call("list_lessons", extra="a"), call("get_review_material", limit=True),
            call("get_review_material", limit=51), call("get_review_material", limit=0),
            call("search_course", query="   "), call("search_course", query="x" * 257),
            call("get_lesson_detail", lesson=23), call("lookup_dictionary_word"),
        ]:
            self.assertIsNone(parse_call(invalid, SIGNATURES), invalid)
        for valid in [call("get_review_material"), call("get_review_material", limit=50),
                      call("get_lesson_detail", lesson="7"), call("search_course", query="猫")]:
            self.assertEqual(parse_call(valid, SIGNATURES), json.loads(valid))

    def test_bad_input(self):
        user = {"role": "user", "content": "hello"}
        for request in [{}, {"messages": []}, {"messages": [42]}, {"messages": [user], "maxTokens": False}]:
            self.assertEqual(infer(None, None, request)["error"], "INVALID_REQUEST")
        request = {"messages": [{"role": "user", "content": "问" * 32001}]}
        self.assertEqual(infer(None, None, request)["error"], "CONTEXT_LIMIT")

    def test_serial_protocol_recovers_after_invalid_input(self):
        # Exercise UTF-8 framing and failure isolation without occupying the GPU.
        data = 'invalid\n{"id":"二","messages":[{"role":"user","content":"你好"}]}\n'
        incoming = io.TextIOWrapper(io.BytesIO(data.encode("utf-8")))
        outgoing = io.TextIOWrapper(io.BytesIO())
        result = {"id": "二", "reply": "你好", "toolCalls": []}
        with patch("sys.stdin", incoming), patch("sys.stdout", outgoing), \
                patch("sys.stderr", io.StringIO()), patch("xiaohe_lora.infer", return_value=result):
            serve(None, None)
        lines = outgoing.buffer.getvalue().decode("utf-8").splitlines()
        self.assertEqual([json.loads(line) for line in lines],
                         [{"id": None, "error": "INVALID_REQUEST"}, result])
        incoming.close()
        outgoing.close()

    def test_data(self):
        train = {messages[1]["content"] for messages, _ in training_examples()}
        validation = {messages[1]["content"] for _, (messages, _), _ in validation_examples()}
        heldout = {messages[0]["content"] for _, messages, _, _ in heldout_cases()}
        self.assertTrue(train.isdisjoint(validation))
        self.assertTrue(heldout.isdisjoint(train | validation))
        for _, target in training_examples():
            if target.startswith("{"):
                self.assertIsNotNone(parse_call(target, SIGNATURES), target)

    def test_scoring(self):
        self.assertFalse(matches("She has a hat.", ["he has a hat"]))
        self.assertFalse(matches("I agree with your view.", ["i agree with you"]))
        self.assertTrue(matches("建议说 He has a hat.", ["he has a hat"]))


if __name__ == "__main__":
    unittest.main()
