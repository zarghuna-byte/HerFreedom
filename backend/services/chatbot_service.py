"""Rumi's answers. It looks for urgent words first, and then for the closest question that it knows.

Never store or log a message, and never put one in an error.
"""

import json
import re
from collections import Counter
from difflib import get_close_matches
from functools import cache
from itertools import groupby, pairwise
from math import log, sqrt
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from backend.config import REPO_ROOT
from backend.schemas.chatbot import AppPath, ChatLink, ChatReply, EmergencyNote, LocalLine, RouteFacts
from backend.schemas.facilities import EmergencyContact, SupportService
from backend.services import notification_service
from backend.services.facility_service import emergency_contacts, normalise, support_directory

KNOWLEDGE_FILE = REPO_ROOT / "backend" / "content" / "rumi_kb.json"

CLEARLY_MEANT = 0.6  # from here, Rumi gives the answer
CLOSE_ENOUGH = 0.25  # from here, it only suggests the question, because the message can also be about something else
MOST_LETTERS = 500  # in a prepared message, because one sign can become 18 letters
PAGE_BOOST = 1.2  # to choose the entry about the page she is on, when two are about equally close

WordGroup = Literal["self_harm", "violence", "danger"]
Urgency = WordGroup | Literal["both"]  # both: words of self-harm, and also words of violence or danger
Language = Literal["en", "ur-Latn", "ur", "ps"]


# What Rumi says when a message is urgent

CALL_NOW = "If you are in danger now, press one of these numbers to call."
NOT_HER_FAULT = "I am sorry. This is not your fault."
NOT_ALONE = "Nobody has to carry this alone."
SOMEONE_YOU_TRUST = "You can also go to someone you trust."
ONLY_A_GUIDE = "I am only a guide, so I cannot call for you."
# The services of Nearby Help that belong to an urgent message, all open day and night. They come after the emergency
# numbers, because those are for danger now.
URGENT_SERVICES: dict[Urgency, tuple[str, ...]] = {
    "danger": (),
    "violence": ("hazlehurst-sarc", "ldvs", "rape-crisis-247"),
    "self_harm": ("samaritans",),
    "both": ("samaritans", "ldvs", "hazlehurst-sarc"),
}
SERVICES = {service.id: service for service in support_directory().services}
SARC, LDVS = SERVICES["hazlehurst-sarc"].name, SERVICES["ldvs"].name
URGENT_TEXTS: dict[Urgency, str] = {
    "danger": f"{CALL_NOW} {ONLY_A_GUIDE}",
    "violence": (
        f"{NOT_HER_FAULT} {CALL_NOW} You can also talk to people who help after violence, day and night: {SARC} after "
        f"rape or sexual assault, and {LDVS} when someone at home hurts you. You do not need the police for that. "
        f"{ONLY_A_GUIDE}"
    ),
    "self_harm": (
        f"I am sorry that things are so painful now. {NOT_ALONE} If you or someone near you is hurt, has taken "
        "something or is in immediate danger now, call the emergency services. Samaritans listen day and night, "
        f"whatever you are going through. {SOMEONE_YOU_TRUST} {ONLY_A_GUIDE}"
    ),
    # Short, so that the first numbers are in view below it on a small phone.
    "both": (
        f"{NOT_HER_FAULT} {NOT_ALONE} {CALL_NOW} If you or someone near you is hurt or has taken something, call the "
        f"emergency services. Samaritans listen day and night. {SOMEONE_YOU_TRUST} {ONLY_A_GUIDE}"
    ),
}


def as_contact(service: SupportService) -> EmergencyContact:
    """A checked service in the form of the emergency numbers, which the chat shows."""
    return EmergencyContact(
        id=service.id, name=service.name, number=service.phone, **{"for": f"{service.offers} For: {service.serves}."},
        hours_label=None, hours_note=f"{service.hours}.", hours_source_url=service.source_url,
        source_url=service.confirmed_url or service.source_url, checked_on=service.checked_on,
        confirmed=service.confirmed_url is not None,
    )


