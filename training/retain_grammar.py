"""Single-error contrasts for grammar review, independent of evaluation data."""

from random import Random


_PROMPTS = (
    "老师，这句哪里错了？{} 请改好后说说理由。",
    "{} 能写出正确的整句，再用中文解释一下吗？",
    "帮我检查英语作业。{} 为什么要这样改？",
    "请改正句中的语法错误并解释。{}",
    "{} 这样写对吗？请说明具体错在哪里。",
    "小何，{} 帮我改一下，讲讲原因。",
    "请保留原意，只改有问题的地方，并解释规则。{}",
    "{} 请先写出改好的句子，再解释改动。",
    "Fix the mistake and explain why. {}",
    "{} 这道改错题怎么做？请给出理由。",
    "我写的是 {} 该怎么改？为什么？",
    "{} 请批改这句话，用中文讲一下依据。",
)


# Each row supplies two distinct questions. Keep the other construction correct
# so the explanation has to follow the actual edit, even in similar contexts.
_PAST_ARTICLE = """
I|find|found|an|antique clock in the attic|last winter
We|buy|bought|a|secondhand oven for the cafe|last month
She|send|sent|an|invitation to her neighbors|two days ago
The children|draw|drew|a|unicorn with blue wings|yesterday
My uncle|meet|met|an|old friend at the pier|last Sunday
They|rent|rented|a|house near the golf course|last June
I|take|took|an|overnight bus to Chicago|last Friday
We|see|saw|a|one-legged bird by the canal|yesterday afternoon
Mia|write|wrote|an|essay about whales|last night
The pilot|wear|wore|a|uniform with gold buttons|yesterday morning
He|give|gave|an|honest account of the accident|last week
Our class|visit|visited|a|university in Scotland|last spring
I|eat|ate|an|apple pie at the fair|last Saturday
The band|play|played|a|European folk tune|last night
We|spend|spent|an|hour in the maze|yesterday
My sister|choose|chose|a|useful gift for Dad|three days ago
They|build|built|an|outdoor stage for the festival|last summer
He|lose|lost|a|USB drive on the train|two weeks ago
The club|hold|held|an|open meeting in the hall|last Monday
I|order|ordered|a|one-way ticket to York|yesterday evening
We|hire|hired|an|experienced chef for the event|last month
Sara|bring|brought|a|huge watermelon to the picnic|last weekend
She|design|designed|an|eight-page booklet for the tour|last year
They|make|made|a|wooden arch for the wedding|last April
"""


_PERFECT_PLURAL = """
The hikers have|see|saw|seen|three|wolf|wolves|by the stream
She has|write|wrote|written|two|poem|poems|about her cat
Our dog has|catch|catch|caught|four|mouse|mice|in the garage
We have|take|took|taken|several|child|children|to the aquarium
My son has|lose|lose|lost|two|tooth|teeth|this month
I have|meet|meet|met|three|woman|women|from that village
The farm has|sell|sell|sold|six|goose|geese|this year
They have|choose|chose|chosen|five|man|men|for the rescue team
The artist has|draw|drew|drawn|two|ox|oxen|beside a cart
We have|invite|invite|invited|eight|person|people|to the rehearsal
The puppy has|dig|dig|dug|three|hole|holes|in the lawn
Our neighbors have|grow|grew|grown|ten|tomato|tomatoes|on their balcony
The baby has|break|broke|broken|two|dish|dishes|this week
My aunt has|buy|buy|bought|four|watch|watches|at the market
I have|eat|ate|eaten|six|strawberry|strawberries|today
The twins have|ride|rode|ridden|two|pony|ponies|at the ranch
He has|give|gave|given|three|speech|speeches|this year
The painters have|bring|bring|brought|several|brush|brushes|to the studio
The boys have|throw|threw|thrown|five|ball|balls|over the fence
We have|drink|drank|drunk|two|cup|cups|of hot tea
Leo has|wear|wore|worn|three|uniform|uniforms|this season
She has|sing|sang|sung|four|song|songs|tonight
They have|build|build|built|two|shelf|shelves|for the kitchen
I have|teach|teach|taught|several|class|classes|at this school
"""


