"""Synthetic grammar contrasts for the text-only teacher. No evaluation imports."""
from random import Random


# Each entry is a base verb, third person singular, past, participle, -ing
# form and a complement usable in both simple and progressive constructions.
_VERBS = """
write writes wrote written writing a book review
make makes made made making lemon cookies
choose chooses chose chosen choosing a new recipe
drive drives drove driven driving the school van
take takes took taken taking a drawing class
draw draws drew drawn drawing a street scene
give gives gave given giving a cooking lesson
eat eats ate eaten eating a bowl of noodles
throw throws threw thrown throwing a ball to the dog
speak speaks spoke spoken speaking to the director
ride rides rode ridden riding a mountain bike
build builds built built building a wooden shelf
wear wears wore worn wearing a name tag
send sends sent sent sending a progress report
sell sells sold sold selling handmade candles
bring brings brought brought bringing snacks to practice
drink drinks drank drunk drinking green tea
sing sings sang sung singing a folk song
swim swims swam swum swimming across the pool
run runs ran run running a training session
teach teaches taught taught teaching a coding workshop
fly flies flew flown flying a model plane
buy buys bought bought buying fresh bread
meet meets met met meeting the new volunteers
work works worked worked working at the flower shop
fix fixes fixed fixed fixing an old radio
carry carries carried carried carrying a folding chair
wash washes washed washed washing the paintbrushes
empty empties emptied emptied emptying the recycling bin
plan plans planned planned planning a hiking trip
wrap wraps wrapped wrapped wrapping a gift
prepare prepares prepared prepared preparing the guest room
"""

_SINGLE = ("Our neighbor", "She", "His aunt", "He", "My oldest cousin", "Emma",
           "The new instructor", "One of the volunteers", "The woman by the door")
_MANY = ("We", "They", "Her parents", "The exchange students", "Ben and Mia",
         "Both assistants", "My younger brothers", "The two apprentices")


def _lower(subject):
    return subject if subject in ("I", "Emma", "Ben and Mia") else subject[0].lower() + subject[1:]


def _verbs():
    for i, entry in enumerate(_VERBS.strip().splitlines()):
        base, third, past, pp, ing, obj = entry.split(maxsplit=5)
        one, many = _SINGLE[i % len(_SINGLE)], _MANY[i % len(_MANY)]
        when = ("every Sunday", "each month", "on Fridays", "every weekend")[i % 4]
        yield ("agreement", f"{one} {base} {obj} {when}.", f"{one} {third} {obj} {when}.",
               f"{when} 表示习惯。一般现在时主语 {one} 是第三人称单数，{base} 要用 {third}。")
        subject, kind = ((many, "复数"), ("I", "第一人称单数"), (many, "复数"),
                         ("You", "第二人称"))[i % 4]
        yield ("agreement", f"{subject} {third} {obj} {when}.", f"{subject} {base} {obj} {when}.",
               f"主语 {subject} 是{kind}，表示习惯时用一般现在时，实义动词用原形 {base}。")

        subject, be, helper = ((one, "is", "has"), (many, "are", "have"), ("I", "am", "have"),
                               (one, "is", "has"), ("You", "are", "have"))[i % 5]
        modal = ("might", "could", "will", "should", "must", "can", "may", "would")[i % 8]
        bad = (third, "to " + base, ing, past, "to " + base)[i % 5]
        yield ("modal", f"{subject} {modal} {bad} {obj}.", f"{subject} {modal} {base} {obj}.",
               f"这里的 {modal} 是情态动词，后面直接接动词原形 {base}，不加 to。")

        # Contrast do-support in present and past questions and negatives.
        for j, (aux, who, wrong, reason) in enumerate([
            ("does", one, third, "已经体现了第三人称单数") if i % 3 else
            ("do", many, third, "和复数主语搭配"),
            ("did", subject, past, "已经表示过去时"),
        ]):
            if (i + j) % 2:
                prefix, suffix = f"{who} {aux}n't", "."
            else:
                prefix, suffix = f"{aux.title()} {_lower(who)}", "?"
            yield ("auxiliary", f"{prefix} {wrong} {obj}{suffix}", f"{prefix} {base} {obj}{suffix}",
                   f"助动词 {aux} {reason}，后面的实义动词用原形 {base}。")

        now = ("right now", "at the moment", "now")[i % 3]
        yield ("progressive", f"{subject} {be} {base} {obj} {now}.", f"{subject} {be} {ing} {obj} {now}.",
               f"{now} 表示动作正在进行。现在进行时用 be 加现在分词，{be} 后要用 {ing}。")
        # Never give a grammatical past participle as the distractor.
        wrong = past if past != pp else base
        adverb = ("already", "never", "just")[i % 3]
        yield ("participle", f"{subject} {helper} {adverb} {wrong} {obj}.",
               f"{subject} {helper} {adverb} {pp} {obj}.",
               f"这是现在完成时。助动词 {helper} 要与过去分词搭配，{base} 的过去分词是 {pp}。")

        time = ("last Tuesday", "yesterday afternoon", "two weeks ago", "last summer",
                "three days ago", "yesterday", "last weekend")[i % 7]
        frame = (f"{time.capitalize()}, {_lower(subject)} {{}} {obj}." if i % 2
                 else f"{subject} {{}} {obj} {time}.")
        yield ("past", frame.format(base), frame.format(past),
               f"{time} 指明了过去的时间。这是一般过去时的肯定句，{base} 的过去式是 {past}。")


