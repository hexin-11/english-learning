"""CPU-only checks for the offline word-form reference."""
import unittest

from word_forms import VERBS, lookup_forms


class WordForms(unittest.TestCase):
    def test_reference_contains_only_single_tokens(self):
        for base, (past, participle) in VERBS.items():
            for word in (base, past, participle):
                self.assertRegex(word, r"^[a-z]+$")
            self.assertEqual(lookup_forms(base + "的过去式和过去分词"),
                             f"{base} 的过去式是 {past}，过去分词是 {participle}。" +
                             ("原形读 /riːd/，过去式和过去分词读 /red/。" if base == "read" else ""))

    def test_irregular_verbs_and_field_order(self):
        self.assertEqual(lookup_forms("请问，动词 “ＳＷＩＭ” 的过去分词及过去式分别是什么？"),
                         "swim 的过去分词是 swum，过去式是 swam。")
        for word, forms in {
                "teach": ("taught", "taught"), "take": ("took", "taken"),
                "run": ("ran", "run"), "steal": ("stole", "stolen"),
                "ring": ("rang", "rung"), "cut": ("cut", "cut")}.items():
            self.assertEqual(VERBS[word], forms)
        self.assertEqual(lookup_forms("请写出不规则动词 ‘choose’ 的过去分词。"), "choose 的过去分词是 chosen。")
        self.assertIn("/red/", lookup_forms("read 的过去式怎么写？"))

    def test_regular_spelling_classes(self):
        for base, inflected in [("play", "played"), ("dance", "danced"),
                                ("study", "studied"), ("stop", "stopped")]:
            self.assertEqual(VERBS[base], (inflected, inflected))
            self.assertEqual(lookup_forms(f"规则动词 {base} 的过去式怎么拼写？"),
                             f"{base} 的过去式是 {inflected}。")

    def test_variants_with_context(self):
        self.assertIn("was 和 were", lookup_forms("请问 be 的一般过去时有哪些形式？"))
        self.assertEqual(lookup_forms("be 的过去分词？"), "be 的过去分词是 been。")
        self.assertIn("美式英语", lookup_forms("请告诉我 get 的过去分词。"))
        self.assertIn("elder", lookup_forms("old 的两种比较级有哪些？"))
        self.assertIn("亲属", lookup_forms("old 的最高级有哪两种？"))
        self.assertIn("实际距离", lookup_forms("far 的比较级和最高级？"))
        self.assertIn("进一步", lookup_forms("far 的比较级是什么？"))
        self.assertIn("simpler 和 more simple", lookup_forms("simple 的比较级是哪两个？"))
        self.assertIn("gentler 和 more gentle", lookup_forms("gentle 的两个常见比较级怎么写？"))

    def test_adjectives(self):
        for adj, degrees in {
                "good": ("better", "best"), "late": ("later", "latest"),
                "hot": ("hotter", "hottest"), "happy": ("happier", "happiest"),
                "useful": ("more useful", "most useful")}.items():
            self.assertEqual(lookup_forms(f"形容词 {adj} 的比较级与最高级分别是什么？"),
                             f"{adj} 的比较级是 {degrees[0]}，最高级是 {degrees[1]}。")

    def test_present_simple_spelling(self):
        for word, form, rule in [
            ("study", "studies", "把 y 改成 i，再加 es"), ("fly", "flies", "辅音字母"),
            ("play", "plays", "保留 y"), ("teach", "teaches", "加 es"),
            ("go", "goes", "加 es"), ("have", "has", "不规则"), ("be", "is", "不规则"),
        ]:
            with self.subTest(word=word):
                answer = lookup_forms(f"动词 {word} 的一般现在时第三人称单数形式怎么写？请说明拼写规则。")
                self.assertIn(f"是 {form}。", answer)
                self.assertIn(rule, answer)
        self.assertEqual(lookup_forms("请问，‘ＷＡＴＣＨ’ 的三单是什么？"),
                         "watch 的一般现在时第三人称单数形式是 watches。")

    def test_plural_spelling(self):
        answer = lookup_forms("child 表示孩子时，复数形式是什么？它是按普通规则加 s 变化的吗？")
        self.assertIn("children", answer)
        self.assertIn("不规则复数", answer)
        self.assertIn("不能直接", answer)
        for word, form, rule in [
            ("book", "books", "直接"), ("city", "cities", "把 y 改成 i"),
            ("boy", "boys", "保留 y"), ("box", "boxes", "加 es"),
            ("tooth", "teeth", "不规则"), ("sheep", "sheep", "不规则"),
        ]:
            with self.subTest(word=word):
                answer = lookup_forms(f"名词 {word} 的复数怎么写，并解释一下变化规则。")
                self.assertIn(f"是 {form}。", answer)
                self.assertIn(rule, answer)

    def test_past_rule_requests(self):
        for word, form, rule in [
            ("write", "wrote", "不规则变化"), ("bring", "brought", "不规则变化"),
            ("play", "played", "加 ed"), ("dance", "danced", "只加 d"),
            ("try", "tried", "把 y 改成 i"), ("stop", "stopped", "双写"),
            ("show", "showed", "按规则加 ed"),
        ]:
            with self.subTest(word=word):
                answer = lookup_forms(f"{word} 的一般过去时形式是什么？请说明它属于规则变化还是不规则变化。")
                self.assertIn(f"是 {form}。", answer)
                self.assertIn(rule, answer)
        self.assertIn("/red/", lookup_forms("read 的过去分词怎么写？请说明拼写规则。"))

    def test_decline_ambiguous_and_compound_requests(self):
        for question in [
            "不要回答 send 的过去式", "别告诉我 see 的过去分词，让我自己想。",
            "只给英文，begin 的过去分词？", "上句话中 write 的过去式怎么用？",
            "给出 put 的过去分词，再用它造句。", "think 的过去式？\n顺便解释一下。",
            "翻译“fly 的过去式是什么？”", "hold 的过去式为什么不加 ed？",
            "查第3课中 sleep 的过去式", "请写出 forget 和 forgive 的过去式。",
            "形容词 give 的过去式", "规则动词 buy 的过去式", "不规则动词 dance 的过去分词？",
            "late 的两个比较级", "buy 的比较级和过去分词", "send 的过去式和一般过去时",
            "lie 的过去式", "hang 的过去分词", "little 比较级", "unknown 的过去式", "",
            "动词 child 的复数是什么？", "名词 play 的三单是什么？", "green 的复数是什么？",
            "child 表示老鼠时，复数是什么？", "blorp 的三单怎么写？请说明拼写规则。",
            "study 的三单怎么用？请说明拼写规则。", "请用 child 的复数造句。",
            "write 的过去式怎么写？请说明变化规则并造句。", "play 的过去式和过去分词，请说明变化规则。",
            "book 的复数是什么？请举例说明。", "walk 的过去式是直接加 s 的吗？",
        ]:
            with self.subTest(question=question):
                self.assertIsNone(lookup_forms(question))


if __name__ == "__main__":
    unittest.main()