_ONGOING = """
I|was|slice|slicing|a cucumber|when the doorbell rang
You|were|feed|feeding|the ducks|when I saw you
He|was|carry|carrying|two heavy bags|when he slipped
We|were|swim|swimming|in the bay|when it started to rain
She|was|tie|tying|her shoes|when the race began
They|were|dig|digging|a hole|when the dog ran off
My father|was|drive|driving|the truck|when the storm hit
The children|were|hide|hiding|behind the curtain|when I came in
One of the boys|was|fly|flying|a kite|when the wind died down
The women|were|sell|selling|fresh flowers|when we arrived
The man in the boots|was|cut|cutting|firewood|when I walked past
Both girls|were|practice|practicing|a duet|when their teacher called
The baby|was|lie|lying|on a blanket|when we entered the room
My cousins|were|run|running|up the stairs|when the lights went out
I|was|look|looking|for my glasses|when you knocked
You|were|write|writing|a letter|when the phone rang
The chef|was|chop|chopping|onions|when the timer went off
The students in the hall|were|wait|waiting|for a bus|when the bell rang
Her brother|was|ride|riding|a scooter|when I waved to him
Tom and Nina|were|dance|dancing|in the yard|when the music stopped
The cat|was|sleep|sleeping|on my coat|when I got home
The men|were|move|moving|a piano|when I opened the door
My grandmother|was|knit|knitting|a sweater|when we stopped by
Our friends|were|plan|planning|a surprise party|when we called
"""


_BE = """
I [is/am] the only adult here.|一般现在时，第一人称单数 I 后用 am。
You [is/are] my favorite singer.|主语是 you，即使只指一个人，一般现在时也用 are。
The box of crayons [are/is] on my desk.|主语的中心词是单数 box，后面的 crayons 不影响谓语，应该用 is。
The keys to this drawer [is/are] missing.|主语的中心词是复数 keys，一般现在时用 are。
Each of the seats [are/is] numbered.|主语是 each，表示每一个，谓语用单数 is。
Those children [is/are] afraid of the dark.|children 是复数，作主语时一般现在时用 are。
The milk in these bottles [are/is] fresh.|主语的中心词 milk 是不可数名词，这里用 is。
My brother and I [am/are] in the same class.|My brother and I 指两个人，作主语时用 are。
I [am/was] at the dentist's yesterday morning.|yesterday morning 指过去，主语 I 的 be 动词要用 was。
You [are/were] very quiet at dinner last night.|last night 表示过去，主语 you 对应的过去式是 were。
The windows [are/were] open last night.|last night 表示过去，复数主语 The windows 要配 were。
The floor [is/was] wet when we arrived.|when we arrived 表示当时的情况，单数主语 The floor 要配 was。
One of my classmates [were/was] absent yesterday.|昨天的情况用一般过去时。主语的中心词是单数 one，所以用 was。
The people on the bus [was/were] asleep at midnight last night.|这里的 people 是复数，描述昨晚的情况用 were。
I [were/was] ten years old when we moved here.|这里陈述过去的事实，主语 I 后用 was。
You [was/were] at the front of the line yesterday.|yesterday 提示用一般过去时，主语 you 要配 were。
"""


_IRREGULAR = """
Two [childs/children] were sharing an umbrella.|two 后用复数，child 的不规则复数是 children。
Have you ever seen three [mouses/mice] in one trap?|three 表示三只，动物 mouse 的复数是 mice。
The girls were feeding several [gooses/geese] by the lake.|several 后要用复数，goose 的复数是 geese。
The dentist checked both of my front [tooths/teeth].|both 指两颗门牙，tooth 的复数是 teeth。
I could feel the sand under both [foots/feet].|both 指双脚，foot 的复数是 feet。
Those [womans/women] have just finished the race.|those 后接复数名词，woman 的复数是 women。
Three [mans/men] were repairing the roof yesterday.|three 后要用复数，man 的复数是 men。
The farmer bought five [sheeps/sheep] at the fair.|five 表示五只。sheep 的单复数同形，复数也写作 sheep。
The children counted six [deers/deer] in the woods.|six 后用复数，deer 的单复数同形，不加 s。
We packed two [knifes/knives] for the camping trip.|two 后要用复数，knife 的复数要把 fe 换成 ves，写作 knives。
She has baked three [loafs/loaves] of bread today.|three 修饰可数名词 loaf，它的复数是 loaves。
Several [leafs/leaves] were floating in the pool.|several 后要用复数，leaf 的复数是 leaves。
"""