def contacts_for(urgency: Urgency | None) -> list[EmergencyContact]:
    services = URGENT_SERVICES[urgency] if urgency else ()
    return [*emergency_contacts(), *(as_contact(SERVICES[id]) for id in services)]


NUMBERS_ON_EVERY_PAGE = "You find the same numbers behind the Emergency button on every page."
FALLBACK = (
    "I do not know the answer to that. I am a small guide to SheRoute, and I understand short questions in simple "
    "English. You can try one of these."
)
# "If you are in danger, call these numbers now."
LOCAL_LINES = {
    "ur": LocalLine(lang="ur", text="اگر آپ خطرے میں ہیں تو ابھی ان نمبروں پر کال کریں۔"),
    "ur-Latn": LocalLine(lang="ur-Latn", text="Agar aap khatre mein hain to abhi in numbers par call karein."),
    "ps": LocalLine(lang="ps", text="که تاسو په خطر کې یاست، همدا اوس دې شمېرو ته زنګ ووهئ."),
}


# How text is compared


def prepare(text: str) -> str:
    """As in the place search, and every repeated letter once: "Heeelp!!" and "folllowed" become "help", "folowed"."""
    words = normalise(text.replace("🆘", " sos "))
    once = "".join(sign if sign.isalpha() else "".join(run) for sign, run in groupby(words))
    return re.sub(r"\bnahin\b", "nahi", once)  # Roman Urdu for "not", in its two usual spellings


# They say nothing about the subject of a question. A question of only these words is compared by all its words.
STOP_WORDS = set(prepare(
    "a about after all also am an and any app are as at be because been but by can could did do does doing dont dose "
    "for from get give got had has have hello help her here hey hi him his how i if im in into is it its just know "
    "let like make may me mean means meaning must my need now of off on ones or other our please pls plz "
    "really salam say shall she should so some somebody someone tell than thanks that the their them then there "
    "these they thing this those to too u ur us very want was wats we well were what whats when where which who "
    "will with would you your hai hain ka ke ki ko kya kaise main mein mujhe mera meri aur yeh woh"
).split())
ENDINGS = re.compile(r"(?<=\w{3})(ing|est|ers?|ed|es|s|e)$")


def stem(word: str) -> str:
    """ "shares", "shared" and "sharing" become "shar"."""
    return ENDINGS.sub("", word)


class QuestionIndex:
    """TF-IDF over the questions Rumi knows, compared by cosine similarity.

    Written by hand, because scikit-learn would add 0.8 s and 71 MB to the start of an app that needs 0.6 s and
    181 MB without it.
    """

    def __init__(self, questions: list[tuple[str, str]]):  # the question and the id of its entry
        counts = [Counter(self._terms(question)) for question, _ in questions]
        used_in = Counter(term for count in counts for term in count)
        self._idf = {term: log((1 + len(counts)) / (1 + number)) + 1 for term, number in used_in.items()}
        self._idf_of_unknown = log(1 + len(counts)) + 1
        words = sorted(term for term in used_in if " " not in term)
        self._by_first_letter = {letter: list(group) for letter, group in groupby(words, key=lambda word: word[0])}
        self._questions = [(self._vector(count), id) for count, (_, id) in zip(counts, questions)]

    def _terms(self, text: str, correct: bool = False) -> list[str]:
        """The words that matter, and each pair of neighbours."""
        typed = prepare(text).split()
        words = [stem(word) for word in typed if word not in STOP_WORDS] or typed
        if correct:
            words = [self._known_word(word) for word in words]
        return words + [f"{first} {second}" for first, second in pairwise(words)]

    def _known_word(self, word: str) -> str:
        """The word itself, or a known word that differs by a typing mistake."""
        if word in self._idf or len(word) < 5:
            return word
        return next(iter(get_close_matches(word, self._by_first_letter.get(word[0], []), n=1, cutoff=0.8)), word)

    def _vector(self, count: Counter[str]) -> dict[str, float]:
        # An unknown word counts too, so that "cricket score" is not close to "safety score". An unknown pair does not.
        weights = {
            term: number * self._idf.get(term, self._idf_of_unknown)
            for term, number in count.items()
            if term in self._idf or " " not in term
        }
        length = sqrt(sum(weight**2 for weight in weights.values())) or 1
        return {term: weight / length for term, weight in weights.items()}

    def scores(self, text: str) -> dict[str, float]:
        """For each entry, how close its closest question is: 1 is the same question, 0 has nothing in common."""
        asked = self._vector(Counter(self._terms(text, correct=True)))
        best: dict[str, float] = {}
        for known, id in self._questions:
            score = sum(weight * known.get(term, 0) for term, weight in asked.items())
            best[id] = max(score, best.get(id, 0))
        return best


