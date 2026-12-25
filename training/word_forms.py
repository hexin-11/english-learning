"""Small offline reference for explicit, single-word inflection questions."""
from __future__ import annotations

import re
import unicodedata


# The two slots are always single tokens. Keep variants and sense-dependent
# forms out of this map so a grammar checker cannot reject a valid alternative.
_IRREGULAR = """
arise arose arisen
become became become
begin began begun
bend bent bent
bet bet bet
bind bound bound
bite bit bitten
bleed bled bled
blow blew blown
break broke broken
bring brought brought
build built built
buy bought bought
catch caught caught
choose chose chosen
come came come
cost cost cost
cut cut cut
deal dealt dealt
dig dug dug
do did done
draw drew drawn
drink drank drunk
drive drove driven
eat ate eaten
fall fell fallen
feed fed fed
feel felt felt
fight fought fought
find found found
fly flew flown
forget forgot forgotten
forgive forgave forgiven
freeze froze frozen
give gave given
go went gone
grow grew grown
have had had
hear heard heard
hide hid hidden
hit hit hit
hold held held
hurt hurt hurt
keep kept kept
know knew known
lay laid laid
lead led led
leave left left
lend lent lent
let let let
lose lost lost
make made made
mean meant meant
meet met met
pay paid paid
put put put
read read read
ride rode ridden
ring rang rung
rise rose risen
run ran run
say said said
see saw seen
sell sold sold
send sent sent
set set set
shake shook shaken
shoot shot shot
show showed shown
shut shut shut
sing sang sung
sit sat sat
sleep slept slept
speak spoke spoken
spend spent spent
stand stood stood
steal stole stolen
stick stuck stuck
swim swam swum
take took taken
teach taught taught
tell told told
think thought thought
throw threw thrown
understand understood understood
wear wore worn
win won won
write wrote written
"""
VERBS = {word: (past, participle) for word, past, participle in
         (row.split() for row in _IRREGULAR.strip().splitlines())}
_IRREGULAR_BASES = frozenset(VERBS) | {"be", "get"}

# Only generate forms for known members of each spelling class.
_REGULAR = {
    "ed": "ask call check clean collect cook enjoy finish fix follow help jump listen look need open "
          "order pack paint play rain review start talk visit wait walk want wash watch water work",
    "d": "bake change close dance hope like live love move practice prepare save smile use",
    "ied": "carry cry empty hurry study try worry",
    "double": "drop jog plan shop stop wrap",
}
_PAST_RULES = {
    "ed": "直接在词尾加 ed",
    "d": "词尾已有 e，只加 d",
    "ied": "词尾是辅音字母加 y，把 y 改成 i，再加 ed",
    "double": "末尾是重读闭音节，且词尾只有一个辅音字母，先双写这个字母，再加 ed",
}
_PAST_CLASS = {}
for _ending, _words in _REGULAR.items():
    for _word in _words.split():
        _PAST_CLASS[_word] = _ending
        if _ending == "ied":
            _form = _word[:-1] + "ied"
        elif _ending == "double":
            _form = _word + _word[-1] + "ed"
        else:
            _form = _word + _ending
        VERBS[_word] = (_form, _form)

_DEGREES = {
    "good": ("better", "best"), "bad": ("worse", "worst"),
    "many": ("more", "most"), "much": ("more", "most"), "few": ("fewer", "fewest"),
    "far": ("farther 和 further", "farthest 和 furthest"),
    "old": ("older 和 elder", "oldest 和 eldest"),
    "late": ("later", "latest"), "large": ("larger", "largest"),
    "nice": ("nicer", "nicest"), "safe": ("safer", "safest"),
    "big": ("bigger", "biggest"), "hot": ("hotter", "hottest"),
    "thin": ("thinner", "thinnest"), "wet": ("wetter", "wettest"),
    "easy": ("easier", "easiest"), "happy": ("happier", "happiest"),
    "busy": ("busier", "busiest"), "heavy": ("heavier", "heaviest"),
}
for _word in "cheap cold fast high long low new short small strong tall warm young".split():
    _DEGREES[_word] = (_word + "er", _word + "est")
for _word in "beautiful careful difficult expensive important interesting useful".split():
    _DEGREES[_word] = ("more " + _word, "most " + _word)
