"""Noun practice for round three. Each bracket marks one [error/correction]."""

from typing import Iterator, Tuple


_USE_AN = """
I packed [a/an] apple for the trip.
Could I borrow [a/an] eraser?
We saw [a/an] owl in the barn.
Maya drew [a/an] elephant on the board.
He cracked [a/an] egg into the bowl.
You might need [a/an] umbrella today.
I found [a/an] orange at the bottom of my bag.
Do you have [a/an] envelope for this letter?
My brother wants to be [a/an] astronaut.
[A/An] ant crawled across my plate.

She works as [a/an] engineer in Boston.
I got [a/an] email from my coach.
Let's take [a/an] elevator to the top floor.
Dad chopped [a/an] onion for the soup.
We rented [a/an] apartment near the station.
Did you make [a/an] appointment with the dentist?
Ben plays [a/an] instrument in the school band.
They live on [a/an] island off the coast.
I have [a/an] idea for our next project.
[A/An] actor from the show visited our school.

The baby fell asleep in [a/an] old armchair.
I left [a/an] empty cup on the desk.
We caught [a/an] early train to London.
Our room has [a/an] amazing view of the sea.
She told us [a/an] interesting story about her childhood.
Can you give me [a/an] easy example?
There was [a/an] unusual noise in the kitchen.
I need [a/an] extra blanket tonight.
He asked [a/an] important question at the meeting.
[A/An] angry dog chased us down the street.

Have you ever seen [a/an] octopus up close?
Sam ordered [a/an] ice cream cone.
My aunt is [a/an] artist.
We heard [a/an] echo in the tunnel.
Someone called [a/an] ambulance.
Would you like [a/an] avocado with your salad?
I read [a/an] article about sea turtles.
The hotel has [a/an] indoor pool.
She gave me [a/an] excellent tip.
[A/An] unexpected visitor knocked on the door.

The hike took [a/an] hour.
I'd like [a/an] honest answer.
It's [a/an] honor to meet you.
They chose [a/an] heir to the throne.
We sat through [a/an] hour-long lecture.
Tom made [a/an] honest mistake.
The college gave her [a/an] honorary degree.
My grandmother kept [a/an] heirloom quilt in her closet.
He set [a/an] hourly rate for the job.
[A/An] hour passed before the bus arrived.

The doctor ordered [a/an] X-ray of my wrist.
She met [a/an] FBI agent at the airport.
I need [a/an] ID card to enter the building.
He wants to play for [a/an] NBA team.
Could you send me [a/an] MP3 file?
The nurse booked [a/an] MRI scan for Friday.
We installed [a/an] LED light above the sink.
My sister is studying for [a/an] MBA.
Put [a/an] X next to the correct answer.
[A/An] eight-year-old boy won the contest.
"""

_USE_A = """
I spotted [an/a] rabbit in the garden.
Could you lend me [an/a] pencil?
She wore [an/a] blue scarf to school.
We bought [an/a] loaf of bread.
The children built [an/a] sandcastle on the beach.
I need [an/a] ticket to Leeds.
Dad put [an/a] chair by the window.
Are you looking for [an/a] job?
My cousin is [an/a] nurse.
[An/A] bird landed on the fence.

We took [an/a] taxi home.
Please bring [an/a] towel to the pool.
I'd like [an/a] glass of water.
Does this bus stop near [an/a] bank?
She found [an/a] coin under the sofa.
Grandpa taught me [an/a] song.
Let's go for [an/a] walk after lunch.
He has [an/a] guitar in his room.
I sent my friend [an/a] postcard from Rome.
[An/A] little girl waved at us.

They stayed in [an/a] hotel by the lake.
I saw [an/a] horse in the field.
You should wear [an/a] helmet on your bike.
My uncle owns [an/a] house in the mountains.
Can I have [an/a] hint?
We picked [an/a] healthy snack for the trip.
She gave her dad [an/a] hug.
Leo drew [an/a] heart on the card.
We found [an/a] helpful guide at the museum.
[An/A] heavy box fell off the shelf.

We had [an/a] picnic in the park.
I keep [an/a] spare key in my wallet.
They adopted [an/a] puppy last week.
Can you tell me [an/a] funny story?
Mia made [an/a] paper airplane.
He left [an/a] message on my phone.
The team needs [an/a] new captain.
Would you like [an/a] slice of pizza?
She picked [an/a] yellow flower for her mother.
[An/A] young artist painted this wall.

My sister goes to [an/a] university in Canada.
Do you have to wear [an/a] uniform at work?
This map is [an/a] useful tool for hikers.
Each snowflake has [an/a] unique shape.
We watched [an/a] European film last night.
The boys drew [an/a] unicorn on the sidewalk.
She bought [an/a] used bike online.
I forgot to choose [an/a] username.
They joined [an/a] union last year.
[An/A] unit of electricity costs more during peak hours.

We turned onto [an/a] one-way street.
He gave me [an/a] one-word answer.
I booked [an/a] one-hour lesson.
The museum charges [an/a] one-time fee.
She found [an/a] one-dollar bill in her pocket.
This laptop has [an/a] USB port on the left.
My neighbor is [an/a] US citizen.
She applied for [an/a] UK visa.
We saw [an/a] UFO in the movie.
[An/A] one-eyed cat slept on the porch.
"""