_STATES = """
The climbing wall|The climbing walls|too steep for beginners
The train to Dover|Both trains|on time
The gate near the stairs|The side gates|locked
This jacket|These jackets|on sale
Our front window|Both windows|open
My sister's backpack|Their backpacks|on the sofa
The red suitcase|These suitcases|quite heavy
That cafe|Those cafes|popular with students
The new battery|The spare batteries|fully charged
One of the towels|All the towels|still damp
The ticket office|The ticket offices|closed
The puppy in the basket|Both puppies|asleep
The price of the tickets|Ticket prices|too high
The fountain|The fountains|out of order
The road to the hills|The mountain roads|icy
This bench|Those benches|wet
"""


def _be():
    for i, row in enumerate(_STATES.strip().splitlines()):
        one, many, state = row.split("|")
        for subject, kind, present, past, wrong, wrong_past in [
            (one, "第三人称单数", "is", "was", "are", "were"),
            (many, "复数", "are", "were", "is", "was"),
        ]:
            yield ("be", f"{subject} {wrong} {state}.", f"{subject} {present} {state}.",
                   f"主语 {subject} 是{kind}，一般现在时的 be 动词用 {present}。")
            time = ("yesterday", "last Friday", "an hour ago", "last night")[i % 4]
            yield ("be", f"{subject} {wrong_past} {state} {time}.", f"{subject} {past} {state} {time}.",
                   f"{time} 表示过去。主语 {subject} 是{kind}，一般过去时的 be 动词用 {past}。")
    for state in ("in charge of the event", "at the bike shop", "proud of the result", "in row six"):
        for who, bad, good, tense, end in [
            ("I", "are", "am", "一般现在时", ""), ("You", "is", "are", "一般现在时", ""),
            ("I", "were", "was", "一般过去时", " last week"),
            ("You", "was", "were", "一般过去时", " last week"),
        ]:
            yield ("be", f"{who} {bad} {state}{end}.", f"{who} {good} {state}{end}.",
                   f"这里用{tense}。主语是 {who}，be 动词应当用 {good}。")


_INANIMATE = """
The express train|Both express trains|leave|leaves|at noon
The shuttle to the airport|The hotel shuttles|stop|stops|here
This tram|These trams|run|runs|until midnight
Our ferry|The morning ferries|cross|crosses|the harbor
The bus to the museum|The buses downtown|arrive|arrives|on time
The subway line|The new subway lines|connect|connects|the two districts
The bakery on the corner|Both bakeries|open|opens|at six
The town clock|The wall clocks|show|shows|the correct time
This vending machine|These vending machines|accept|accepts|coins
The school cafeteria|Our local cafes|serve|serves|breakfast
The entrance to the gardens|Both entrances|face|faces|the river
The road behind the houses|These paths|lead|leads|to a pond
This fan|These fans|make|makes|a loud noise
The printer in our offices|Our printers|use|uses|black ink
My new phone|Most phones|have|has|a camera
The museum near the docks|Both museums|have|has|free admission
The red bicycle|These bicycles|have|has|wide tires
Each bedroom|All the bedrooms|have|has|a private bathroom
The playground|The smaller playgrounds|have|has|two swings
Each of the vans|The electric vans|have|has|six seats
The station near the shops|Those stations|have|has|luggage lockers
This camping stove|These camping stoves|have|has|two burners
"""


