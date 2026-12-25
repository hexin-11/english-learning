"""Local text routing. Only the small adapter can request a read-only tool."""
import argparse
import gc
import time

import xiaohe_lora as core
import xiaohe_7b as large
import torch
from transformers import StoppingCriteria, StoppingCriteriaList
from compare import last_logits_only
from grammar_experiment import NEW as SMALL

NAME = "Qwen2-VL-2B+7B-Instruct+xiaohe-lora"
OUT = core.ROOT / "round5"
REFINED = core.ROOT / "checkpoints" / "qwen7b_r6"
RETAINED = core.ROOT / "checkpoints" / "qwen7b_r7"


def wants_selection(messages, allowed):
    # Tool calls are allowed only at the beginning of a user turn, never
    # while consuming evidence. Neither the reference nor the topic is used.
    return bool(allowed and isinstance(messages, list) and messages
                and isinstance(messages[-1], dict) and messages[-1].get("role") == "user")


class StopOnText(StoppingCriteria):
    """Serial inference only. Once a reply starts as prose, it cannot be a JSON object."""
    def __init__(self, tokenizer, offset):
        self.tokenizer, self.offset = tokenizer, offset
        self.object_started = False

    def __call__(self, input_ids, scores, **kwargs):
        if self.object_started:
            return False
        text = self.tokenizer.decode(input_ids[0, self.offset:], skip_special_tokens=True).lstrip()
        self.object_started = text.startswith("{")
        return bool(text and not self.object_started)


def selector_stop(tokenizer, offset):
    return StoppingCriteriaList([StopOnText(tokenizer, offset)])


def dispatch(request, run):
    """Each completion receives exactly the original context. Never forward a draft."""
    base = {"id": request.get("id"), "model": NAME}
    try:
        names = core.read_tools(request.get("tools", []))
    except ValueError:
        return {**base, "error": "INVALID_REQUEST"}
    spent = {}
    if wants_selection(request.get("messages"), names):
        selection = run("2b", request)
        spent = selection.get("usage", {})
        if selection.get("error") not in (None, "INVALID_TOOL_CALL", "EMPTY_GENERATION"):
            return {**base, "error": selection["error"]}
        calls = selection.get("toolCalls", [])
        if calls:
            if len(calls) != 1 or selection.get("reply") or selection.get("error"):
                return {**base, "error": "INVALID_TOOL_CALL"}
            call = {k: v for k, v in calls[0].items() if k != "id"}
            if not core.parse_call(core.compact(call), names):
                return {**base, "error": "INVALID_TOOL_CALL"}
            return {**selection, **base}
    answer = run("7b", {**request, "tools": []})
    if answer.get("toolCalls"):
        return {**base, "error": "INVALID_TOOL_CALL"}
    if answer.get("error"):
        return {**base, "error": answer["error"]}
    # The service's output limit is per completion. Report the extra work
    # separately so that a complete reply is never mistaken for truncation.
    usage = dict(answer.get("usage", {}))
    if spent:
        usage.update(selectorInputTokens=spent["inputTokens"], selectorOutputTokens=spent["outputTokens"])
    return {**answer, **base, "usage": usage}


class DualTutor:
    """One serial worker. Stage the two largest 7B matrices on the host for 2B turns."""
    def __init__(self, teacher=large.ADAPTER, *, coaching=False):
        self.teacher = teacher
        self.coaching = coaching
        self.small = self.big = self.active = None
        self.events = []

    def activate(self, name):
        if self.active == name:
            return self.small if name == "2b" else self.big
        start = time.monotonic()
        previous = self.active
        self.active = None
        if name == "2b":
            if self.big is not None:
                big = self.big[1]
                big.model.embed_tokens.cpu()
                big.lm_head.cpu()
                torch.cuda.empty_cache()
            if self.small is None:
                tokenizer, model = core.load(device="cpu")
                model.visual = None
                core.restore(model, SMALL)
                self.small = tokenizer, model
                gc.collect()
            self.small[1].cuda()
            pair = self.small
        elif name == "7b":
            if self.small is not None:
                self.small[1].cpu()
                torch.cuda.empty_cache()
            if self.big is None:
                tokenizer, model = large.load()
                core.restore(model, self.teacher)
                self.big = tokenizer, model
            else:
                self.big[1].model.embed_tokens.cuda()
                self.big[1].lm_head.cuda()
            pair = self.big
        else:
            raise ValueError("unknown local model")
        torch.cuda.synchronize()
        self.active = name
        self.events.append({"from": previous, "to": name, "seconds": round(time.monotonic() - start, 3)})
        self.events = self.events[-64:]
        return pair

    def run(self, name, request):
        tokenizer, model = self.activate(name)
        with last_logits_only(model):
            return core.infer(tokenizer, model, request, stop_factory=selector_stop if name == "2b" else None,
                              coaching=self.coaching and name == "7b")

    def infer(self, request):
        return dispatch(request, self.run)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["serve"])
    teacher = parser.add_mutually_exclusive_group()
    teacher.add_argument("--refined", dest="teacher", action="store_const", const=REFINED,
                         help="use the round-six teacher")
    teacher.add_argument("--retained", dest="teacher", action="store_const", const=RETAINED,
                         help="use the round-seven teacher")
    parser.set_defaults(teacher=large.ADAPTER)
    options = parser.parse_args()
    tutor = DualTutor(options.teacher, coaching=options.teacher == RETAINED)
    core.serve(None, None, handler=lambda _t, _m, req: tutor.infer(req))