_PLURALS = """
I bought two [book/books] at the fair.
We need three [chair/chairs] for our guests.
She keeps four [pencil/pencils] in her bag.
The farmer planted five [tree/trees] along the road.
Can you bring six [cup/cups] to the table?
Leo got seven [card/cards] on his birthday.
There are eight [desk/desks] in the room.
My cousin collected nine [shell/shells] on the beach.
Please wait ten [minute/minutes] before you call back.
The team scored 12 [point/points] in the first half.

Two [dog/dogs] ran across the yard.
We spent three [day/days] in Paris.
Does that building have four [floor/floors]?
My aunt grows five [kind/kinds] of roses.
I saved six [seat/seats] for my friends.
The train stops at 17 [station/stations] along the way.
My little brother is eight [year/years] old.
We played nine [game/games] of chess.
She reads ten [page/pages] before bed.
A dozen eggs cost 4 [dollar/dollars] here.

I put two [spoon/spoons] next to the bowls.
Did you take three [photo/photos] of the same bird?
We watched four [video/videos] in class.
The school has five [piano/pianos].
Six [radio/radios] were on display in the shop.
He ate two [sandwich/sandwiches] for lunch.
We packed three [box/boxes] of toys.
The shop sells four [size/sizes] of gloves.
I got five [email/emails] from her yesterday.
Could you print 20 [map/maps] for us?

They painted two [wall/walls] green.
My dad works from home three [afternoon/afternoons] a week.
The baby slept for four [hour/hours].
We walked 5 [mile/miles] before lunch.
Six [student/students] signed up for the race.
There are seven [color/colors] in a rainbow.
I baked eight [muffin/muffins] this morning.
They ordered nine [pizza/pizzas] for the party.
He counted ten [boat/boats] on the lake.
The bus can carry 40 [passenger/passengers].

I missed two [bus/buses] this morning.
We have three [class/classes] on Friday.
She set four [glass/glasses] on the table.
I wrote down five [address/addresses] in my notebook.
I washed six [dish/dishes] after dinner.
Two [brush/brushes] fell into the paint.
Our school hired three [coach/coaches] last year.
We visited four [beach/beaches] last summer.
The park has five [bench/benches] near the pond.
I packed six [peach/peaches] for the picnic.

Did you see those two [fox/foxes] in the garden?
The boys made three [wish/wishes] at the fountain.
She owns four [watch/watches].
We played five [match/matches] last season.
He took six [quiz/quizzes] online.
Please boil two [potato/potatoes] for dinner.
Mia sliced three [tomato/tomatoes] for the salad.
The story follows four [hero/heroes] on a journey.
I heard two [echo/echoes] in the cave.
We planted three [bush/bushes] by the gate.

The new bridge connects two [city/cities].
She read us three [story/stories] at bedtime.
Four [family/families] share the garden.
Five [baby/babies] were born at the hospital last night.
I need 30 [copy/copies] of this form.
We visited seven [country/countries] in one summer.
The book describes eight [discovery/discoveries].
Our class tried nine [activity/activities] at camp.
There are 10 [library/libraries] in the district.
Can you name two [hobby/hobbies] you enjoy?

I saw three [butterfly/butterflies] above the flowers.
Four [puppy/puppies] were asleep in the basket.
She put five [cherry/cherries] on the cake.
My son has six [toy/toys] in his backpack.
I found two [key/keys] under the mat.
There are three [boy/boys] on the swings.
We saw four [monkey/monkeys] at the zoo.
The teacher showed us five [way/ways] to solve the problem.
Two [donkey/donkeys] pulled the cart.
The waiter carried three [tray/trays] of food.

Two [leaf/leaves] floated down the stream.
We bought three [loaf/loaves] of fresh bread.
The cook sharpened four [knife/knives] before work.
Can you fit five [shelf/shelves] in that closet?
The guide spotted six [wolf/wolves] in the snow.
She cut the melon into two [half/halves].
I packed three [scarf/scarves] for the ski trip.
Four [calf/calves] stood beside the barn.
The firefighters saved 15 [life/lives] that night.
The twins dressed up as two [elf/elves] for the play.

Two [child/children] were playing in the snow.
Our neighbor has three [child/children].
The teacher picked four [child/children] to lead the group.
We saw five [child/children] flying kites.
Can 6 [child/children] sit at this table?
Two [man/men] carried the sofa upstairs.
She saw three [man/men] fishing by the river.
It took four [man/men] to lift the piano.
Five [woman/women] started the club.
The photo shows six [woman/women] in a canoe.

My sister lost two [tooth/teeth] last month.
The baby already has three [tooth/teeth].
I found four [tooth/teeth] in the shark exhibit.
The shelf is five [foot/feet] above the floor.
He jumped six [foot/feet] across the stream.
The gate is 8 [foot/feet] wide.
The kitten chased two [mouse/mice] across the yard.
Three [mouse/mice] ran out of the shed.
The pet shop had four [mouse/mice] for sale.
We watched five [goose/geese] cross the road.

Two [goose/geese] swam toward our boat.
She fed three [goose/geese] at the pond.
The farmer uses two [ox/oxen] to pull the plow.
Three [ox/oxen] rested in the shade.
This tent sleeps four [person/people].
We invited five [person/people] to dinner.
Only 16 [person/people] came to the meeting.
The bus driver helped two [woman/women] with their bags.
Three [woman/women] won medals for our team.
The coach chose eleven [man/men] for the match.
"""


def noun_pairs() -> Iterator[Tuple[str, str, str, str]]:
    """Yield the topic, incorrect sentence, correction and Chinese explanation."""
    groups = (
        ("article", _USE_AN, "后面的词以元音音素开头，所以用 an。"),
        ("article", _USE_A, "后面的词以辅音音素开头，所以用 a。"),
        ("plural", _PLURALS, "数量大于一，可数名词要用复数。"),
    )
    for topic, examples, rule in groups:
        for line in examples.splitlines():
            if not line:
                continue
            before, pair = line.split("[")
            words, after = pair.split("]")
            wrong, right = words.split("/")
            yield topic, before + wrong + after, before + right + after, rule