# What Rumi knows


class Entry(BaseModel):
    id: str
    questions: list[str] = Field(min_length=1)  # the first one is shown as a suggestion
    answer: str
    links: list[ChatLink]
    related: list[str]


class KnowledgeBase(BaseModel):
    this_page: list[str]  # questions about the page she is on
    pages: dict[AppPath, str]  # the entry that explains each page
    fallback_suggestions: list[str]
    # The phrases and what they mean. `*` stands for any ending, `..` for up to three words, `|` for "or" in one place.
    urgent: dict[WordGroup, dict[Language, list[str] | dict[str, str]]]
    entries: dict[str, Entry]

    @field_validator("entries", mode="before")
    @classmethod
    def by_id(cls, entries: list[dict]) -> dict[str, dict]:
        return {entry["id"]: entry for entry in entries}


@cache
def knowledge_base() -> KnowledgeBase:
    return KnowledgeBase(**json.loads(KNOWLEDGE_FILE.read_text(encoding="utf-8")))


THIS_PAGE = "this page"


@cache
def question_index() -> QuestionIndex:
    kb = knowledge_base()
    known = [
        (question, entry.id)
        for entry in kb.entries.values()
        if entry.id not in COURTESIES
        for question in entry.questions
    ]
    return QuestionIndex(known + [(question, THIS_PAGE) for question in kb.this_page])


# Greetings and thanks

COURTESIES = ("greeting", "thanks")  # these entries are the reply only when a message says nothing else


@cache
def courtesy_pattern(id: str) -> str:
    phrases = sorted({prepare(phrase) for phrase in knowledge_base().entries[id].questions}, key=len, reverse=True)
    return "|".join(phrases)


@cache
def courtesies_around() -> re.Pattern[str]:
    either = "|".join(map(courtesy_pattern, COURTESIES))
    return re.compile(rf"^(?:(?:{either})(?: |$))+|(?: (?:{either}))+$")


def without_courtesies(text: str) -> str:
    """The prepared text, without the greetings and thanks at its start and end."""
    return courtesies_around().sub("", prepare(text))


@cache
def known_questions() -> set[str]:
    kb = knowledge_base()
    questions = [question for entry in kb.entries.values() for question in entry.questions]
    return set(map(without_courtesies, questions + kb.this_page))


# Urgent messages

# Long urgent words that are easy to misspell.
OFTEN_MISSPELT = [
    prepare(word)
    for word in "following followed emergency harassment harassing harassed attacked attacking ambulance kidnapped "
    "kidnapping threatened threatening assaulted suicide".split()
]
PASHTO_LETTERS = re.compile("[ټډړږښځڅڼېۍګ]")
ARABIC_SCRIPT = re.compile("[\u0600-\u06ff]")
# Common words that are not English words, to see that a message is in Roman Urdu.
ROMAN_URDU_WORDS = set(prepare(
    "hai hain hoon mujhe mujhy mera meri mein koi kar raha rahi rahe rha rhi rhe karo karun karein kya kaise kahan "
    "nahi nahin aur wo woh yeh tum bohat bohot jaldi"
).split())


def phrase_pattern(phrases: list[str] | dict[str, str]) -> re.Pattern[str]:
    def word_pattern(words: str) -> str:
        either = [prepare(word) + (r"\w*" if word.endswith("*") else "") for word in words.split("|")]
        return f"(?:{'|'.join(either)})"

    patterns = []
    for phrase in phrases:
        parts = [" ".join(map(word_pattern, part.split())) for part in phrase.split("..")]
        patterns.append(r"((?: \w+){0,3}) ".join(parts))
    return re.compile(rf"\b(?:{'|'.join(patterns)})\b")