for _word in "clever common gentle narrow quiet simple".split():
    _stem = _word[:-1] if _word.endswith("e") else _word
    _DEGREES[_word] = (f"{_stem}er 和 more {_word}", f"{_stem}est 和 most {_word}")

_SLOT = {"过去式": 0, "一般过去时": 0, "过去分词": 1, "比较级": 2, "最高级": 3}
_FORM = "|".join(_SLOT)
_PREFIX = r"(?:(?:请问(?:一下)?|我想知道|(?:请)?(?:告诉我|写出|列出))[,\s]*)?"
_WORD = r"(?P<word>[a-z]+|'[a-z]+'|\"[a-z]+\"|“[a-z]+”|‘[a-z]+’)\s*"
_QUERY = re.compile(
    _PREFIX + r"(?P<kind>单词|不规则动词|规则动词|动词|形容词)?\s*" + _WORD +
    r"(?:的)?\s*"
    r"(?P<count>两个|两种|2个|2种)?(?:常见的?)?\s*"
    rf"(?P<first>{_FORM})(?:形式)?"
    rf"(?:\s*(?:和|及|与|、|/)\s*(?P<second>{_FORM})(?:形式)?)?"
    r"\s*(?:分别|各)?(?:(?P<two>[有是]哪两[种个])|是什么|有哪些|(?:怎么|如何)(?:写|拼写?))?"
    r"(?:形式)?(?:呢|吗)?[?。!.]?"
)

_S_QUERY = re.compile(
    _PREFIX + r"(?P<kind>单词|动词|名词)?\s*" + _WORD +
    r"(?:(?:表示|意为)(?P<sense>[\u4e00-\u9fff]+|“[\u4e00-\u9fff]+”)时\s*,?\s*)?"
    r"(?:的)?\s*(?P<form>(?:一般现在时(?:的)?\s*)?第三人称单数|三单|复数)"
    r"(?:形式)?\s*(?:是什么|(?:怎么|如何)(?:写|拼写?|变))?(?:呢)?[?。!.]?"
)
_RULE = re.compile(
    r"[,;]?\s*(?:并|再)?(?:请)?(?:简要|简单)?(?:说明|解释)?(?:一下)?"
    r"(?:(?:它的|其)?(?:拼写|变化|构词)?规则"
    r"|(?:它)?(?:属于|是)规则(?:变化)?还是不规则(?:变化)?"
    r"|(?P<add_s>(?:它)?是(?:按(?:普通|一般|常规)规则)?(?:直接)?加\s*-?s\s*(?:变化)?(?:的)?吗))"
    r"[?。!.]?$"
)

_PLURALS = {
    "child": "children", "man": "men", "woman": "women", "tooth": "teeth",
    "foot": "feet", "mouse": "mice", "goose": "geese", "ox": "oxen",
    "sheep": "sheep", "deer": "deer",
}
_NOUN_SENSES = {
    "child": {"孩子", "儿童", "小孩"}, "man": {"男人"}, "woman": {"女人"},
    "tooth": {"牙齿"}, "foot": {"脚"}, "mouse": {"老鼠"}, "goose": {"鹅"},
    "sheep": {"羊", "绵羊"}, "deer": {"鹿"}, "ox": {"牛", "公牛"},
    "book": {"书", "书本"}, "city": {"城市"}, "box": {"盒子", "箱子"},
}
_REGULAR_NOUNS = frozenset(
    "apple baby bag book box boy bus car cat city class country day dish dog family "
    "fox girl key match photo school story student teacher toy watch wish".split()
)


def _s_form(word: str, plural: bool) -> tuple[str, str] | None:
    if plural:
        if word in _PLURALS:
            if _PLURALS[word] == word:
                return word, "这是不规则复数。单复数同形，词尾不加 s。"
            return _PLURALS[word], "这是不规则复数，不能直接在词尾加 s。"
        if word not in _REGULAR_NOUNS:
            return None
    else:
        if word in ("be", "have"):
            return ("is" if word == "be" else "has"), "这是不规则变化，不能直接在词尾加 s。"
        if word not in VERBS and word not in {"get", "pass", "miss", "brush", "mix", "push"}:
            return None
        if word in ("do", "go"):
            return word + "es", "这是规则变化。do 和 go 的第三人称单数都在词尾加 es。"
    if word.endswith("y") and word[-2] not in "aeiou":
        return word[:-1] + "ies", "这是规则变化。词尾是辅音字母加 y，要把 y 改成 i，再加 es。"
    if word.endswith(("s", "x", "ch", "sh")):
        return word + "es", "这是规则变化。以 s、x、ch 或 sh 结尾，通常在词尾加 es。"
    if word.endswith("y"):
        return word + "s", "这是规则变化。词尾是元音字母加 y，保留 y，直接加 s。"
    return word + "s", "这是规则变化，直接在词尾加 s。"


