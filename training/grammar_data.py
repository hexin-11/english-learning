"""Round 3. Separate the task wording from the grammatical evidence in the sentence."""
from collections import Counter
import random
import re

from examples import turn
from expanded_data import data_splits, key, question
from teaching_data import _ACTIONS, rows


# Independent complements for the same verbs as the bilingual dialogue set.
# Past participles are listed explicitly, including forms unlike the past tense.
COMPLEMENTS = """
made|a kite
taken|the night train
bought|a notebook
written|a postcard
driven|to the coast
ridden|a horse
read|a comic book
worn|a striped shirt
eaten|a peach
drunk|some juice
brought|a spare key
sent|a reminder
taught|a dance class
sung|a lullaby
run|along the canal
swum|in the lake
drawn|a map
met|the new coach
fed|the rabbits
sold|a painting
watched|a documentary
washed|the towels
fixed|the lamp
studied|Italian
carried|the boxes
played|the violin
cooked|some rice
walked|to the market
cleaned|the windows
worked|in a bakery
listened|to the radio
practiced|the piano
visited|a farm
helped|a classmate
painted|a portrait
watered|the roses
baked|a cake
danced|in the garden
shopped|at the mall
jogged|around the track
gone|to the beach
done|the shopping
given|a short speech
had|a snack
spent|an hour here
built|a birdhouse
cut|the ribbon
spoken|to the principal
won|a medal
caught|a taxi
ordered|a sandwich
prepared|for a concert
checked|the timetable
reviewed|the notes
packed|a lunch
collected|the tickets
planned|a picnic
waited|at the gate
talked|to the guide
paid|in cash
"""

SINGULAR = ("She", "He", "My cousin", "The teacher", "Lina", "Our friend", "The boy", "Mary", "His sister")
PLURAL = ("They", "We", "The twins", "Our friends", "My classmates", "The sisters", "These students")
SUBJECTS = ("I", "She", "We", "He", "They", "You", "My brother", "The kids", "I", "Nina", "We")
TASKS = (
    "请写出正确的完整句子，并说明理由。{}",
    "{} 能帮我检查语法吗？为什么？",
    "这道改错题该怎么做？{} 请解释规则。",
    "老师，{} 这样写对吗？请给我正确写法和原因。",
    "{} 帮我改错，再用中文说一下依据。",
    "Correct the grammar and explain the rule. {}",
    "请批改我的作业。{} 说明一下理由。",
    "{} 这句话对不对？给出完整句子并解释。",
    "如果有错，请修改并说说为什么。{}",
    "Fix this sentence and explain why. {}",
    "帮我看看 {} 我想听听语法上的理由。",
    "请讲解这句英语并给出正确的句子。{}",
    "{} 为什么这样写不对？怎么改？",
    "小何，改一下这句话并解释原因。{}",
    "我不确定这句话的语法。{} 请写出正确句子，再解释。",
)


def be_pairs():
    states = ("early", "at the library", "ready to leave", "in the kitchen", "nervous",
              "near the station", "at the zoo", "very quiet", "free", "in the front row",
              "happy with the result", "late for practice", "at home", "tired", "in a hurry", "out of town")
    for i, state in enumerate(states):
        one, many = SINGULAR[i % len(SINGULAR)], PLURAL[i % len(PLURAL)]
        for subject, bad, good, rule in [
            ("I", ("is", "are")[i % 2], "am", "一般现在时，第一人称单数 I 和 am 搭配。"),
            (one, "are", "is", "一般现在时，主语是第三人称单数，be 动词用 is。"),
            (many, "is", "are", "一般现在时，主语是复数，be 动词用 are。"),
            ("You", "is", "are", "一般现在时，主语是 you，be 动词用 are。"),
        ]:
            yield "be", f"{subject} {bad} {state}.", f"{subject} {good} {state}.", rule
        for subject, bad, good, rule in [
            (one if i % 3 else "I", "were", "was", "这里描述过去的情况，第一人称或第三人称单数作主语时用 was。"),
            (many if i % 3 else "You", "was", "were", "这里描述过去的情况，主语为 you 或复数时用 were。"),
        ]:
            yield "be", f"{subject} {bad} {state} yesterday.", f"{subject} {good} {state} yesterday.", rule


def possession_pairs():
    things = ("a silver watch", "a new umbrella", "two kittens", "a spare blanket", "an idea",
              "a small garden", "a science project", "two cousins", "a football", "a green cap",
              "a day off", "a warm coat", "three apples", "a camera bag", "a plan", "a big family",
              "a bicycle", "a white scarf", "two goldfish", "a pair of gloves", "a new address",
              "a few questions", "a library card", "a red suitcase")
    for i, obj in enumerate(things):
        one, many = SINGULAR[i % len(SINGULAR)], PLURAL[i % len(PLURAL)]
        for subject, bad, good, rule in [
            ("I", "has", "have", "主语 I 是第一人称单数，一般现在时用 have。"),
            (one, "have", "has", "主语是第三人称单数，一般现在时用 has。"),
            (many, "has", "have", "主语是复数，一般现在时用 have。"),
            ("You", "has", "have", "主语是第二人称 you，一般现在时用 have。"),
        ]:
            yield "agreement", f"{subject} {bad} {obj}.", f"{subject} {good} {obj}.", rule