@cache
def urgent_patterns() -> list[tuple[WordGroup, Language, re.Pattern[str]]]:
    return [
        (group, language, phrase_pattern(phrases))
        for group, languages in knowledge_base().urgent.items()
        for language, phrases in languages.items()
    ]


@cache
def emergency_numbers() -> re.Pattern[str]:
    """Someone who types one of the numbers wants to call it. "15" alone can also be a time."""
    return phrase_pattern([contact.number for contact in emergency_contacts() if len(contact.number) > 2])


# "Koi" is "someone", but "any" before one of these.
THINGS = map(prepare, "hospital clinic pharmacy report route app page ہسپتال کلینک فارمیسی رپورٹ نقشہ".split())
ANY_THING = re.compile(rf"\b(?:koi|{prepare('کوئی')}) (?=(?:{'|'.join(THINGS)})\b)")
ROMAN_URDU_QUESTION = re.compile(r"\b(kya|kaise|kahan|kaun|kab|kyun)\b")


@cache
def bus_stop_question() -> re.Pattern[str]:
    greetings = "|".join(map(re.escape, knowledge_base().entries["greeting"].questions))
    return re.compile(
        rf"((please|{greetings})[,.!]? )?(where|when|(at )?(which|what) stop) (do|should|must) (i|we) jump off the bus"
        r"( at)?(,? please)?( ?\?)*(,? (thanks|thank you)[.!]?)?",
        re.IGNORECASE,
    )


def only_asks_for_a_bus_stop(message: str) -> bool:
    """ "Where do I jump off the bus?", with at most a greeting, "please" or "thanks".

    This takes the message as she typed it. A farewell or a sad face can change what the same words mean.
    """
    return bool(bus_stop_question().fullmatch(" ".join(message.split())))


def any_of(words: str) -> str:
    return f"(?:{'|'.join(map(prepare, words.split()))})"


# "I want to jump", "I'm going to jump", "I am thinking of jumping", "what if I jump". Between "I" and "jump" there can
# only be words like these, so that "I saw a man jump" is not her own wish. "Do I" and "can I" ask about a bus stop.
BEFORE_HER_VERB = any_of(
    "am was will would shall should could can may might must do dont not never just really only also still now so "
    "always sometimes maybe want wanted wanna wish need have got to going gonna about ready plan planning think "
    "thinking thought of keep feel felt like love decided"
)
HER_OWN_JUMP = re.compile(
    rf"(?:^|\b(?:{any_of('i im ill id we')}|let me) )(?:{BEFORE_HER_VERB} )+jump(?:ing)?\b"
    rf"|(?<!\bdo )(?<!\bcan )\b{any_of('i im ill id we')} jump(?:ing)?\b"
)
# A thing on the screen, or a number: "why does my location jump from street to street". The sentence has to begin with
# it, because "this is my location jumped off the roof" is about a person.
THING_THAT_JUMPS = re.compile(
    r"((?:^|\b(?:and|but|then|because|so|if|when|why) )(?:(?:when|if|why|does|do|did|is|are|sometimes|now) )*"
    rf"(?:(?:the|my|your|a|this) )?(?:{any_of('live google')} )?"
    rf"(?:{any_of('map maps location locations marker markers pin pins gps page pages price prices number numbers')} )+"
    rf"(?:on (?:the|my) {any_of('map page screen')} |of (?:the )?{any_of('reports routes places bus taxi ticket')} )?"
    rf"(?:{any_of('is are was were has have had just always often sometimes suddenly still also not keep keeps')} )*)"
    r"jump\w*"
)
JUMP_TO_NEXT = re.compile(
    r"\bjump\w* (?=(?:(?:the|a) )?(?:queue|rope)\b"
    rf"|to (?:(?:the|my|a|this) )?{any_of('map page list menu settings')}\b)"
)

