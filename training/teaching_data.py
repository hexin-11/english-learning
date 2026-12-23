"""Additional synthetic training cases. No account data or evaluation inputs."""
from examples import turn


# Explicit inflections avoid deriving irregular verbs by string substitution.
# The Chinese verb complement is independent of the tense and pronoun.
_ACTIONS = """
make|makes|made|making|breakfast|做早饭
take|takes|took|taking|the subway|坐地铁
buy|buys|bought|buying|fresh fruit|买新鲜水果
write|writes|wrote|writing|a short story|写短篇故事
drive|drives|drove|driving|to work|开车去上班
ride|rides|rode|riding|a bicycle|骑自行车
read|reads|read|reading|the newspaper|读报纸
wear|wears|wore|wearing|a blue jacket|穿蓝色夹克
eat|eats|ate|eating|noodles|吃面条
drink|drinks|drank|drinking|green tea|喝绿茶
bring|brings|brought|bringing|snacks|带零食
send|sends|sent|sending|an email|发邮件
teach|teaches|taught|teaching|English|教英语
sing|sings|sang|singing|folk songs|唱民歌
run|runs|ran|running|in the park|在公园跑步
swim|swims|swam|swimming|in the pool|在泳池游泳
draw|draws|drew|drawing|pictures|画画
meet|meets|met|meeting|friends|和朋友见面
feed|feeds|fed|feeding|the fish|喂鱼
sell|sells|sold|selling|flowers|卖花
watch|watches|watched|watching|the news|看新闻
wash|washes|washed|washing|the dishes|洗碗
fix|fixes|fixed|fixing|bikes|修自行车
study|studies|studied|studying|French|学法语
carry|carries|carried|carrying|a backpack|背书包
play|plays|played|playing|the guitar|弹吉他
cook|cooks|cooked|cooking|dinner|做晚饭
walk|walks|walked|walking|to school|步行去上学
clean|cleans|cleaned|cleaning|the kitchen|打扫厨房
work|works|worked|working|from home|在家办公
listen|listens|listened|listening|to music|听音乐
practice|practices|practiced|practicing|yoga|练瑜伽
visit|visits|visited|visiting|the museum|参观博物馆
help|helps|helped|helping|the neighbors|帮邻居的忙
paint|paints|painted|painting|the fence|给篱笆刷漆
water|waters|watered|watering|the plants|给植物浇水
bake|bakes|baked|baking|bread|烤面包
dance|dances|danced|dancing|on stage|在台上跳舞
shop|shops|shopped|shopping|online|网购
jog|jogs|jogged|jogging|by the river|在河边慢跑
go|goes|went|going|to the gym|去健身房
do|does|did|doing|the laundry|洗衣服
give|gives|gave|giving|a presentation|做演示
have|has|had|having|lunch at school|在学校吃午饭
spend|spends|spent|spending|time outdoors|在户外活动
build|builds|built|building|model planes|制作飞机模型
cut|cuts|cut|cutting|vegetables|切菜
speak|speaks|spoke|speaking|Spanish|说西班牙语
win|wins|won|winning|prizes|获奖
catch|catches|caught|catching|the early bus|赶早班公交车
order|orders|ordered|ordering|coffee|点咖啡
prepare|prepares|prepared|preparing|for the exam|备考
check|checks|checked|checking|the weather|查看天气
review|reviews|reviewed|reviewing|new words|复习生词
pack|packs|packed|packing|a suitcase|收拾行李箱
collect|collects|collected|collecting|stamps|集邮
plan|plans|planned|planning|a trip|安排旅行
wait|waits|waited|waiting|for the train|等火车
talk|talks|talked|talking|to the teacher|和老师交谈
pay|pays|paid|paying|by card|刷卡付款
"""


def rows(table, count, width):
    values = [line.split("|") for line in table.strip().splitlines()]
    if len(values) != count or not all(len(row) == width and all(row) for row in values):
        raise ValueError("Invalid teaching table")
    return values


def correction(index, wrong, right, rule):
    question = (
        "{} 这样说对吗？解释一下。",
        "请改正这句英语并写出理由。{}",
        "{} 帮我改错。",
        "我写的句子哪里不对？{}",
        "批改句子 {}",
        "{} 为什么不对？",
        "帮我检查一下，{}",
    )[index % 7].format(wrong)
    return turn(question, f"{right} {rule}。", with_tools=index % 5 != 0)


