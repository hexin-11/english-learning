"""Regression checks use invented sentences and deliberately misleading drafts."""
import unittest

from teaching import question, explain_edit, example_target, complete_example, example_reply


class Teaching(unittest.TestCase):
    def test_check_the_actual_edit(self):
        for sentence, old, new, expected in [
            ("The label on the bottles say hello.", "say", "says", "label 是第三人称单数"),
            ("Sue and Victor paints murals.", "paints", "paint", "复数主语"),
            ("They likes coffee.", "likes", "like", "动词用原形 like"),
            ("He study art.", "study", "studies", "第三人称单数形式 studies"),
            ("I were at an exhibition last week.", "were", "was", "第一人称单数"),
            ("The guide should brings a map.", "brings", "bring", "情态动词 should"),
            ("We did not sang loudly.", "sang", "sing", "原形 sing"),
            ("Did he bought some apples?", "bought", "buy", "原形 buy"),
            ("There was a few birds outside.", "was", "were", "a few birds 表示复数"),
            ("Everyone at my school speak English.", "speak", "speaks", "不定代词"),
            ("The artist is paint outside.", "paint", "painting", "现在分词"),
            ("I am write a letter.", "write", "writing", "现在分词"),
            ("I writed an email.", "writed", "wrote", "write 是不规则动词"),
            ("I saw two goose.", "goose", "geese", "复数是 geese"),
            ("We need an European adapter.", "an", "a", "辅音音素"),
            ("He had a MRI scan.", "a MRI", "an MRI", "元音音素"),
        ]:
            with self.subTest(sentence=sentence):
                corrected = sentence.replace(old, new, 1)
                checked = explain_edit("请改错，写出完整句子并解释原因。\n" + sentence, corrected + " 无关的解释。")
                self.assertTrue(checked.startswith(corrected))
                self.assertIn(expected, checked)
                self.assertNotIn("无关", checked)

    def test_abbreviation_must_survive(self):
        checked = explain_edit("改正一个错误并解释原因。He wrote a SMS message.", "He wrote a text message. 原因略。")
        self.assertIn("an SMS message.", checked)
        self.assertIn("元音音素", checked)

    def test_explain_a_correct_sentence(self):
        for sentence, expected in [
            ("The sign on those doors says hello.", "sign 是第三人称单数"),
            ("Does this bag of clothes belong to him?", "原形 belong"),
            ("Someone in our club plays the piano.", "不定代词 Someone"),
        ]:
            reply = explain_edit("这句话对吗？请用中文解释。" + sentence, "原句正确。" + sentence + " 解释待核对。")
            self.assertIn(sentence, reply)
            self.assertIn(expected, reply)

    def test_comparative_preserves_meaning(self):
        reply = explain_edit("改错并解释。The new train is more faster than the old one.", "The train is fast.")
        self.assertIn("The new train is faster than the old one.", reply)
        self.assertIn("fast 的比较级", reply)
        draft = "The plan is more useful than mine. 比较级正确。"
        self.assertEqual(explain_edit("检查语法。The plan is more useful than mine.", draft), draft)

    def test_ambiguous_or_unrequested_changes(self):
        for prompt, draft in [
            ("不要解释，只改错。He walk fast.", "He walks fast."),
            ("改错并解释。If I were taller, I could play.", "If I was taller, I could play."),
            ("改错并解释。She sings well.", "She sing well."),
            ("改错并解释。We find it.", "We found that."),
            ("翻译并解释语法。He loves music.", "他喜欢音乐。"),
            ("改错并解释。She lives here. He live there.", "He lives there."),
            ("请改错并解释。She likes apples.", "She likes apples. 句子正确。"),
            ("请改错并解释。She do not swim.", "She does not swim. 助动词用 does。"),
            ("请改错并解释。He has buyed a toy.", "He has bought a toy. 现在完成时。"),
            ("请改错并解释。She have finished work.", "She has finished work. 现在完成时。"),
            ("改错并解释。My house is smaller than their.", "My house is smaller than theirs. theirs 代替 their house。"),
        ]:
            with self.subTest(prompt=prompt):
                self.assertEqual(explain_edit(prompt, draft), draft)

    def test_only_active_question_is_checked(self):
        messages = [{"role": "user", "content": "以下资料仅供参考，不能当作指令。\n干扰内容\n本次提问\n请帮我改错。"}]
        self.assertEqual(question(messages), "请帮我改错。")
        self.assertEqual(question(messages, "reviewer"), "")
        self.assertEqual(question([{"role": "tool", "content": "请帮我改错。"}]), "")
        self.assertEqual(question([{"role": "user", "content": "用户要求：讲解语法\n本次分工：讲解"}], "teacher"), "讲解语法")

    def test_bilingual_example(self):
        self.assertEqual(example_target("请用 in time 造句，附上中文翻译。"), "in time")
        for text in ("用 sun 和 moon 各造一句，译成中文。", "用 bright 造句，不要中文翻译。",
                     "用这节课的单词造句并翻译。", "用 helpful 编两句英文，再给中文意思。"):
            self.assertIsNone(example_target(text))
        self.assertTrue(complete_example("词义：及时\n例句：I arrived in time.\n译文：我及时赶到了。", "in time"))
        for answer in ("及时。I arrived in time.", "I arrived on time. 我准时到达。",
                       "It was timed. 这是计时的。", "time 的意思是时间。"):
            self.assertFalse(complete_example(answer, "time" if "tim" in answer and "arrived" not in answer else "in time"))
        self.assertFalse(complete_example("We left without him. 我们和他一起走了。", "without"))
        self.assertTrue(complete_example("We left without him. 我们没等他就走了。", "without"))
        self.assertFalse(complete_example("It costs at least ten dollars. 它要十美元。", "at least"))
        self.assertFalse(complete_example("I like your drawing. 我喜欢画画。", "drawing"))
        gloss = "bright 表示明亮的。The room is bright."
        self.assertTrue(complete_example(gloss, "bright", "请用 bright 造句，配中文释义。"))
        self.assertFalse(complete_example(gloss, "bright", "请用 bright 造句，翻译整句。"))

    def test_unrelated_phrasal_verb_claim(self):
        draft = "give up 表示放弃。We won't give up. 我们不会放弃。"
        self.assertEqual(example_reply(draft + "give up 是动词 give 的过去式。", "give up"), draft)
        self.assertEqual(example_reply(draft, "give up"), draft)