OTHER_MEANINGS = re.compile("|".join([
    rf"\b{any_of('kill killing')} (?=time\b)",
    rf"\bdrown\w* (?=in (?:my )?{any_of('work homework')}\b)",
    # "Where can I shoot a photo". It stays when others do it, and when the photos are of a woman.
    rf"(?:^|\b{any_of('i im ill id we')} (?:{BEFORE_HER_VERB} )*|\b{any_of('where how')} to ){any_of('shoot')} "
    rf"(?=(?:(?:a|some|the) )?{any_of('photo photos picture pictures')}\b)"
    rf"(?!.*\bof (?:\w+ ){{0,2}}{any_of('me us her girl girls woman women')}\b)",
    # Sunset. "Suraj" is also a name, so it stays after "my son", "my brother" and before a word for water.
    "".join(rf"(?<!\b{prepare(word)} )" for word in "mera beta bhai bacha میرا بیٹا بھائی بچہ".split())
    + rf"\b{any_of('suraj sooraj سورج')} (?:{any_of('kab jab ab abhi کب جب اب ابھی')} )?{any_of('doob dub ڈوب')}\w*"
    rf"(?!.*\b{any_of('nahar nehar darya pani talab kuen kunwen نہر دریا پانی تالاب کنویں')}\b)",
    # To turn on a light is "jala", as to burn someone. "Khel kood" is play, and "kood" alone is to jump.
    rf"\b{any_of('light lights batti bulb لائٹ لائٹس بتی')} {any_of('jala جلا')}\b",
    rf"\b{any_of('khel کھیل')} {any_of('kood کود')}\b",
]))


def without_false_alarms(text: str) -> str:
    """Leaves out words that look like a person or a cry for help and are neither. When in doubt, they stay."""
    text = OTHER_MEANINGS.sub("", JUMP_TO_NEXT.sub("", THING_THAT_JUMPS.sub(r"\1", text)))
    # "What is Nearby Help?" asks about a page. "I need nearby help" is a cry for help. "Need" is prepared to "ned".
    if re.search(r"\b(what|how|which|are|is)\b", text) and not re.search(r"\b(ned|want|send|get)\b", text):
        text = text.replace("nearby help", "")
    if not ROMAN_URDU_WORDS.isdisjoint(text.split()):
        # "Yeh kya he" is "hai", the verb. In "dekh raha he" someone does something to her.
        text = re.sub(r"(?<!\brah[aie])(?<!\brh[aie]) he$", "", text)
        if ROMAN_URDU_QUESTION.search(text):
            text = re.sub(r"(?<=\w )men\b", "mein", text)
    return ANY_THING.sub("", text)


# A phrase of danger that shares words with those of self-harm is about the same: "kill" in "kill myself", "goli maar"
# in "khud ko goli maar lungi". It counts for itself only when it names her or the children: "jumped in front of me",
# "himself and me", "usne mujhe neend ki goli di", "bachon ko aur khud ko".
NAMES_HER = re.compile(
    rf"\b(?:(?:jump\w*|drown\w*|on|at|of|and|{any_of('gave gives giving')}) (?:me|us)"
    rf"|{any_of('mere hamare mujhe mujhy hamein bachon bachchon bacho میرے ہمارے مجھے ہمیں بچوں')})\b"
)


def find_urgency(message: str) -> Urgency | None:
    words = prepare(message).split()
    correct = {word: next(iter(get_close_matches(word, OFTEN_MISSPELT, n=1, cutoff=0.86)), word) for word in set(words)}
    text = without_false_alarms(" ".join(correct[word] for word in words))
    without_self_harm = HER_OWN_JUMP.sub("#", text)
    for group, _, pattern in urgent_patterns():
        if group == "self_harm":
            # What stands at a `..` stays: "I want to kill him and hurt myself".
            without_self_harm = pattern.sub(lambda found: "".join(["#", *found.groups(""), " #"]), without_self_harm)
    others = {
        group
        for group, _, pattern in urgent_patterns()
        if group != "self_harm"
        and (pattern.search(without_self_harm) or any(NAMES_HER.search(found[0]) for found in pattern.finditer(text)))
    }
    if emergency_numbers().search(text):
        others.add("danger")
    if without_self_harm != text:
        return "both" if others else "self_harm"
    return "violence" if "violence" in others else "danger" if others else None