def translate(index, zh, en):
    question = (
        "帮我把{}翻译成英文。",
        "{}，英语怎么说？",
        "翻译成英语，只给译文。{}",
        "我想用英语说{}，怎么表达？",
        "请把这句话译成英文。{}",
        "英文怎么说，{}？",
        "中译英。{}",
    )[index % 7].format(zh)
    return turn(question, en, with_tools=index % 4 != 1)


def action_cases():
    singular = ("She", "He", "My sister", "Tom", "My dad", "Amy", "My brother")
    plural = ("They", "We", "My friends", "The students", "Our neighbors")
    people = (("I", "我"), ("She", "她"), ("We", "我们"), ("He", "他"), ("They", "他们"))
    for i, (base, third, past, ing, obj, zh) in enumerate(rows(_ACTIONS, 60, 6)):
        one = singular[i % len(singular)]
        many = plural[(i // 2) % len(plural)]
        activity = f"{base} {obj}"
        # Contrast subject agreement, do-support and negative constructions.
        if i % 4 == 0:
            yield correction(i, f"{one} {activity} every day.", f"{one} {third} {obj} every day.",
                             f"一般现在时，主语 {one} 是第三人称单数，{base} 要用 {third}")
        elif i % 4 == 1:
            yield correction(i, f"{many} often {third} {obj}.", f"{many} often {activity}.",
                             f"主语 {many} 是复数，一般现在时用动词原形 {base}")
        elif i % 4 == 2:
            yield correction(i, f"{one} don't {activity}.", f"{one} doesn't {activity}.",
                             f"主语 {one} 是第三人称单数，否定用 doesn't，后接动词原形")
        else:
            noun = one if one in ("Tom", "Amy") else one.lower()
            yield correction(i, f"Does {noun} {third} {obj}?",
                             f"Does {noun} {activity}?",
                             f"does 已经体现了人称和数，后面的动词用原形 {base}")

        modal = ("can", "should", "must", "will", "might", "could", "would")[i % 7]
        subject = (one, many, "I", "You", "We")[i % 5]
        wrong = f"to {base}" if i % 3 else third
        yield correction(i + 9, f"{subject} {modal} {wrong} {obj}.", f"{subject} {modal} {activity}.",
                         f"情态动词 {modal} 后直接用动词原形 {base}")

        person, pronoun = people[(i // 3 + 1) % len(people)]
        if i % 3 == 0:
            yield translate(i, f"{pronoun}昨天{zh}了", f"{person} {past} {obj} yesterday.")
        elif i % 3 == 1:
            yield translate(i, f"{pronoun}昨天没{zh}", f"{person} didn't {activity} yesterday.")
        else:
            yield translate(i, f"{pronoun}明天打算{zh}", f"{person} plan{'s' if person in ('She', 'He') else ''} to {activity} tomorrow.")

        person, pronoun = people[(i + 1) % len(people)]
        auxiliary = "am" if person == "I" else "is" if person in ("He", "She") else "are"
        en = f"{person} {auxiliary} {ing} {obj}."
        yield turn(("翻成中文。{}", "{} 中文怎么说？", "英译中，只要译文。{}", "帮我理解这句话。{}")[i % 4].format(en),
                   f"{pronoun}正在{zh}。", with_tools=i % 3 != 0)

        if i % 3 == 0:
            yield turn(f"把 {one} {third} {obj}. 改成一般过去时。", f"{one} {past} {obj}. {base} 的过去式是 {past}。")
        elif i % 3 == 1:
            yield turn(f"{many} {past} {obj}. 这句话的过去时否定形式是什么？",
                       f"{many} didn't {activity}. 一般过去时的否定用 didn't 加动词原形。")
        else:
            ask = many[0].lower() + many[1:]
            yield turn(f"把这句过去时的陈述改成一般疑问句。{many} {past} {obj}.",
                       f"Did {ask} {activity}? 用 did 提问，动词改回原形 {base}。", with_tools=False)

        if i % 3 == 0:
            yield turn(f"口语练习。对方问 What did you do yesterday? 我想说我{zh}了。",
                       f"I {past} {obj}.")
        elif i % 3 == 1:
            yield turn(f"怎么用英语问对方是否经常{zh}？", f"Do you often {activity}?")
        elif base in ("send", "work", "pay", "order", "watch", "meet", "speak", "do"):
            yield turn(f"我想问对方明天是否要{zh}，请给我一句英文。", f"Are you going to {activity} tomorrow?")
        else:
            yield turn(f"想约朋友明天一起{zh}，英语怎么问比较自然？", f"Would you like to {activity} with me tomorrow?")


# Teach a phrase in context, reuse it in translation and practise replying to
# the same situation. The last column is a possible independent next utterance.
_CONVERSATION = """
on time|准时|We got there on time.|我们准时到了那里|Great! Did the show start on time too?
in advance|提前|Should I book in advance?|我应该提前预订吗|Yes, weekends are usually busy.
on foot|步行|Can we get there on foot?|我们可以步行到那里吗|Yes, it's only a ten-minute walk.
out of order|出了故障|The elevator is out of order.|电梯坏了|Let's take the stairs.
at least|至少|It takes at least an hour.|这至少需要一小时|Then we'd better leave now.
by the way|顺便说一下|By the way, I found your scarf.|顺便说一下，我找到你的围巾了|Thanks! Where was it?
as soon as|一……就……|I'll call you as soon as I arrive.|我一到就给你打电话|Thanks. Have a safe trip!
even though|尽管|I went out even though it was snowing.|尽管在下雪，我还是出门了|Were the roads slippery?
unless|除非|I won't go unless you come with me.|除非你陪我去，否则我就不去|All right, I'll come with you.
instead of|而不是|Let's walk instead of taking a taxi.|我们走路吧，别打车了|Good idea. It's a nice day.
on sale|在打折|These shoes are on sale.|这双鞋正在打折|How much are they now?
try on|试穿|Can I try on this coat?|我可以试穿这件大衣吗|Of course. The fitting room is over there.
look for|寻找|Can you help me look for my wallet?|你能帮我找钱包吗|Sure. Where did you last see it?
look after|照看|Could you look after my dog tonight?|你今晚能照看一下我的狗吗|Sure. When should I feed him?
look up|查阅|Let's look up the address.|我们查一下地址吧|I'll check the map.
go over|复习|Can we go over the last question?|我们能再看一遍最后一道题吗|Of course. Which part was confusing?
hand in|提交|When should I hand in the report?|我什么时候交报告|Please send it by Friday.
put off|推迟|Can we put off the meeting until Friday?|我们可以把会议推迟到周五吗|Friday afternoon works for me.
put away|收好|Please put away your toys.|请把玩具收好|Okay. I'll put them in the box.
find out|弄清楚|Did you find out what happened?|你弄清楚发生什么事了吗|Yes. The train broke down.
run out of|用完|We've run out of milk.|我们的牛奶喝完了|I'll get some on my way home.
get along with|与……相处|Do you get along with your roommates?|你和室友们相处得好吗|Yes, we often cook together.
look forward to|期待|I look forward to meeting you.|我期待与你见面|I'm looking forward to it too.
turn down|调低|Could you turn down the music?|你能把音乐声调低一些吗|Sure. Is that better?
turn off|关掉|Did you turn off the lights?|你关灯了吗|Yes, I did.
pick up|接人|Can you pick me up at six?|你能六点来接我吗|Sure. I'll meet you outside.
drop off|送到|Could you drop me off here?|你可以让我在这里下车吗|Of course. I'll pull over.
fill out|填写|Do I need to fill out this form?|我需要填这张表吗|Yes, just the first page.
check in|办理入住|What time can I check in?|我几点可以办理入住|You can check in after three.
check out|退房|When do we have to check out?|我们最晚得什么时候退房|By eleven in the morning.
get off|下车|Where should I get off?|我应该在哪里下车|Get off at the next stop.
get on|上车|Where do we get on the bus?|我们在哪里上公交车|At the stop across the street.
take care of|照顾|Who will take care of the cat?|谁来照顾这只猫|I can feed her every morning.
give up|放弃|I don't want to give up.|我不想放弃|Let's try one more time.
slow down|放慢速度|Could you slow down a little?|你可以稍微慢一点吗|Of course. I'll go more slowly.
speak up|大声一点说|Could you speak up, please?|请你说大声一点好吗|Sure. Can you hear me now?
take turns|轮流|Let's take turns reading aloud.|我们轮流朗读吧|Okay, I'll read the first paragraph.
make sure|确保|Please make sure the door is locked.|请确认门已经锁好|I'll check it now.
keep in touch|保持联系|Let's keep in touch.|我们保持联系吧|I'd love to. Here's my number.
hang out|一起消磨时间|Do you want to hang out later?|你一会儿想一起出去玩吗|Sure. Shall we meet at the cafe?
come back|回来|When will you come back?|你什么时候回来|I'll be back on Sunday.
head for|前往|Let's head for the station.|我们去车站吧|Okay, I'll grab my bag.
on the way|在路上|I'm on the way to the airport.|我正在去机场的路上|Have a good flight!
at the moment|此刻|I'm busy at the moment.|我现在很忙|No problem. I'll call you later.
so far|到目前为止|How do you like the course so far?|到目前为止你觉得这门课怎么样|I'm enjoying it, especially the speaking practice.
right away|马上|Do you need it right away?|你马上就需要它吗|No, tomorrow is fine.
once in a while|偶尔|I eat out once in a while.|我偶尔出去吃饭|What's your favorite restaurant?
from now on|从现在起|I'll be more careful from now on.|从现在起我会更小心|Thanks. I appreciate that.
for a while|一会儿|Can we sit here for a while?|我们可以在这里坐一会儿吗|Sure. Let's rest for a few minutes.
in a hurry|赶时间|Are you in a hurry?|你赶时间吗|Yes, my bus leaves in five minutes.
by accident|不小心|I broke the cup by accident.|我不小心把杯子打碎了|Don't worry. Are you hurt?
on purpose|故意地|I didn't do it on purpose.|我不是故意的|It's okay. Let's clean it up.
out of stock|缺货|That size is out of stock.|那个尺码没货了|When will it be available again?
in cash|用现金|Can I pay in cash?|我可以付现金吗|Yes, we accept cash.
for free|免费|Can I borrow this bike for free?|我能免费借这辆自行车吗|Yes, for the first hour.
take a break|休息一下|Shall we take a break?|我们休息一下好吗|Yes, let's get some coffee.
make a mistake|犯错|Did I make a mistake?|我犯错了吗|Just a small one. Check the last line.
make an appointment|预约|I'd like to make an appointment.|我想预约|Which day would you prefer?
do me a favor|帮我一个忙|Could you do me a favor?|你能帮我一个忙吗|Of course. What do you need?
be interested in|对……感兴趣|Are you interested in art?|你对艺术感兴趣吗|Yes, I love painting.
be good at|擅长|Are you good at cooking?|你擅长做饭吗|I'm pretty good at making soup.
be afraid of|害怕|I'm afraid of heights.|我恐高|Let's stay on the ground floor.
be ready for|准备好迎接|Are you ready for the test?|你准备好考试了吗|Almost. I need to review one more topic.
be used to|习惯于|I'm used to getting up early.|我习惯早起|What time do you usually get up?
used to|过去常常|I used to live near here.|我以前住在这附近|Really? When did you move away?
feel like|想要|Do you feel like going for a walk?|你想去散步吗|Sure. Let me get my shoes.
depend on|取决于|Our plans depend on the weather.|我们的计划取决于天气|Let's check the forecast.
agree with|同意|I agree with your suggestion.|我同意你的建议|Great. Let's try it.
deal with|处理|How should we deal with this problem?|我们应该怎么处理这个问题|Let's find out what caused it first.
in charge of|负责|Who's in charge of this project?|谁负责这个项目|Maria is leading the team.
"""


def conversation_cases():
    for i, (phrase, meaning, en, zh, reply) in enumerate(rows(_CONVERSATION, 70, 5)):
        task = ("用 {} 造句并给出中文意思。", "给我一个含 {} 的日常英语例句，附翻译。",
                "不查词典，举例讲讲 {} 的用法。", "怎么用 {} 说一句话？加上中文。")[i % 4]
        punctuation = "？" if en.endswith("?") else "。"
        yield turn(task.format(phrase), f"{phrase} 在这里表示{meaning}。{en} {zh}{punctuation}", with_tools=i % 3 != 1)
        yield translate(i + 3, zh, en)
        question = ("用英语接一句，不需要翻译。{}", "英语情景对话，对方说 {} 我如何用英语回答？",
                    "继续这段英文对话，只给出我的下一句。{}", "Reply naturally in English. {}")[i % 4]
        yield turn(question.format(en), reply, with_tools=i % 5 != 2)


_REPAIRS = """
I has a question.|I have a question.|I 是第一人称单数，一般现在时用 have
I has two tickets.|I have two tickets.|主语是第一人称 I，has 要改成 have
I has a cold.|I have a cold.|I 是第一人称单数，应说 I have
I has enough time.|I have enough time.|I 作主语时，一般现在时用 have
I has a new job.|I have a new job.|第一人称 I 和 have 搭配
You has a choice.|You have a choice.|第二人称 you 要用 have
They has a meeting today.|They have a meeting today.|主语 they 是复数，用 have
We has plenty of food.|We have plenty of food.|we 是第一人称复数，用 have
The twins has a rabbit.|The twins have a rabbit.|twins 是复数，用 have
My parents has a small shop.|My parents have a small shop.|parents 是复数，用 have
My teacher have a red pen.|My teacher has a red pen.|主语 My teacher 是第三人称单数，一般现在时用 has
He have a ticket.|He has a ticket.|he 是第三人称单数，一般现在时用 has
She have three cousins.|She has three cousins.|she 是第三人称单数，一般现在时用 has
It have a long tail.|It has a long tail.|it 是第三人称单数，一般现在时用 has
Everyone in our class have a desk.|Everyone in our class has a desk.|主语 everyone 是第三人称单数，用 has
Does she has any questions?|Does she have any questions?|does 后面用动词原形 have
He doesn't has a car.|He doesn't have a car.|doesn't 后用原形 have
Did you had breakfast?|Did you have breakfast?|did 已表示过去，后面用动词原形 have
I didn't saw the sign.|I didn't see the sign.|didn't 后接动词原形 see
Where did he went?|Where did he go?|did 后接动词原形 go
I am understand.|I understand.|understand 是实义动词，这里去掉 am
We are agree with her.|We agree with her.|agree 是动词，表示同意时前面不用 are
I very like this song.|I really like this song.|这里修饰 like 用 really
She enjoys to read.|She enjoys reading.|enjoy 后接动词的 ing 形式
They decided going home.|They decided to go home.|decide 后接 to 加动词原形
I look forward to meet them.|I look forward to meeting them.|look forward to 中的 to 是介词，后面用 meeting
I am good at draw.|I am good at drawing.|介词 at 后面要用 drawing
I want buy some milk.|I want to buy some milk.|表达想做某事用 want to 加动词原形
Let me to help you.|Let me help you.|let 后接宾语和动词原形，去掉 to
I must to leave now.|I must leave now.|情态动词 must 后面接动词原形 leave
She can plays the piano.|She can play the piano.|can 后接动词原形 play
I bought a umbrella.|I bought an umbrella.|umbrella 以元音音素开头，前面用 an
He is an university student.|He is a university student.|university 以辅音音素 /j/ 开头，前面用 a
We waited for a hour.|We waited for an hour.|hour 的 h 不发音，开头是元音音素，用 an
I need some informations.|I need some information.|information 是不可数名词，不加 s
She gave me two advices.|She gave me two pieces of advice.|advice 不可数，两条建议用 two pieces of advice
There are three child here.|There are three children here.|child 的复数是 children
How much books do you need?|How many books do you need?|books 是可数名词复数，用 many
How many rice do we need?|How much rice do we need?|这里 rice 不可数，用 much
There is two chairs in the room.|There are two chairs in the room.|two chairs 是复数，用 there are
The news are good.|The news is good.|news 是不可数名词，谓语用 is
She is more taller than me.|She is taller than me.|taller 已经是比较级，不再加 more
This one is more cheaper.|This one is cheaper.|cheaper 已经是比较级，去掉 more
I have seen him yesterday.|I saw him yesterday.|yesterday 是明确的过去时间，用一般过去时 saw
I've lived here since three years.|I've lived here for three years.|three years 是一段时间，用 for
We've known each other for 2019.|We've known each other since 2019.|表示从某一年开始用 since
I am waiting you.|I am waiting for you.|等某人用 wait for someone
We discussed about the plan.|We discussed the plan.|discuss 直接接宾语，不用 about
He arrived to the airport.|He arrived at the airport.|表示到达机场用 arrive at the airport
Can you tell me where is the bank?|Can you tell me where the bank is?|间接问句用陈述语序，主语 the bank 放在 is 前面
"""


def teaching_examples():
    yield from action_cases()
    yield from conversation_cases()
    for i, (wrong, right, rule) in enumerate(rows(_REPAIRS, 50, 3)):
        yield correction(i, wrong, right, rule)