_PAST_PERFECT = """
The show had already [began/begun] when we got there.|begin
By the time I woke up, the sun had [rose/risen].|rise
She had [forgot/forgotten] her password before the test started.|forget
The birds had [flew/flown] away by the time I found my camera.|fly
We had never [spoke/spoken] to the owner before we moved in.|speak
The kids had [went/gone] to bed before we got home.|go
I had already [did/done] the dishes when she offered to help.|do
The temperature had [fell/fallen] sharply by the time we reached camp.|fall
"""


def _rows(data):
    for line in data.strip().splitlines():
        yield line.split("|")


def _timed(who, predicate, when, front):
    if not front:
        return f"{who} {predicate} {when}."
    if who not in ("I", "Mia", "Sara", "Tom and Nina"):
        who = who[0].lower() + who[1:]
    return f"{when[0].upper()}{when[1:]}, {who} {predicate}."


def _edits():
    # Alternate the position of the time phrase and the adverb independently
    # of the target rule so that neither predicts the type of correction.
    for i, (who, verb, past, article, obj, time) in enumerate(_rows(_PAST_ARTICLE)):
        front = i % 4 < 2
        yield ("past", _timed(who, f"[{verb}/{past}] {article} {obj}", time, front),
               f"{time} 指过去的时间，肯定句用一般过去时，{verb} 的过去式是 {past}。")
        bad, sound = ("a", "元音") if article == "an" else ("an", "辅音")
        yield ("article", _timed(who, f"{past} [{bad}/{article}] {obj}", time, not front),
               f"不定冠词看后面紧跟的词的发音。{obj.split()[0]} 以{sound}音素开头，所以用 {article}。")

    for i, (who, verb, bad, pp, count, noun, plural, tail) in enumerate(_rows(_PERFECT_PLURAL)):
        aux = who.split()[-1]
        left, right = (who, who + " already") if i % 2 else (who + " already", who)
        yield ("participle", f"{left} [{bad}/{pp}] {count} {plural} {tail}.",
               f"现在完成时中，助动词 {aux} 要和过去分词搭配。{verb} 的过去分词是 {pp}。")
        yield ("plural", f"{right} {pp} {count} [{noun}/{plural}] {tail}.",
               f"{count} 表示不止一个，可数名词 {noun} 要用复数 {plural}。")

    for i, (who, be, verb, ing, obj, when) in enumerate(_rows(_ONGOING)):
        bad = "were" if be == "was" else "was"
        kind = {"I": "第一人称单数", "You": "第二人称"}.get(who, "单数" if be == "was" else "复数")
        front = i % 4 < 2
        yield ("be", _timed(who, f"[{bad}/{be}] {ing} {obj}", when, front),
               f"这里用过去进行时。主语 {who} 是{kind}，be 动词要用 {be}。")
        yield ("progressive", _timed(who, f"{be} [{verb}/{ing}] {obj}", when, not front),
               f"句子描述过去某一刻正在发生的动作，过去进行时的 {be} 后要接 {verb} 的现在分词 {ing}。")

    for topic, data in (("be", _BE), ("plural", _IRREGULAR)):
        for sentence, reason in _rows(data):
            yield topic, sentence, reason
    for sentence, verb in _rows(_PAST_PERFECT):
        pp = sentence.split("/")[1].split("]")[0]
        yield "participle", sentence, f"过去完成时用 had 加过去分词，{verb} 的过去分词是 {pp}。"


def examples():
    """Return (topic, messages without a system prompt, answer, False) records."""
    rng = Random(7147)
    records = []
    for topic, sentence, reason in _edits():
        before, pair = sentence.split("[")
        edit, after = pair.split("]")
        wrong, right = edit.split("/")
        prompt = rng.choice(_PROMPTS).format(before + wrong + after)
        messages = [{"role": "user", "content": prompt}]
        records.append((topic, messages, f"{before}{right}{after} {reason}", False))
    return records