def verb_pairs():
    entries = rows(_ACTIONS, 60, 6)
    objects = rows(COMPLEMENTS, 60, 2)
    for i, ((verb, third, past, ing, old_obj, _), (participle, obj)) in enumerate(zip(entries, objects)):
        one, many = SINGULAR[i % len(SINGULAR)], PLURAL[i % len(PLURAL)]
        s = SUBJECTS[i % len(SUBJECTS)]
        if verb != "have":
            for subject, bad, good, rule in [
                (one, verb, third, "一般现在时，主语是第三人称单数，实义动词要用第三人称单数形式。"),
                (many, third, verb, "一般现在时，主语是复数，实义动词用原形。"),
                ("I", third, verb, "主语 I 是第一人称，一般现在时实义动词用原形。"),
            ]:
                yield "agreement", f"{subject} {bad} {obj}.", f"{subject} {good} {obj}.", rule

        # Parallel clauses teach that a modal and do-support take the same
        # complement, but the two types of auxiliary play different roles.
        modal = ("can", "should", "must", "will", "might", "could", "would", "may")[i % 8]
        bad = f"to {verb}" if i % 3 else third
        yield ("modal", f"{s} {modal} {bad} {obj}.", f"{s} {modal} {verb} {obj}.",
               "情态动词后直接接动词原形，不加 to。")
        negative = i % 2 == 0
        for aux, subject, wrong in [("does", one, third), ("do", many, third), ("did", s, past)]:
            if wrong == verb:
                continue
            if negative:
                prefix = f"{subject} {aux}n't"
                punctuation = "."
            else:
                lower = subject if subject in ("Nina", "Lina", "Mary", "I") else subject.lower()
                prefix = f"{aux.capitalize()} {lower}"
                punctuation = "?"
            rule = ("助动词 did 已经表示过去，后面的实义动词用原形。" if aux == "did"
                    else "助动词已经体现了人称和数，后面的实义动词用原形。")
            yield "auxiliary", f"{prefix} {wrong} {obj}{punctuation}", f"{prefix} {verb} {obj}{punctuation}", rule
            negative = not negative

        if verb == "paint":
            old_obj = "the garage door"
        for k, (person, complement) in enumerate([(s, obj), (SUBJECTS[(i + 3) % len(SUBJECTS)], old_obj)]):
            be = "am" if person == "I" else "is" if person in ("He", "She", "Nina", "My brother") else "are"
            tail = " now." if (i + k) % 2 else "."
            # A completed event like winning a medal sounds odd in this exercise.
            if verb not in ("win", "spend"):
                yield ("progressive", f"{person} {be} {verb} {complement}{tail}",
                       f"{person} {be} {ing} {complement}{tail}",
                       "这里用现在进行时，be 动词后接现在分词，也就是动词的 ing 形式。")
            if verb != past:
                when = ("yesterday", "last week", "last night", "two days ago")[(i + k) % 4]
                yield ("past", f"{person} {verb} {complement} {when}.",
                       f"{person} {past} {complement} {when}.",
                       f"{when} 表示过去的时间，肯定句用一般过去时，动词要用过去式。")
            if participle != verb and (k == 0 or participle != past):
                helper = "has" if be == "is" else "have"
                wrong = past if participle != past and k == 0 else verb
                yield ("participle", f"{person} {helper} {wrong} {complement}.",
                       f"{person} {helper} {participle} {complement}.",
                       "这里用现在完成时，助动词 have 或 has 后接过去分词。")


def grammar_pairs():
    from noun_grammar import noun_pairs
    yield from be_pairs()
    yield from possession_pairs()
    yield from verb_pairs()
    yield from noun_pairs()


def extra_training():
    rng = random.Random(732)
    counts = Counter()
    for topic, wrong, right, rule in grammar_pairs():
        yield topic, turn(rng.choice(TASKS).format(wrong), f"{right} {rule}", with_tools=rng.random() < .6)
        # Occasionally check a well-formed sentence, using a different prompt.
        counts[topic] += 1
        if counts[topic] % 12 == 0:
            q = rng.choice(("检查这句话的语法，没错就保留原句。{}", "{} 对吗？请解释，不要随意改动。",
                            "Is this correct? Explain why. {}", "这句话需要修改吗？请说说理由。{}"))
            yield "already_correct", turn(q.format(right), f"原句正确。{right} {rule}", with_tools=rng.random() < .6)


def split():
    train, validation = data_splits()
    # Replay the earlier tasks to limit forgetting. Change the wording of
    # the mechanically correlated action prompts without changing labels.
    rng = random.Random(347)
    for i in range(60):
        for offset in (0, 1):
            messages, _ = train[318 + 6 * i + offset]
            match = re.search(r"[A-Za-z][A-Za-z' ]+[.?]", question(messages))
            if not match:
                raise ValueError(question(messages))
            messages[1]["content"] = rng.choice(TASKS).format(match.group())
    extra = list(extra_training())
    return train + [item for _, item in extra], validation, Counter(topic for topic, _ in extra)