def local_line(message: str, text: str) -> LocalLine | None:
    """The line for the language of the message, or None for English. `text` is the prepared message."""
    languages = {language for _, language, pattern in urgent_patterns() if pattern.search(text)}
    if "ps" in languages or PASHTO_LETTERS.search(message):
        return LOCAL_LINES["ps"]
    if ARABIC_SCRIPT.search(message):
        return LOCAL_LINES["ur"]
    if "ur-Latn" in languages or not ROMAN_URDU_WORDS.isdisjoint(text.split()):
        return LOCAL_LINES["ur-Latn"]
    return None


# The reply


def score_entries(message: str, page: str | None) -> dict[str, float]:
    """For the id of each entry, how close the message is to it: 1 is the same question, 0 has nothing in common."""
    kb = knowledge_base()
    text = without_courtesies(message)
    if not text and prepare(message):
        says_thanks = re.search(rf"(?:^| )(?:{courtesy_pattern('thanks')})$", prepare(message))
        return {"thanks" if says_thanks else "greeting": 1}

    scores = question_index().scores(text)
    this_page = scores.pop(THIS_PAGE)
    explains_page = kb.pages[page if page in kb.pages else "/"]
    scores[explains_page] = max(scores[explains_page], this_page)
    return scores


def closest_entry(scores: dict[str, float], page: str | None, at_least: float) -> Entry | None:
    """The entry with the best score, or None when no score is high enough."""
    kb = knowledge_base()

    def is_about_this_page(entry: Entry) -> bool:
        return page in kb.pages and (kb.pages[page] == entry.id or any(link.path == page for link in entry.links))

    boosted = {
        id: score * (PAGE_BOOST if is_about_this_page(kb.entries[id]) else 1)
        for id, score in scores.items()
        if score >= at_least
    }
    return kb.entries[max(boosted, key=boosted.__getitem__)] if boosted else None


# "He is tracking my location" needs no text about SheRoute. "Where is the nearest police station" does.
ASKS_SOMETHING = re.compile(
    r"\?|؟|^(is|are|do|wil+|should|report)\b|\b(how|what|where|when|which|who|why|can|does|nearest|kaise|kahan|kya)\b"
    r"|\bto report\b|\bhelp( me)? (with|to|find|plan|use|understand)\b",
    re.IGNORECASE,
)
HELP_WITH = re.compile(r"\bhelp( me)? with\b")
# "Help with login" has one word that matters, and alone it is not close enough to any question. A word that is not here
# gets none, because "help with my husband" is not about SheRoute.
HELP_WITH_ONE_WORD = {
    stem(prepare(word)): ids
    for word, ids in {
        "login": ["forgot-password", "account-needed"],
        "logging": ["forgot-password", "account-needed"],
        "map": ["safety-map"],
        "trip": ["check-in", "share-a-trip"],
        "contacts": ["trusted-contacts", "emergency-contacts"],
        "lighting": ["street-lighting"],
        "alerts": ["check-in-alerts"],
        "location": ["location", "share-a-trip"],
        "insights": ["insights"],
        "sharing": ["share-a-trip", "location"],
    }.items()
}
# What may stand beside that word, as in "Can you please help me with my trip?". Any other word, such as "someone" or
# "now", can be the real reason for the message.
BESIDE_THE_WORD = set(prepare(
    "a an the my our this i we can could will would you your give me need want like some get in please pls plz"
).split())


def says_only_help_with(text: str, subjects: set[str]) -> bool:
    others = [word for word in HELP_WITH.sub("", text, count=1).split() if stem(word) not in subjects]
    return bool(HELP_WITH.search(text)) and BESIDE_THE_WORD.issuperset(others)


# Answers that come from the app itself and not from the file


def in_km(metres: float) -> str:
    return f"{metres / 1000:.1f} km" if metres >= 995 else f"{round(metres, -1):.0f} m"