def _things():
    for row in _INANIMATE.strip().splitlines():
        one, many, base, third, tail = row.split("|")
        yield ("agreement", f"{one} {base} {tail}.", f"{one} {third} {tail}.",
               f"{one} 是第三人称单数主语，一般现在时要把 {base} 变成 {third}。")
        yield ("agreement", f"{many} {third} {tail}.", f"{many} {base} {tail}.",
               f"一般现在时中，主语 {many} 是复数，动词用原形 {base}。")


_ARTICLES = """
She ordered|iced latte|元音
We rented|electric scooter|元音
I spotted|injured bird|元音
They found|unmarked path|元音
He bought|orange scarf|元音
We booked|outdoor table|元音
He gave me|honest opinion|元音
We waited for|hour and a half|元音
My aunt has|MBA degree|元音
I sent|SMS message|元音
He designed|X-ray machine|元音
We need|LED bulb|元音
I borrowed|leather wallet|辅音
The guide showed us|hidden cave|辅音
I found|wooden button|辅音
We visited|history museum|辅音
She wore|yellow dress|辅音
He took|short break|辅音
I bought|used textbook|辅音
She has|unique style|辅音
The company needs|European partner|辅音
I saw|one-eyed puppy|辅音
She signed|one-year contract|辅音
He bought|USB keyboard|辅音
"""


_NOUNS = """
I need two|brush|brushes
Dad bought six|peach|peaches
I marked three|box|boxes
They caught five|crab|crabs
She washed four|dish|dishes
I sent two|reply|replies
We visited three|city|cities
He told us several|story|stories
The farmer keeps ten|donkey|donkeys
I lost both|key|keys
We hired three|guide|guides
They rented four|bicycle|bicycles
We saw many|goose|geese
The cat caught two|mouse|mice
She has four|child|children
I interviewed six|woman|women
We met two|man|men
The baby has three|tooth|teeth
He found five|leaf|leaves
I put away two|knife|knives
We added four|shelf|shelves
The baker sliced two|loaf|loaves
We took several|photo|photos
She chopped three|potato|potatoes
"""


def _nouns():
    for entry in _ARTICLES.strip().splitlines():
        left, right, sound = entry.split("|")
        first = right.split()[0]
        good, bad = ("an", "a") if sound == "元音" else ("a", "an")
        yield ("article", f"{left} {bad} {right}.", f"{left} {good} {right}.",
               f"不定冠词要看紧随其后的词的发音。{first} 以{sound}音素开头，前面用 {good}。")
    for entry in _NOUNS.strip().splitlines():
        prefix, one, many = entry.split("|")
        yield ("plural", f"{prefix} {one}.", f"{prefix} {many}.",
               f"{prefix.split()[-1]} 表示不止一个，后面的可数名词 {one} 要用复数 {many}。")


_PROMPTS = (
    "帮我批改这句英语。{} 请写完整句子并解释原因。",
    "请检查语法，有错就改。{} 为什么？",
    "{} 这句话合乎语法吗？讲一下理由。",
    "{} 请给出正确写法和具体依据。",
    "小何，我这样写行吗？{} 能说说原因吗？",
    "Check the grammar and explain your answer. {}",
    "我写了这句话，{} 帮我看看有没有问题，解释一下。",
    "{} 请保留句意，改正语法并说明理由。",
    "请写出完整的正确句子，用中文解释规则。{}",
    "Is this sentence correct? Explain why. {}",
)


def examples():
    """Return (topic, messages without system prompt, target, False)."""
    rng = Random(6032)
    records = []
    for source in (_verbs, _be, _nouns, _things):
        for i, (topic, wrong, right, reason) in enumerate(source()):
            prompt = rng.choice(_PROMPTS).format(wrong)
            records.append((topic, [{"role": "user", "content": prompt}], f"{right} {reason}", False))
            if i % 9 == 3:
                check = rng.choice(_PROMPTS[:7]).format(right)
                records.append(("already_correct", [{"role": "user", "content": check}],
                                f"原句正确。{right} {reason}", False))
    return records
