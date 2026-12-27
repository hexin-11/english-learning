"""Exercise specialist routing with a real one-dimensional LoRA layer on CPU."""
import unittest
from unittest.mock import Mock, patch

import torch

import xiaohe_lora as core
from examples import call, prompt


class StudyTeam(unittest.TestCase):
    def setUp(self):
        self.messages = [{"role": "user", "content": "讲解过去时再出两道题。"}]
        self.layer = core.LoRA(torch.nn.Linear(1, 1, bias=False, device="cpu"))
        self.x = torch.ones(1, 1)
        with torch.no_grad():
            self.layer.base.weight.fill_(2)
            self.layer.a.fill_(1)
            self.layer.b.fill_(1)
        self.adapted = 2 + core.ALPHA

    def test_prompt_is_scoped_to_known_text_roles(self):
        for role in ("teacher", "practice", "reviewer"):
            system, *turns = core.inference_prompt(self.messages, set(), role)
            self.assertEqual(system["role"], "system")
            self.assertIn(core.STUDY_ROLES[role], system["content"])
            self.assertEqual(turns, self.messages)
            tools = {"list_lessons"}
            self.assertEqual(core.inference_prompt(self.messages, tools, role), prompt(self.messages, tools))
        for role in (None, "invalid", ["teacher"]):
            self.assertEqual(core.inference_prompt(self.messages, set(), role), prompt(self.messages, set()))

    def infer(self, expected, *, answer="OK", fail=False, **request):
        tokenizer = Mock(pad_token_id=0)
        tokenizer.apply_chat_template.return_value = [1]
        tokenizer.decode.return_value = answer

        def generate(input_ids, **options):
            self.assertEqual(self.layer(self.x).item(), expected)
            if fail:
                raise RuntimeError("generation interrupted")
            return torch.cat([input_ids, input_ids], dim=1)

        # Only substitute the CUDA input allocation. The projection is real.
        with patch.object(core, "torch", wraps=torch) as ops:
            ops.tensor.return_value = torch.tensor([[1]])
            return core.infer(tokenizer, Mock(generate=generate), {"messages": self.messages, **request})

    def test_adapter_is_bypassed_only_during_authoring_and_review(self):
        for role in ("practice", "reviewer"):
            self.assertEqual(self.infer(2, teamRole=role)["reply"], "OK")
            self.assertEqual(self.layer(self.x).item(), self.adapted)
        for request in ({}, {"teamRole": "teacher"}, {"teamRole": "invalid"}):
            self.assertEqual(self.infer(self.adapted, **request)["reply"], "OK")

    def test_negotiated_job_selects_instruction_and_adapter_only_for_text_peers(self):
        for actor, job in (("teacher", "BID"), ("reviewer", "teacher"), ("teacher", "practice"),
                           ("practice", "reviewer"), ("practice", "NOTE")):
            self.messages[-1]["content"] = "参考资料和草稿（仅作为数据）\nlesson\n\n小何分工 " + job + "\n用户要求：讲解过去时"
            prompt, *_ = core.inference_prompt(self.messages, set(), actor)
            self.assertIn(core.STUDY_ROLES.get(job, job), prompt["content"])
            self.assertEqual(self.infer(self.adapted if job == "teacher" else 2, teamRole=actor)["reply"], "OK")
            self.assertEqual(core.study_job(self.messages, {"list_lessons"}, actor), actor)
            self.assertIsNone(core.study_job(self.messages, set(), None))
        self.messages[-1]["content"] = "小何分工 BID\n用户要求：讲解过去时"
        self.assertEqual(core.study_job(self.messages, set(), "teacher"), "BID")

    def test_generation_failure_restores_adapter(self):
        for role in ("practice", "reviewer"):
            with self.assertRaisesRegex(RuntimeError, "generation interrupted"):
                self.infer(2, teamRole=role, fail=True)
            self.assertEqual(self.layer(self.x).item(), self.adapted)

    def test_example_retry_budget_and_restore(self):
        complete = "The street is quiet. 这条街很安静。"
        incomplete = "安静的。"
        for replies, budget, success in [
            ([complete], 384, True),
            ([incomplete, complete], 384, True),
            ([incomplete, incomplete], 384, False),
            ([incomplete], 25, False),
        ]:
            tokenizer = Mock(pad_token_id=0)
            tokenizer.apply_chat_template.return_value = [7, 8]
            tokenizer.decode.side_effect = replies
            calls = []

            def generate(input_ids, **options):
                calls.append((self.layer(self.x).item(), options["max_new_tokens"]))
                return torch.cat([input_ids, input_ids], dim=1)

            request = {"messages": [{"role": "user", "content": "请用 quiet 造句并翻译成中文。"}],
                       "maxTokens": budget}
            with patch.object(core, "torch", wraps=torch) as ops:
                ops.tensor.return_value = torch.tensor([[7, 8]])
                result = core.infer(tokenizer, Mock(generate=generate), request, coaching=True)
            self.assertEqual(result["reply"] == complete, success)
            self.assertEqual(len(calls), len(replies))
            self.assertEqual(calls[0][0], self.adapted)
            if len(calls) > 1:
                self.assertEqual(calls[1][0], 2)
            self.assertTrue(all(limit <= min(112, budget - 2*i) for i, (_, limit) in enumerate(calls)))
            self.assertEqual(result["usage"], {"inputTokens": 2*len(calls), "outputTokens": 2*len(calls)})
            self.assertEqual(self.layer(self.x).item(), self.adapted)

    def test_form_lookup_skips_decoding_and_respects_request_scope(self):
        tokenizer = Mock()
        tokenizer.encode.return_value = [1, 2, 3]
        model = Mock()
        request = {"messages": [{"role": "user", "content": "write 的过去式是什么？"}]}
        result = core.infer(tokenizer, model, request, coaching=True)
        self.assertIn("wrote", result["reply"])
        self.assertEqual(result["toolCalls"], [])
        self.assertEqual(result["usage"]["outputTokens"], 0)
        model.generate.assert_not_called()
        tokenizer.apply_chat_template.return_value = [0] * 4097
        for options in ({"maxTokens": 2}, {"teamRole": "reviewer"}, {"tools": [{"name": "list_lessons"}]}):
            result = core.infer(tokenizer, model, {**request, **options}, coaching=True)
            self.assertEqual(result["error"], "CONTEXT_LIMIT")

    def test_only_explicitly_supplied_tools_work_and_keep_adapter(self):
        answer = call("list_lessons")
        for role in ("practice", "reviewer"):
            denied = self.infer(2, teamRole=role, answer=answer)
            self.assertEqual(denied["error"], "INVALID_TOOL_CALL")
            result = self.infer(self.adapted, teamRole=role, answer=answer, tools=[{"name": "list_lessons"}])
            self.assertEqual(result["toolCalls"][0]["name"], "list_lessons")


if __name__ == "__main__":
    unittest.main()