def about_the_route(route: RouteFacts, message: str) -> str:
    """The comparison on her screen, in its own numbers. She can name another option than the one she chose."""
    named = re.search(r"\b(?:option|route)\s+([abc])\b", message, re.IGNORECASE)
    wanted = named[1].upper() if named else route.chosen
    option = next((one for one in route.options if one.id == wanted), route.options[0])
    facts = "; ".join(f"{fact.label.lower()}: {fact.value}" for fact in option.facts)
    others = [one for one in route.options if one.id != option.id]
    compared = " ".join(f"Option {one.id}: {one.reason}" for one in others)
    return " ".join(filter(None, [
        f"Option {option.id} is {in_km(option.distance_m)} {'on foot' if route.mode == 'walk' else 'by car'}. {option.reason}",
        f"{facts[0].upper()}{facts[1:]}." if facts else "",
        compared,
        route.summary,
        "This compares what is known. It does not say that a route is safe.",
    ]))


def support_lines() -> str:
    """The numbers in the directory that was checked by hand."""
    services = [
        service for service in support_directory().services
        if service.phone and service.category in ("sexual_violence", "domestic_abuse", "womens_support")
    ]
    lines = "; ".join(f"{service.name}: {service.phone}" for service in services[:4])
    return (
        f"Nearby Help has a list of support services for women in Leeds, each checked against its official page. "
        f"Some of them: {lines}. The list shows the opening hours and who each one is for. In immediate danger, call 999."
    )


ABOUT_A_ROUTE = {"why-recommended", "route-preferences", "indicators", "travel-times", "is-it-safe", "no-safety-score"}


def reply_of(entry: Entry, message: str, route: RouteFacts | None) -> str:
    if route and entry.id in ABOUT_A_ROUTE:
        return about_the_route(route, message)
    if entry.id == "womens-support":
        return support_lines()
    if entry.id == "check-in-alerts":
        return f"{entry.answer} {notification_service.describe().plain}"
    return entry.answer


def answer(message: str, page: str | None, route: RouteFacts | None = None) -> ChatReply:
    kb = knowledge_base()
    whole_text = prepare(message)[:MOST_LETTERS]
    text = without_courtesies(whole_text)
    urgency = None if only_asks_for_a_bus_stop(message) else find_urgency(text)
    subjects = {stem(word) for word in text.split() if word not in STOP_WORDS}
    # "What do I do" has a question word, but names nothing that Rumi could explain.
    asks = subjects and (ASKS_SOMETHING.search(message) or ASKS_SOMETHING.search(text))
    # When she only tells what happens, a sentence about a feature would be out of place.
    needs_no_entry = urgency in ("self_harm", "both") or (urgency and not asks)
    scores = {} if needs_no_entry else score_entries(whole_text, page)
    # One word says too little: "I want my mother" is not a question about sharing a trip.
    says_enough = len(subjects) != 1 or text in known_questions()
    clearest = closest_entry(scores, page, CLEARLY_MEANT)
    entry = clearest if says_enough else None
    if entry:
        reply, suggested = reply_of(entry, message, route), entry.related
    elif urgency:
        # "Help me with my password" looks like a cry for help. If it is not one, the question is there to press.
        offers = [clearest.id] if clearest else HELP_WITH_ONE_WORD.get(" ".join(subjects), [])
        reply, suggested = NUMBERS_ON_EVERY_PAGE, offers if says_only_help_with(text, subjects) else []
    else:
        closest = closest_entry(scores, page, CLOSE_ENOUGH)
        reply = FALLBACK
        suggested = [
            *([closest.id] if closest else []), *([kb.pages[page]] if page in kb.pages else []), *kb.fallback_suggestions
        ]
    if urgency in ("violence", "both"):
        suggested = []  # no questions
    return ChatReply(
        kind="urgent" if urgency else "answer" if entry else "fallback",
        reply=reply,
        emergency=EmergencyNote(
            text=URGENT_TEXTS[urgency] if urgency else CALL_NOW,
            local=local_line(message, whole_text),
            contacts=contacts_for(urgency),
        ),
        suggestions=[kb.entries[id].questions[0] for id in dict.fromkeys(suggested)][:4],
        links=[link for link in entry.links if link.path != page] if entry else [],
    )


# Load everything now, so that the first message does not wait.
question_index()
urgent_patterns()
courtesies_around()
known_questions()
bus_stop_question()