def _past_rule(word: str, slot: int) -> str:
    if word == "show" and slot == 0:
        return "过去式按规则加 ed，但过去分词 shown 是不规则变化。"
    if word in _IRREGULAR_BASES:
        return "这是不规则变化，不能直接在词尾加 ed。"
    return "这是规则变化。" + _PAST_RULES[_PAST_CLASS[word]] + "。"


def lookup_forms(question: str) -> str | None:
    """Answer only a self-contained request. Everything else stays with the tutor."""
    if not isinstance(question, str) or len(question) > 140:
        return None
    text = unicodedata.normalize("NFKC", question).lower().strip()
    if "\n" in text or "\r" in text:
        return None
    rule = _RULE.search(text)
    if rule:
        text = text[:rule.start()].rstrip()
    match = _S_QUERY.fullmatch(text)
    if match:
        word = match["word"].strip("'\"“”‘’")
        plural = match["form"] == "复数"
        if match["kind"] not in (None, "单词", "名词" if plural else "动词"):
            return None
        sense = (match["sense"] or "").strip("“”")
        if sense and (not plural or sense not in _NOUN_SENSES.get(word, ())):
            return None
        result = _s_form(word, plural)
        if result is None:
            return None
        form, explanation = result
        label = "复数" if plural else "一般现在时第三人称单数形式"
        return f"{word} 的{label}是 {form}。" + (explanation if rule else "")
    match = _QUERY.fullmatch(text)
    if not match:
        return None
    word = match["word"]
    if not word.isalpha():
        word = word[1:-1]
    slots = [_SLOT[name] for name in (match["first"], match["second"]) if name]
    if rule and (rule["add_s"] or len(slots) != 1 or slots[0] >= 2):
        return None
    if len(set(slots)) != len(slots) or min(slots) < 2 <= max(slots):
        return None
    kind = match["kind"]
    note = ""
    if slots[0] < 2:
        if kind == "形容词" or (kind == "规则动词" and word in _IRREGULAR_BASES):
            return None
        if kind == "不规则动词" and word not in _IRREGULAR_BASES:
            return None
        if word == "be":
            forms = ("was 和 were", "been")
            if 0 in slots:
                note = "一般过去时的陈述句中，I 和第三人称单数用 was，you 和复数主语用 were。"
        elif word == "get":
            forms = ("got", "got 和 gotten")
            if 1 in slots:
                note = "英式英语一般用 got。美式英语表示获得或变得时常用 gotten，表示拥有时常用 have got。"
        elif word in VERBS:
            forms = VERBS[word]
            if word == "read":
                note = "原形读 /riːd/，过去式和过去分词读 /red/。"
        else:
            return None
    else:
        if kind not in (None, "单词", "形容词") or word not in _DEGREES:
            return None
        forms = _DEGREES[word]
        if word == "far":
            note = "表示实际距离时两种形式都可以。"
            if 2 in slots:
                note += "表示进一步或更多时用 further，例如 further information。"
        elif word == "old":
            note = "第一种可用于人或事物。第二种常放在亲属称谓前，表示家人之间的长幼。"
            if 2 in slots:
                note += "直接接 than 比较年龄时用 older。"
        elif " 和 " in forms[0]:
            note = "两种形式意思相同，选一种即可，不要叠加。"
    values = [forms[i % 2] for i in slots]
    if (match["count"] or match["two"]) and len(slots) == 1 and " 和 " not in values[0]:
        return None
    labels = ("过去式", "过去分词", "比较级", "最高级")
    body = "，".join(f"{labels[i]}是 {form}" for i, form in zip(slots, values))
    explanation = _past_rule(word, slots[0]) if rule else ""
    return f"{word} 的{body}。" + explanation + note
