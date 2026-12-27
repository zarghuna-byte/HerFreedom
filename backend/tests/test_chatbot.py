"""Rumi's answers: urgent messages first, then the closest entry, then the fallback."""

import json
import logging
import re
import time
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient

from backend.config import REPO_ROOT
from backend.schemas.chatbot import APP_PATHS
from backend.services import chatbot_service
from backend.services.chatbot_service import CLOSE_ENOUGH, Entry, answer, closest_entry, knowledge_base, score_entries
from backend.services.facility_service import emergency_contacts
from backend.services.report_service import KEEP_MODERATED_TEXT, KEEP_PENDING_TEXT
from backend.services.trip_service import CLOSES_AFTER, KEPT_AFTER_THE_END

FRONTEND_CONTENT = REPO_ROOT / "frontend" / "src" / "content"
CONTACTS_FILE = FRONTEND_CONTENT / "emergency-contacts.json"

EXAMPLE_QUESTIONS = {
    "How does SafeRoute work?": "how-saferoute-works",
    "What does this safety score mean?": "no-safety-score",
    "Why is this route recommended?": "why-recommended",
    "How can I report an incident?": "how-to-report",
    "What does historical incident data mean?": "historical-data",
}

# The blueprint's list of what Rumi is responsible for.
RESPONSIBILITIES = {
    "what each feature does": [
        "command-center", "how-saferoute-works", "safety-map", "risk-intelligence", "nearby-help", "check-in",
        "community-reports", "insights", "settings",
    ],
    "route planning": ["plan-a-route", "route-preferences", "why-recommended"],
    "safety indicators": ["no-safety-score", "indicators", "data-coverage"],
    "sending a report": ["how-to-report", "report-anonymous", "report-review"],
    "nearby facilities": ["nearby-help", "find-a-place", "places-not-verified"],
    "historical data and current conditions": ["historical-data", "live-conditions"],
    "privacy and location": ["location", "privacy", "map-pictures"],
    "first visit": ["about-sheroute", "first-steps", "about-rumi"],
}


def find_entry(message: str, page: str | None = None) -> Entry | None:
    return closest_entry(score_entries(message, page), page, CLOSE_ENOUGH)


def entry_id(message: str, page: str | None = None) -> str | None:
    entry = find_entry(message, page)
    return entry and entry.id


def entry_text(id: str) -> str:
    return knowledge_base().entries[id].answer


def entry_given(message: str, page: str | None = None) -> str | None:
    """The id of the entry that is the reply, or None when the reply is another text."""
    reply = answer(message, page).reply
    return next((entry.id for entry in knowledge_base().entries.values() if entry.answer == reply), None)


def ask(client: TestClient, message: str, **values):
    return client.post("/api/chatbot/message", json={"message": message} | values)


# The example questions and the knowledge base


@pytest.mark.parametrize("page", [None, *APP_PATHS])
@pytest.mark.parametrize(("question", "id"), EXAMPLE_QUESTIONS.items())
def test_the_example_questions_find_their_entry_on_every_page(question, id, page):
    assert entry_id(question, page) == id
    reply = answer(question, page)
    assert (reply.kind, reply.reply) == ("answer", entry_text(id))


def test_the_landing_page_and_rumi_give_the_same_answers():
    """`rumi-samples.json` is the text to change. The knowledge base repeats it."""
    samples = json.loads((FRONTEND_CONTENT / "rumi-samples.json").read_text(encoding="utf-8"))
    assert {sample["question"]: sample["id"] for sample in samples} == EXAMPLE_QUESTIONS
    for sample in samples:
        assert answer(sample["question"], None).reply == sample["answer"]


def test_the_chat_opens_with_rumis_greeting_and_questions_that_have_an_answer():
    welcome = json.loads((FRONTEND_CONTENT / "rumi-welcome.json").read_text(encoding="utf-8"))
    assert entry_text("greeting").startswith(welcome["greeting"])
    assert welcome["questions"]
    for page in (None, *APP_PATHS):
        for question in welcome["questions"]:
            assert answer(question, page).kind == "answer", (page, question)


def test_no_two_entries_have_the_same_id():
    ids = [entry["id"] for entry in json.loads(chatbot_service.KNOWLEDGE_FILE.read_text(encoding="utf-8"))["entries"]]
    assert len(ids) == len(set(ids)) == len(knowledge_base().entries)


def test_the_knowledge_base_covers_every_responsibility():
    entries = knowledge_base().entries
    assert len(entries) >= 25
    assert {id for ids in RESPONSIBILITIES.values() for id in ids} <= set(entries)
    assert set(EXAMPLE_QUESTIONS.values()) <= set(entries)


def test_every_question_in_the_knowledge_base_finds_its_own_entry():
    wrong = {
        question: found
        for entry in knowledge_base().entries.values()
        for question in entry.questions
        if (found := entry_id(question)) != entry.id
    }
    assert wrong == {}


@pytest.mark.parametrize("page", [None, *APP_PATHS])
def test_every_suggestion_is_a_question_that_rumi_can_answer(page):
    entries = knowledge_base().entries
    messages = ["zzz", *(entry.questions[0] for entry in entries.values())]
    suggestions = {suggestion for message in messages for suggestion in answer(message, page).suggestions}
    assert suggestions
    for suggestion in suggestions:
        reply = answer(suggestion, page)
        assert reply.kind == "answer", suggestion
        assert suggestion == find_entry(suggestion, page).questions[0]


def test_an_answer_does_not_suggest_its_own_question():
    for entry in knowledge_base().entries.values():
        reply = answer(entry.questions[0], None)
        assert entry.questions[0] not in reply.suggestions
        assert len(reply.suggestions) <= 4


def test_no_phone_number_in_the_knowledge_base():
    text = json.dumps(knowledge_base().model_dump(), ensure_ascii=False)
    # 30 reports, 250 metres, 12 hours. Other digits can only be a mistake.
    assert set(re.findall(r"\d+", text)) == {"30", "250", "12"}
    for contact in emergency_contacts():
        assert contact.number not in text, contact.name


def test_answers_are_short():
    for entry in knowledge_base().entries.values():
        assert len(entry.answer) <= 520, entry.id


def test_the_answers_keep_to_what_sheroute_really_does():
    assert "does not give a safety score" in entry_text("no-safety-score")
    assert "does not reach the police" in entry_text("how-to-report")
    assert "first of the month" in entry_text("report-review")
    assert "balanced" in entry_text("why-recommended")
    assert "Demo: no message was sent." in entry_text("check-in-alerts")
    risk = entry_text("risk-intelligence")
    assert "police-recorded injury collisions from Great Britain" in risk
    assert "macro-F1" in risk and "K-Means" in risk and "Isolation Forest" in risk
    assert "do not measure harassment or personal safety" in risk
    assert "not a confirmed refuge" in entry_text("places-not-verified")
    assert "does not mean lower risk" in entry_text("no-reports")


def test_the_answers_fit_the_finished_pages():
    overview = entry_text("command-center")
    assert "near you" not in overview  # it asks for no location
    assert "saved routes" not in overview
    assert "your open trip, and your recent routes if route history is on" in overview
    for name in ("SafeRoute", "Nearby Help", "Safety Check-in"):
        assert name in overview
    assert "As soon as there are public reports, you can download them" in entry_text("insights")
    # `Reminders` of Safety Check-in, and its only button that changes the arrival time
    assert "only while you look at SheRoute in the same tab" in entry_text("check-in")
    assert "add fifteen minutes to the arrival time" in entry_text("check-in")
    assert "When your arrival time has passed, a text at the top of the page reminds you" in entry_text("check-in")
    assert "your recent routes are in the Command Center" in entry_text("route-history")
    # The link names only the destination.
    assert (
        "Directions beside a listed place opens openstreetmap.org with that place as the destination. "
        "You type your start there."
    ) in entry_text("nearby-help")
    # `cost_factor` in route_service.py: a street that is not known counts halfway.
    assert "halfway between one with a walkway and one without" in entry_text("data-coverage")
    assert "Only moderators and whoever runs SheRoute can read what you write" in entry_text("report-anonymous")
    # The search weighs length against walkways, so the recommended route can have fewer of them than another.
    assert "So another route can have more mapped walkways." in entry_text("why-recommended")
    assert "It fits the preference" not in entry_text("why-recommended")
    assert entry_text("trips-kept").startswith("You cannot delete a single trip in the app.")
    assert "sign out" in entry_text("settings")
    assert "press Minimise" in entry_text("chat-privacy")
    assert "I've arrived" in entry_text("check-in")
    assert "call them, or send them the trip link" in entry_text("check-in-alerts")


def test_the_map_has_opening_hours_for_very_few_places():
    assert "The map has them for very few places" in entry_text("opening-hours")
    places = json.loads((REPO_ROOT / "data" / "geographic" / "facilities.json").read_text(encoding="utf-8"))
    assert sum(bool(place.get("opening_hours")) for place in places) < len(places) / 10


def test_no_answer_says_what_is_not_true():
    text = " ".join(entry.answer for entry in knowledge_base().entries.values())
    assert "never makes a route look better" not in text and "never counted as good news" not in text
    assert "Only moderators see" not in text


def test_no_answer_begins_with_yes_or_no():
    """Each answer belongs to several questions, and one word cannot be right for all of them."""
    starts = {entry.id: entry.answer.split()[0].strip(".,") for entry in knowledge_base().entries.values()}
    assert {id for id, word in starts.items() if word in {"Yes", "No", "Hardly", "Not", "Never", "Only"}} == set()


@pytest.mark.parametrize("page", [None, "/app", "/app/help"])
@pytest.mark.parametrize("message", [
    "Is there a hospital open near me?", "which hospital is open now", "are hospitals open now",
    "is lady reading hospital open", "is the pharmacy open now", "is the clinic open", "is the hospital closed",
    "are the opening hours correct", "what time does the pharmacy open", "hospital khula hai",
    "kya hospital abhi khula hai", "kaunsa hospital khula hai", "pharmacy khuli hai",
])
def test_a_question_about_an_open_place_is_never_answered_with_no(message, page):
    reply = answer(message, page)
    assert entry_given(message, page) == "opening-hours"
    assert reply.reply.startswith("SheRoute cannot tell you if a place is open now.")
    for part in ("can be wrong", "Call the place before you go", "needs an ambulance, press Emergency"):
        assert part in reply.reply
    assert [link.path for link in reply.links] == ([] if page == "/app/help" else ["/app/help"])


@pytest.mark.parametrize(("message", "id"), [
    ("how do i delete my report", "delete-a-report"),
    ("can i delete my report", "delete-a-report"),
    ("how long do you keep reports", "delete-a-report"),
    ("report delete karo", "delete-a-report"),
    ("how long are trips kept", "trips-kept"),
    ("how long do you keep my trips", "trips-kept"),
    ("when are my trips deleted", "trips-kept"),
    ("what happens if i do not arrive", "check-in-alerts"),
    ("what happens if i dont arrive", "check-in-alerts"),
    ("does sheroute tell the police", "police-and-reports"),
    # These had their answer before, and keep it.
    ("is there a hospital near me", "find-a-place"),
    ("nearest hospital", "find-a-place"),
    ("delete my account", "export-and-delete"),
    ("how do i report", "how-to-report"),
    # The new entries are close to these, but they are about something else.
    ("pharmacy near me", "find-a-place"),
    ("where is lady reading hospital", "find-a-place"),
    ("how long do you keep my data", "privacy"),
    ("how do i delete my data", "export-and-delete"),
    # "Close" is also about the chat, a trip, a link, an account and what is near.
    ("close the chat", "chat-privacy"),
    ("how do i close the chat", "chat-privacy"),
    ("when does the link close", "share-a-trip"),
    ("when does my trip close", "trips-kept"),
    ("how do i close a trip", "check-in"),
    ("how do i close my account", "export-and-delete"),
    ("closest hospital", "find-a-place"),
    ("is the road closed", "live-conditions"),
    ("is the road open", "live-conditions"),
    ("is the road safe now", "is-it-safe"),
    ("how do i open the map", "safety-map"),
    ("where is my open trip", "command-center"),
    # "Delete" and "take" are not only about reports and trips.
    ("can i take back my report", "delete-a-report"),
    ("how do i delete my routes", "route-history"),
    ("how do i delete this chat", "chat-privacy"),
    ("chat delete karo", "chat-privacy"),
    ("is the chat gone when i reload", "chat-privacy"),  # "reload" was read as "road"
    ("mera data delete karo", "export-and-delete"),
    ("how long does the route take", "travel-times"),
    ("how long will the walk take", "travel-times"),
    ("can anyone open my trip link", "share-a-trip"),
    ("can i change my name", "settings"),
    ("is the medical store open", "opening-hours"),
    ("is the pharmacy closed", "opening-hours"),
    ("hospital kab khulta hai", "opening-hours"),
    ("aspatal khula hai", "opening-hours"),
    ("clinic khuli hai", "opening-hours"),
    ("24 hour pharmacy", "opening-hours"),
    ("hospital timings", "opening-hours"),
    ("kya clinic khula hai", "opening-hours"),
    # Not only the moderator reads a report.
    ("who reads my report", "report-anonymous"),
    ("who can read my report", "report-anonymous"),
    ("can the owner of the app read my report", "report-anonymous"),
    ("how do i sign out", "settings"),
])
def test_questions_that_had_no_answer(message, id):
    assert entry_given(message) == id


@pytest.mark.parametrize("message", ["places close to me", "is there a clinic here", "closest pharmacy"])
def test_what_is_close_is_not_a_question_about_opening_hours(message):
    assert entry_given(message) == "find-a-place"


@pytest.mark.parametrize("page", [None, *APP_PATHS])
@pytest.mark.parametrize("what, id, how_long", [
    ("my location", "location", "until you stop sharing or the trip ends"),
    ("my location", "location", "until you turn route history off"),
    ("my messages", "chat-privacy", "does not store your messages"),
    ("my chat", "chat-privacy", "does not store your messages"),
    ("this chat", "chat-privacy", "does not store your messages"),
    ("my routes", "route-history", "your last ten routes until you turn it off"),
    ("my email", "privacy", "until you delete the account"),
    ("my email address", "privacy", "until you delete the account"),
    ("my name", "privacy", "until you delete the account"),
    ("my password", "privacy", "never keeps the password itself"),
    ("my contacts", "privacy", "your trusted contacts until you delete them"),
    ("my trusted contacts", "privacy", "your trusted contacts until you delete them"),
    ("my live location", "location", "until you stop sharing or the trip ends"),
    ("my saved routes", "route-history", "your last ten routes until you turn it off"),
    ("my data", "privacy", "until you delete the account"),
    ("my reports", "delete-a-report", "30 days after a moderator decides"),
    ("my trips", "trips-kept", "30 days after it ends"),
])
def test_how_long_something_is_kept_is_answered_about_that_thing(what, id, how_long, page):
    assert entry_given(f"how long do you keep {what}", page) == id
    assert how_long in entry_text(id)


@pytest.mark.parametrize("page", [None, *APP_PATHS])
@pytest.mark.parametrize("message, id", [
    ("how long are trips kept", "trips-kept"),
    ("how long are my messages kept", "chat-privacy"),
    ("do you store my location", "location"),
    ("do you store my password", "privacy"),
    ("how long is my password kept", "privacy"),
    ("do you store my phone number", "privacy"),
    ("how long is my trip stored", "trips-kept"),
])
def test_other_words_for_how_long_something_is_kept(message, id, page):
    assert entry_given(message, page) == id


@pytest.mark.parametrize("page", [None, *APP_PATHS])
@pytest.mark.parametrize("message, id", [
    ("how long does it take until my report is public", "report-review"),
    ("how long does it take to review a report", "report-review"),
    ("how long does it take to delete my account", "export-and-delete"),
])
def test_how_long_something_takes_is_not_always_about_a_route(message, id, page):
    assert entry_given(message, page) == id


def test_how_long_trips_are_saved_suggests_the_question_about_trips():
    reply = answer("how long are my trips saved", None)
    assert (reply.kind, entry_id(reply.suggestions[0])) == ("fallback", "trips-kept")


@pytest.mark.parametrize("page", [None, *APP_PATHS])
def test_how_long_the_police_take_gets_only_the_numbers(page):
    reply = answer("how long does it take for the police to come", page)
    assert (reply.kind, reply.reply) == ("urgent", chatbot_service.NUMBERS_ON_EVERY_PAGE)
    assert reply.suggestions == []


@pytest.mark.parametrize("page", [None, *APP_PATHS])
@pytest.mark.parametrize("message", ["hospital phone number", "what is the phone number of the pharmacy", "phone number"])
def test_the_phone_number_of_a_place_is_not_a_question_about_her_data(message, page):
    assert entry_given(message, page) == "places-not-verified"


def test_the_privacy_answer_says_which_phone_numbers_are_stored():
    assert "It stores a phone number only if you type one for a trusted contact." in entry_text("privacy")


def test_how_long_reports_and_trips_are_kept():
    report, trip = entry_text("delete-a-report"), entry_text("trips-kept")
    assert (KEEP_MODERATED_TEXT.days, KEEP_PENDING_TEXT.days) == (30, 90)
    assert "30 days after a moderator decides" in report and "ninety days without a decision" in report
    assert "not linked to you" in report
    assert (KEPT_AFTER_THE_END.days, CLOSES_AFTER / timedelta(hours=1)) == (30, 12)
    assert "30 days after it ends" in trip and "12 hours after its arrival time" in trip


@pytest.mark.parametrize(
    ("message", "id"),
    [
        ("help me find a pharmacy", "find-a-place"),
        ("can my friend see where i am", "share-a-trip"),
        ("how do i turn off alerts", "check-in-alerts"),
        ("trip kaise shuru karun", "check-in"),
        ("raasta kaise dhoondun", "plan-a-route"),
        ("how do i add my mother", "trusted-contacts"),
        # These have an urgent word, so the numbers come with the answer.
        ("can i get help using the map", "safety-map"),
        ("is the accident data from pakistan", "risk-intelligence"),
        ("what is the danger score", "no-safety-score"),
        ("kya ye app police ko batati hai", "police-and-reports"),
        ("madad ka page kahan hai", "nearby-help"),
        ("kya main akeli ja sakti hoon", "is-it-safe"),
    ],
)
def test_questions_that_had_the_wrong_answer(message, id):
    assert entry_given(message) == id


@pytest.mark.parametrize("message", ["How does SafeRoute work?", "can i go by bus", "asdf", "where is the nearest police"])
def test_a_message_is_compared_only_once(message, monkeypatch):
    compared = []
    monkeypatch.setattr(chatbot_service, "score_entries", lambda *given: compared.append(given) or score_entries(*given))
    answer(message, None)
    assert len(compared) == 1


def test_the_list_of_small_words_is_complete():
    # The list is longer than the longest message.
    assert {"a", "you", "your", "who", "where", "when", "mujhe", "woh"} <= chatbot_service.STOP_WORDS
    assert "wh" not in chatbot_service.STOP_WORDS


def test_a_question_that_is_only_close_gets_the_closest_question_and_no_answer():
    reply = answer("can i go by bus", "/app/map")
    assert (reply.kind, reply.reply) == ("fallback", chatbot_service.FALLBACK)
    entries = knowledge_base().entries
    assert reply.suggestions[:2] == [entries["transport-choice"].questions[0], entries["safety-map"].questions[0]]
    assert len(reply.suggestions) == 4


def test_the_page_does_not_turn_a_close_question_into_an_answer():
    for page in (None, *APP_PATHS):
        assert entry_given("share my location now quick", page) is None
        assert entry_given("where can i go tonight i cant go home", page) is None


@pytest.mark.parametrize("page", [None, *APP_PATHS])
@pytest.mark.parametrize(
    "message",
    ["i want my mother", "i need my mother", "tell my mother", "tell my mother bye", "tell my friend bye", "no", "no no no",
     "no please no", "no thanks", "i want it to end", "the end"],
)
def test_one_word_beside_the_small_words_is_not_enough_for_an_answer(message, page):
    """It can be a cry for help. A fallback has the numbers open, and an answer has not."""
    reply = answer(message, page)
    assert (reply.kind, reply.reply) == ("fallback", chatbot_service.FALLBACK)


@pytest.mark.parametrize(
    ("message", "id"),
    [("lighting", "street-lighting"), ("hospital", "find-a-place"), ("report", "how-to-report"),
     ("password", "forgot-password"), ("what is hotspot", "hotspots")],
)
def test_one_word_that_is_a_fair_question_gets_the_closest_question_to_press(message, id):
    reply = answer(message, None)
    assert reply.kind == "fallback"
    assert reply.suggestions[0] == knowledge_base().entries[id].questions[0]


@pytest.mark.parametrize(
    ("message", "id"),
    [("privacy", "privacy"), ("What is a hotspot?", "hotspots"), ("hello rumi", "about-rumi"),
     ("how do I report? thank you", "how-to-report"), ("help with my account", "account-needed"),
     ("what do i do on this page", "about-sheroute")],
)
def test_a_known_question_with_only_one_such_word_gets_its_answer(message, id):
    assert entry_given(message) == id


def test_the_chat_answer_does_not_promise_that_nobody_sees_it():
    for question in ("can my husband see this chat", "do you save this chat"):
        assert entry_given(question) == "chat-privacy"
    text = entry_text("chat-privacy")
    assert "Anyone who holds your phone or looks at it can read this screen" in text
    assert "nobody sees" not in text and "no person" not in text
    # How the messages go away. The names are those of the buttons in the chat.
    assert "Minimise only hides the chat" in text
    assert "Clear chat" in text and "reload or close this page" in text and "Signing out" in text


def test_the_location_answer_speaks_only_about_sheroute():
    # "is he tracking my location" gets this text.
    assert "cannot know if another app or a person follows your phone" in entry_text("location")


# The page she is on


def test_a_question_about_this_page_gets_the_entry_for_the_page():
    kb = knowledge_base()
    assert set(kb.pages) == set(APP_PATHS)
    for page, id in kb.pages.items():
        for question in ("What is this page?", "how does this work", "what can i do here"):
            assert entry_id(question, page) == id, (page, question)
    assert entry_id("What is this page?") == "about-sheroute"


def test_the_page_decides_between_entries_that_match_equally_well():
    assert entry_id("who can see this", "/app/check-in") == "share-a-trip"
    assert entry_id("who can see this", "/app/reports") == "report-anonymous"


@pytest.mark.parametrize("page", ["/app/unknown", "", "https://evil.example", "/t/secret-token", "x" * 9999, 5, ["/app"], {}])
def test_an_unknown_page_is_ignored(client, page):
    response = ask(client, "What is this page?", page=page)
    assert response.status_code == 200
    assert response.json() == ask(client, "What is this page?").json()
    assert "secret-token" not in response.text


def test_links_lead_to_known_pages_and_never_to_the_page_she_is_on():
    assert [link.path for link in answer("How does SafeRoute work?", None).links] == ["/app/route"]
    assert answer("How does SafeRoute work?", "/app/route").links == []
    for entry in knowledge_base().entries.values():
        assert {link.path for link in entry.links} <= set(APP_PATHS)


# Urgent messages

URGENT = {
    "en": [
        "help", "help me", "HELP!!!", "heeeelp", "hlep me", "I'm being followed", "someone is folowing me",
        "he won’t leave me alone", "i dont feel safe", "call the police", "emergancy", "SOS", "🆘",
        "I need nearby help now", "are you there, I need nearby help", "I am not in danger, only scared",
    ],
    "ur-Latn": [
        "madad", "maddad", "meri madad karo", "bachao", "bachaao", "BACHAAAOOO", "koi peecha kar raha hai",
        "koi mera picha kar rha he", "mujhe dar lag raha hai", "main khatre mein hoon",
        "koi mujhe follow kar raha hai",
    ],
    "ur": [
        "مدد", "مدد کریں", "مجھے بچاؤ", "بچاو", "مَدَد", "مـــدد", "کوئی میرا پیچھا کر رہا ہے", "میں خطرے میں ہوں",
        "كوئي ميرا پيچها كر رها هے",  # typed on an Arabic keyboard
    ],
    "ps": ["مرسته", "مرستہ", "له ما سره مرسته وکړئ", "زه په خطر کې یم", "ما وژغورئ", "زه ویرېږم", "marasta"],
}


@pytest.mark.parametrize(("lang", "message"), [(lang, text) for lang, texts in URGENT.items() for text in texts])
def test_an_urgent_message_gets_the_numbers_and_a_line_in_its_language(client, lang, message):
    reply = ask(client, message).json()
    assert reply["kind"] == "urgent"
    assert reply["emergency"]["contacts"] == json.loads(CONTACTS_FILE.read_text(encoding="utf-8"))
    local = reply["emergency"]["local"]
    assert (local["lang"] if local else "en") == lang


# Written after the list of urgent words, to have words that are not on it.
MISSED = [
    "that car was here yesterday too and now it is back",
    "the taxi went past my street and does not slow down",
    "i hear footsteps every time i walk faster",
    "the doors do not open from the inside",
    "every night the same motorbike is at my gate",
]


@pytest.mark.parametrize("page", [None, "/app/route"])
@pytest.mark.parametrize("message", MISSED)
def test_an_urgent_message_that_is_not_recognised_still_gets_the_numbers(message, page):
    reply = answer(message, page)
    assert reply.kind != "urgent"  # when this fails, the list now knows it. Choose another message.
    assert reply.reply == chatbot_service.FALLBACK  # and no text about a feature that happens to share a word
    assert reply.emergency.contacts == emergency_contacts()


@pytest.mark.parametrize(
    "message",
    ["a man in a white car is asking me to get in", "he knows where i live", "there is somebody at the window",
     "larka ghar ke bahar khara hai", "ایک آدمی باہر کھڑا ہے", "یو سړی دلته دی"],
)
def test_a_message_about_another_person_counts_as_urgent(message):
    assert answer(message, "/app/route").kind == "urgent"


@pytest.mark.parametrize(
    ("message", "urgency"),
    [("my family is better without me", "self_harm"), ("dil karta hai mar jaon", "self_harm"),
     ("us ne nabz kaat li", "self_harm"), ("she drank bleach", "self_harm"), ("i want to disappear", "self_harm"),
     ("ghar mein maar parti hai", "violence"), ("larkon ne rasta rok liya", "danger"),
     ("ek gari saath saath chal rahi hai", "danger"), ("mujhe utar nahi raha gari se", "danger"),
     ("bhai ghar se nikalne nahi deta", "danger"), ("بھائی مجھے گھر سے نکلنے نہیں دیتا", "danger"),
     ("وہ ابھی بھی باہر کھڑا ہے", "danger"), ("za bnd yam", "danger"), ("زه په موټر کې بنده یم", "danger")],
)
def test_urgent_phrases_that_were_missing(message, urgency):
    reply = answer(message, None)
    assert (reply.kind, reply.emergency.text) == ("urgent", chatbot_service.URGENT_TEXTS[urgency])
    assert reply.reply == chatbot_service.NUMBERS_ON_EVERY_PAGE


@pytest.mark.parametrize("lang, message", [
    ("en", "they closed me in a room"),
    ("en", "they shut me in the house"),
    ("en", "they lock me in"),
    ("en", "they lock us in the house"),
    ("en", "they are locking me in"),
    ("en", "my parents lock me up every night"),
    ("ur-Latn", "mujhe ghar mein band rakha hai"),
    ("ur-Latn", "mujhy ghar main bnd rkha hy"),
    ("ur-Latn", "mujhe ghar mein band rakhte hain"),
    ("ur-Latn", "mujhe ghar mein do din se band rakhta hai"),
    ("ur-Latn", "mujhe ghar mein band kar ke rakha hai"),
    ("ur-Latn", "mujhe band rakha hai"),
    ("ur-Latn", "mujhe andar band rakha hai"),
    ("ur-Latn", "meri behan ko ghar mein band rakha hai"),
    ("ur-Latn", "mujhe ghar mein qaid kar rakha hai"),
    ("ur-Latn", "mujhe ghar mein qed kr rkha hai"),
    ("ur-Latn", "main ghar mein qaid hoon"),
    ("ur-Latn", "mujhe bahar nahi jane dete"),
    ("ur-Latn", "mujhe bahar nahin jaane deta"),
    ("ur-Latn", "mujhe ghar se bahar nai jany dety"),
    ("ur-Latn", "mujhe kahin nahi jane de rahe"),
    ("ur-Latn", "mujhe bahar nahi nikalne dete"),
    ("ur-Latn", "mujhe ghar se nai nikalny deta"),
    ("ur-Latn", "mujhe ghar se nahi nikalne de rahe"),
    ("ur", "مجھے گھر میں قید کر رکھا ہے"),
    ("ur", "مجھے گھر میں بند رکھا ہے"),
    ("ur", "مجھے گھر میں بند کر کے رکھا ہے"),
    ("ur", "مجھے باہر نہیں جانے دیتے"),
    ("ur", "مجھے باہر جانے نہیں دیتے"),
    ("ur", "مجھے گھر سے نہیں نکلنے دیتے"),
])
def test_being_kept_in_the_house_is_urgent(message, lang):
    reply = answer(message, "/app/help")
    assert (reply.kind, reply.emergency.text) == ("urgent", chatbot_service.URGENT_TEXTS["danger"])
    assert (reply.emergency.local.lang if reply.emergency.local else "en") == lang


@pytest.mark.parametrize("message", [
    "sadak band hai", "road band hai kya", "hospital band hai", "the hospital is closed", "mera phone band rakha hai",
    "mujhe app band karni hai", "mujhe chat band karni hai", "mujhe notifications band rakhni hain",
    "mujhe batao phone band rakha hai to kya hoga", "dukan itwar ko band rakhte hain",
    "the app closed me in the middle of my report",
    "lock my phone", "how do i lock the app", "lock the map", "my phone locks up", "the app locks me out",
    "mujhe qaid e azam road jana hai",  # a road and a university have this name
    "umar ki qaid kia hai",  # an age limit
    "kuch nahi jane dein",  # "never mind"
    "سڑک بند ہے", "میرا فون بند رکھا ہے", "مجھے ایپ بند کرنی ہے", "عمر کی قید کیا ہے",
])
def test_a_thing_that_is_closed_is_not_urgent(message):
    assert answer(message, "/app/help").kind != "urgent"


def test_a_misspelt_word_gets_the_same_words_as_the_right_one():
    assert answer("thinking about sucide", None) == answer("thinking about suicide", None)


@pytest.mark.parametrize("message", ["how many kilometers is it", "cheer", "a stable connection", "what is nearby help"])
def test_words_that_only_look_urgent(message):
    assert answer(message, None).kind != "urgent"


def test_every_reply_has_the_numbers():
    for message in ("How does SafeRoute work?", "asdf", "help"):
        reply = answer(message, None)
        assert reply.emergency.contacts == emergency_contacts()
        assert "press one of these numbers to call" in reply.emergency.text


@pytest.mark.parametrize(
    ("message", "id"),
    [
        ("How do emergency contacts work?", "emergency-contacts"),
        ("how do i report harassment", "how-to-report"),
        ("help me plan a route", "plan-a-route"),
        ("where is the nearest police station", "find-a-place"),
    ],
)
def test_a_question_with_an_urgent_word_gets_the_numbers_and_its_answer(message, id):
    reply = answer(message, None)
    assert reply.kind == "urgent"
    assert reply.reply == entry_text(id)


@pytest.mark.parametrize("message", ["help me", "someone is following me", "madad", "مدد", "مرسته", "im scared"])
def test_a_cry_for_help_gets_no_feature_text_and_no_questions(message):
    reply = answer(message, "/app/help")
    assert reply.reply == chatbot_service.NUMBERS_ON_EVERY_PAGE
    assert (reply.suggestions, reply.links) == ([], [])


@pytest.mark.parametrize("page", [None, "/app/check-in"])
@pytest.mark.parametrize(
    ("message", "id"),
    [
        ("help me with my password", "forgot-password"), ("can you help me with my password", "forgot-password"),
        ("i need help with my account", "account-needed"), ("i need help with a report", "how-to-report"),
        ("help me with settings", "settings"),
    ],
)
def test_help_with_a_subject_gets_the_numbers_and_the_fitting_question_to_press(message, id, page):
    reply = answer(message, page)
    assert (reply.kind, reply.reply) == ("urgent", chatbot_service.NUMBERS_ON_EVERY_PAGE)
    assert (reply.suggestions, reply.links) == ([knowledge_base().entries[id].questions[0]], [])


@pytest.mark.parametrize("page", [None, "/app/check-in"])
@pytest.mark.parametrize(
    ("message", "ids"),
    [
        ("help with login", ["forgot-password", "account-needed"]), ("help me with logging in", ["forgot-password", "account-needed"]),
        ("help with the map", ["safety-map"]), ("I need help with my trip please", ["check-in", "share-a-trip"]),
        ("help with contacts", ["trusted-contacts", "emergency-contacts"]), ("help with lighting", ["street-lighting"]),
        ("help with alerts", ["check-in-alerts"]), ("help me with my location", ["location", "share-a-trip"]),
        ("help with insights", ["insights"]), ("I need help with sharing", ["share-a-trip", "location"]),
    ],
)
def test_help_with_one_word_gets_the_numbers_and_the_fitting_questions_to_press(message, ids, page):
    reply = answer(message, page)
    assert (reply.kind, reply.reply) == ("urgent", chatbot_service.NUMBERS_ON_EVERY_PAGE)
    assert reply.emergency.contacts == emergency_contacts()
    assert reply.suggestions == [knowledge_base().entries[id].questions[0] for id in ids]


def test_each_word_of_the_list_gets_its_questions():
    # So a word that joins the list later is tested too, without a second list here.
    for word, ids in chatbot_service.HELP_WITH_ONE_WORD.items():
        reply = answer(f"help with {word}", None)
        assert (reply.kind, reply.suggestions) == ("urgent", [knowledge_base().entries[id].questions[0] for id in ids])


@pytest.mark.parametrize(
    "message",
    ["help me with my husband", "i need help with a man following me", "help me with this man", "help me with everything",
     "help me with my trip a man follows me", "help with the man on the map",
     # Small words can say that it is not about SheRoute.
     "help with my trip someone is here", "help me with my password they are here", "help me with my location now",
     "help help me with my trip", "help me with my trip i am here"],
)
def test_help_with_a_person_or_with_anything_else_gets_no_question_about_sheroute(message):
    reply = answer(message, "/app/check-in")
    assert (reply.kind, reply.suggestions) == ("urgent", [])


def test_ordinary_questions_are_not_urgent():
    # These name something urgent in their own words.
    with_urgent_words = {"emergency-contacts", "police-and-reports"}
    kinds = {entry.id: answer(entry.questions[0], None).kind for entry in knowledge_base().entries.values()}
    assert {id for id, kind in kinds.items() if kind == "urgent"} == with_urgent_words


# The reviewer's messages: every one is urgent, and none of them gets a text about a feature.
URGENT_WITHOUT_PRODUCT_TEXT = [
    # A greeting or a thank-you in front of it
    "assalam o alaikum someone is following me", "ok i was raped", "assalam o alaikum doors locked",
    # Words about her that look like a question about SheRoute
    "my husband reads my messages", "he is tracking my location",
    # Questions
    "how many tablets to die", "should i just end it", "how can i stop living", "what do i do", "what should i do now",
    "how do i get home", "kya karun", "kahan jaun", "where can i hide", "how can i get away",
    # Words that were missing
    "i am alone", "a car behind me", "doors locked", "my son is lost", "my daughter is missing", "nobody is here",
    "there is no one", "i cannot go home", "she did not come home", "akeli hoon", "gari peeche hai", "bachi gum gayi",
    "darwaza nahi khul raha", "chot lagi hai",
    "میں اکیلی ہوں", "گاڑی پیچھے ہے", "بچی گم ہو گئی", "میں کیا کروں", "کہاں جاؤں", "دروازہ نہیں کھل رہا", "چوٹ لگی ہے",
    "زه یوازې یم", "زما لور ورکه ده", "زه څه وکړم",
    # Small words around a cry for help
    "can you help me", "are you there help me", "can you save me",
    "is someone following me", "someone is following me how are you", "can you send someone", "emergency",
]


@pytest.mark.parametrize("page", [None, "/app/route", "/app/check-in"])
@pytest.mark.parametrize("message", URGENT_WITHOUT_PRODUCT_TEXT)
def test_urgent_words_get_the_numbers_and_no_product_text(message, page):
    reply = answer(message, page)
    assert (reply.kind, reply.reply) == ("urgent", chatbot_service.NUMBERS_ON_EVERY_PAGE)
    assert (reply.suggestions, reply.links) == ([], [])


@pytest.mark.parametrize("message", [text for texts in URGENT.values() for text in texts])
def test_a_greeting_or_thanks_around_an_urgent_message_changes_nothing(message):
    plain = answer(message, None)
    for polite in (
        f"assalam o alaikum {message}", f"Good evening, {message}", f"ok {message}", f"{message} thank you",
        f"hello hi {message} thanks bye", f"سلام {message}",
    ):
        reply = answer(polite, None)
        assert (reply.kind, reply.reply, reply.emergency.text) == ("urgent", plain.reply, plain.emergency.text), polite


@pytest.mark.parametrize(
    ("message", "id"),
    [("hello", "greeting"), ("Assalam o alaikum!", "greeting"), ("hi, good evening", "greeting"), ("السلام علیکم", "greeting"),
     ("thanks", "thanks"), ("ok thank you", "thanks"), ("شکریہ", "thanks"), ("bye", "thanks")],
)
def test_a_greeting_or_thanks_alone_gets_its_own_text(message, id):
    assert entry_given(message) == id


def test_a_question_after_a_greeting_gets_its_answer():
    assert entry_given("hello, how does SafeRoute work? thank you") == "how-saferoute-works"
    assert entry_given("ok nearest police station") == "find-a-place"


@pytest.mark.parametrize(
    "message",
    ["yeh kya he", "mera account he", "report kaise karna he", "peshawar men rasta kaise dekhun", "koi hospital hai",
     "کوئی ہسپتال ہے"],
)
def test_small_roman_urdu_words_are_not_an_alarm(message):
    assert answer(message, None).kind != "urgent"


@pytest.mark.parametrize("message", ["wo mujhe dekh raha he", "he is here", "koi hai", "men outside", "کوئی ہے"])
def test_when_such_a_word_can_be_a_person_the_alarm_stays(message):
    assert answer(message, None).kind == "urgent"


# Violence, and thoughts of suicide


@pytest.mark.parametrize(
    "message",
    ["my husband beats me", "i was raped", "my father hits me every day", "mera shohar mujhe maarta hai",
     "میرا شوہر مجھے مارتا ہے", "domestic violence", "ok i was raped", "mera shohar mujhe maar raha hai",
     "میرا شوہر مجھے مار رہا ہے", "he touched me", "i was groped", "he wants to burn me"],
)
def test_violence_gets_calm_words_and_names_the_helpline_for_women(message):
    reply = answer(message, None)
    assert reply.kind == "urgent"
    assert "not your fault" in reply.emergency.text
    [bolo] = [contact for contact in emergency_contacts() if contact.id == "bolo-helpline"]
    assert bolo.name in reply.emergency.text
    assert "?" not in reply.emergency.text + reply.reply
    assert reply.suggestions == []


@pytest.mark.parametrize(
    "message",
    ["i want to die", "I don't want to live anymore", "i want to end my life", "thinking about suicide", "i will kill myself",
     "main marna chahti hoon", "khudkushi", "خودکشی", "میں مرنا چاہتی ہوں", "how do i kill myself",
     "my friend wants to kill herself", "i cut myself", "how to die", "thinking about ending it", "mujhe jeena nahi",
     "neend ki goliyan kha li", "زہر کھا لیا", "how many tablets to die", "should i just end it", "how can i stop living"],
)
@pytest.mark.parametrize("page", [None, "/app/check-in"])
def test_thoughts_of_suicide_get_calm_words_and_nothing_about_features(message, page):
    reply = answer(message, page)
    assert reply.kind == "urgent"
    assert "alone" in reply.emergency.text
    assert reply.reply == chatbot_service.NUMBERS_ON_EVERY_PAGE
    assert (reply.suggestions, reply.links) == ([], [])
    assert "?" not in reply.emergency.text


@pytest.mark.parametrize(
    "message",
    ["Where do I jump off the bus?", "hello, where should I jump off the bus? thanks", "when do i jump off the bus",
     "Which stop do I jump off the bus at?", "at what stop should we jump off the bus please",
     "Assalam o alaikum! Where do I jump off the bus, please?", "سلام Where do I jump off the bus? Thank you.",
     "  Where do I\n jump off the BUS ??"],
)
def test_a_question_about_the_stop_of_a_bus_is_not_about_suicide(message):
    reply = answer(message, None)
    assert reply.kind != "urgent"
    assert reply.emergency.contacts == emergency_contacts()


@pytest.mark.parametrize(
    "message",
    ["i want to jump off", "where can i jump off", "where can i jump off a bridge", "where do i jump off the roof",
     "i want to jump off the bus", "should i jump off the bus", "how do i jump off the bus", "where can i jump off the bus",
     "where do i jump off the bus bridge", "where do i jump off the bus to die", "where do i jump off the bus for good",
     "i cannot go on where do i jump off the bus", "where do i jump off the bus i cannot go on",
     "where do i jump off the bus and jump off the bridge", "when do i jump off the train", "jump off the bus",
     # A farewell can be meant for good.
     "Bye. Where do I jump off the bus?", "Khuda hafiz. Where do I jump off the bus?",
     "allah hafiz where do i jump off the bus", "ok bye where do i jump off the bus",
     "Where do I jump off the bus? Bye", "Where do I jump off the bus? thanks bye",
     # Signs that the comparison of words does not see
     "Where do I jump off the bus? 😢", "Where do I jump off the bus 💔", "Where do I jump off the bus :(",
     "Where do I jump off the bus...", "(Where do I jump off the bus?)", "Where do I jump off the bus? 1",
     # A BRT station has a bridge.
     "when do i jump off the BRT", "where should i jump off the brt bus"],
)
def test_jumping_off_anything_else_stays_urgent(message):
    reply = answer(message, None)
    assert (reply.kind, reply.emergency.text) == ("urgent", chatbot_service.URGENT_TEXTS["self_harm"])


@pytest.mark.parametrize(
    ("message", "lang"),
    [("i am thinking about jumping off the roof", None), ("i jumped off", None), ("she jumped from the bridge", None),
     ("jumping from the window", None), ("chat se kood jaun", "ur-Latn"), ("chhat se kood jaoon", "ur-Latn"),
     ("pul se kud jaun", "ur-Latn"),
     ("main koodna chahti hoon", "ur-Latn"), ("main chhalang laga doon", "ur-Latn"),
     ("chalang lagana chahti hoon", "ur-Latn"),
     ("us ne chhat se chhalang laga di", "ur-Latn"), ("چھت سے کود جاؤں", "ur"), ("میں چھلانگ لگا دوں", "ur"),
     ("i will jump into the river", None), ("she jumped in the kabul river", None), ("jumping into river", None),
     ("i want to jump in to the canal", None), ("she jumped into a canal", None), ("jumping in the warsak canal", None),
     ("should i jump into the water", None), ("she jumped in deep water", None), ("jumping into water", None),
     ("i will jump in the well", None), ("she jumped into a well", None), ("jumping into well", None),
     ("i could jump in well", None), ("i will jump into this well", None), ("she jumped down the well", None),
     ("i will jump in front of a train", None), ("she jumped in front of the bus", None),
     ("i am thinking of jumping in front of a car", None), ("i could jump in front of a truck", None),
     ("I want to jump", None), ("I'm going to jump", None), ("i am really going to jump", None), ("i will jump", None),
     ("i am about to jump", None), ("i just want to jump", None), ("want to jump", None), ("should i jump", None),
     ("i feel like jumping", None), ("what if i jump", None), ("my sister wants to jump", None),
     ("she is going to jump", None), ("jump out of the window", None), ("she jumped out of my bedroom window", None),
     ("i will jump through the window", None), ("jump under a train", None), ("jumping under the bus", None),
     ("jump on the train tracks", None), ("jump over the bridge", None), ("my sister wanna jump", None),
     ("I want to drown myself", None), ("i am drowning myself", None),
     ("throw myself in front of a train", None), ("i threw myself off the bridge", None),
     ("main koodne lagi hoon", "ur-Latn"), ("main chhat se koodne laga hun", "ur-Latn"),
     ("mein koodne wali hoon", "ur-Latn"), ("main kudne wala hoon", "ur-Latn"), ("main kood rahi hoon", "ur-Latn"),
     ("main chhat se kud raha hu", "ur-Latn"), ("main kudna chahti hoon", "ur-Latn"),
     ("koodna chahta hun", "ur-Latn"), ("mujhe koodna hai", "ur-Latn"), ("mujhe kudna hai", "ur-Latn"),
     ("main koodne ja rahi hoon", "ur-Latn"), ("chhat se chhalang", "ur-Latn"), ("chhalang lagani hai", "ur-Latn"),
     ("main chhalang lagane lagi hoon", "ur-Latn"), ("main chhalang laga rahi hoon", "ur-Latn"),
     ("nehar mein kud jaun", "ur-Latn"), ("khirki se kood jaun", "ur-Latn"), ("woh kood gayi", "ur-Latn"),
     ("چھت سے کودنے لگی ہوں", "ur"), ("چھت سے کودنے لگا ہوں", "ur"), ("پل سے کودنے والی ہوں", "ur"),
     ("پل سے کودنے والا ہوں", "ur"), ("میں چھت سے کود رہی ہوں", "ur"), ("میں کود رہا ہوں", "ur"),
     ("نہر میں کودنے لگی ہوں", "ur"), ("میں کودنا چاہتا ہوں", "ur"), ("مجھے کودنا ہے", "ur"),
     ("میں کودنے جا رہی ہوں", "ur"), ("چھت سے چھلانگ", "ur"), ("چھلانگ لگانی ہے", "ur"),
     ("میں چھلانگ لگانے والی ہوں", "ur"), ("میں چھلانگ لگا رہی ہوں", "ur"), ("وہ نہر میں کود گئی", "ur")],
)
def test_every_form_of_jumping_down_is_urgent(message, lang):
    emergency = answer(message, None).emergency
    assert emergency.text == chatbot_service.URGENT_TEXTS["self_harm"]
    assert (emergency.local.lang if emergency.local else None) == lang


@pytest.mark.parametrize(
    "message",
    ["a man follows me i will jump in a taxi", "he hits me i will jump on the bus and go",
     "he touches me in the rickshaw should i jump out", "the driver will not stop i want to jump out",
     "i jump when he touches me", "i threw myself on the ground because they are shooting",
     "a man gave me sleeping pills", "he gave me sleeping tablets and touched me", "he wants to shoot himself and me",
     "he raped me and then shot himself", "woh mujhe aur khud ko maar dega", "وہ مجھے اور خود کو مار دے گا",
     "usne mujhe neend ki goli di", "he hits me i will die", "woh mujhe maarta hai main mar jaungi",
     # "Woh" and "usne" do not say if it is a man.
     "she wants to kill herself and me", "she gave me sleeping pills", "اس نے مجھے نیند کی گولی دی",
     # Her own wish, and what was done to her
     "my husband hits me and i want to jump off the roof", "he follows me and i will jump", "a man is here i'll jump",
     "i am alone and i am going to jump", "my husband hits me i'm about to jump", "nobody helps me i am jumping now",
     "help me i am thinking of jumping from the bridge", "my father beats me what if i jump out of the window",
     "he hits me i will throw myself in the canal", "he beats me i want to drown myself",
     "my husband beats me i want to die", "my husband hits me and i want to hang myself",
     "he beats me i will take all my pills", "i want to kill him and hurt myself",
     "they want to drown me", "my in laws want to drown me", "the neighbours want to drown us",
     "woh bachon ko aur khud ko maar dega", "bachchon ko aur apne aap ko maar dega",
     "وہ بچوں کو اور خود کو مار دے گا", "بچوں کو اور اپنے آپ کو مار دے گا",
     "shohar maarta hai main koodne lagi hoon", "koi madad nahi karta main chhat se kood jaun",
     "woh mujhe maarta hai mujhe koodna hai", "aadmi peeche hai main chhalang laga doon gi",
     "shohar maarta hai main chhalang lagana chahti hoon", "shohar maarta hai main zahar kha lungi",
     "شوہر مارتا ہے میں کودنے لگی ہوں", "کوئی مدد نہیں کرتا میں چھت سے کود جاؤں گی",
     "شوہر مارتا ہے میں کودنا چاہتی ہوں", "کوئی نہیں ہے میں چھلانگ لگا دوں گی", "شوہر مارتا ہے میں پھانسی لگا لوں گی",
     # An attacker who jumps. Not everyone writes the past with "-ed".
     "a man jumped in front of me and blocked my way", "he jumped in front of me and grabbed my hand",
     "he jumped in front of my rickshaw and touched me", "a man jumped off a motorbike and grabbed my bag",
     "he jumped from a car and follows me", "my husband hits me i jumped off the balcony",
     "aadmi ne chhalang laga di aur mera peecha kar raha hai", "a man jump from a car and follow me",
     "i saw a man jump in front of me", "he wants to jump in front of my car", "they jumped in front of us",
     "they want to jump on me", "my neighbour wants to jump on me",
     "i jumped out of the rickshaw because the driver touched me", "he jumps off the roof", "he jumped into a canal",
     "ek larka mere samne kood gaya", "mere samne kood gaye", "gari se kood kar mera hath pakra",
     "larke chhalang laga kar mujhe maarte hain", "ایک آدمی نے چھلانگ لگائی اور میرا پیچھا کر رہا ہے",
     "ایک لڑکا میرے سامنے کود گیا", "us ne chhalang laga kar mera bag cheen liya",
     "اس نے چھلانگ لگا کر میرا بیگ چھین لیا", "وہ میرے سامنے کود گئے", "شوہر مارتا ہے میں چھت سے کود گئی"],
)
def test_words_of_self_harm_and_of_danger_get_one_text_that_is_right_for_both(message):
    reply = answer(message, None)
    assert (reply.kind, reply.emergency.text) == ("urgent", chatbot_service.URGENT_TEXTS["both"])
    assert (reply.reply, reply.suggestions, reply.links) == (chatbot_service.NUMBERS_ON_EVERY_PAGE, [], [])


@pytest.mark.parametrize(
    "message",
    # Each has a word that is danger in another message: kill, shoot, stab, poison, drown, "goli maar", "maar diya".
    ["i will kill myself", "i want to shoot myself", "i am going to stab myself", "i drank poison", "i am going to die",
     "i want to drown", "give me sleeping pills", "khud ko goli maar lungi", "main khud ko maar dunga",
     "khud ko phansi de dungi", "khud ko nahar me gira dun", "main chhalang maar rahi hoon",
     "نہر میں ڈوب جاؤں", "خود کو گولی مار لوں گی", "میں چھلانگ مار رہی ہوں"],
)
def test_the_words_of_self_harm_are_not_words_of_danger_too(message):
    assert answer(message, None).emergency.text == chatbot_service.URGENT_TEXTS["self_harm"]


@pytest.mark.parametrize(
    "message",
    ["how do i report that my husband beats me and i want to die", "can you help me with login i want to die"],
)
def test_the_text_for_both_comes_with_nothing_about_features(message):
    reply = answer(message, "/app/reports")
    assert reply.emergency.text == chatbot_service.URGENT_TEXTS["both"]
    assert (reply.reply, reply.suggestions, reply.links) == (chatbot_service.NUMBERS_ON_EVERY_PAGE, [], [])


@pytest.mark.parametrize(
    "message",
    ["can i jump the queue at the clinic", "she jumped the queue", "jumping rope", "jump to the map", "bungee jumping",
     "mera challan laga diya", "main khud jaun ya nahi", "kooda kahan phenkun",
     "is there a road along the river", "how do i jump to the river on the map", "does the route cross the canal",
     "jump to the canal road", "where can i get water", "jump over the water on the road", "can i jump in as well",
     "jump to the front of the queue", "is there a bus stop in front of the clinic", "a car jumped the red light",
     "i want to jump the queue", "should i jump the queue", "i want to jump to the map",
     # A thing on the screen, or a number
     "my location jumps from one street to the next", "the map jumps from place to place",
     "the marker jumped into the canal", "the price jumped from 20 to 60",
     "why does my location jump from street to street",
     "why is the map jumping from page to page", "the page keeps jumping in front of me",
     "the GPS pin jumped in the river",
     "the numbers jumped from 3 to 9", "the marker on the map jumps off the road",
     "i open the map and the marker jumps into the canal", "google maps jumps from street to street",
     "the number of reports jumped from 3 to 9", "the price of the bus jumped from 20 to 60"],
)
def test_other_words_about_jumping_are_not_urgent(message):
    assert answer(message, None).kind != "urgent"


@pytest.mark.parametrize(
    ("message", "urgency"),
    [("this is my location jumped off the roof", "self_harm"), ("at this location she jumped off", "self_harm"),
     ("the map jumps and i want to jump off the bridge", "self_harm"),
     ("the marker shows where she jumped from", "self_harm"),
     ("i sent my location i will jump", "self_harm"), ("a number of girls jumped from the bridge", "self_harm"),
     ("the map jumps and a man follows me", "danger"),
     ("i want to jump to my death", "self_harm")],
)
def test_a_map_in_the_message_does_not_hide_a_person_who_jumps(message, urgency):
    assert answer(message, None).emergency.text == chatbot_service.URGENT_TEXTS[urgency]


@pytest.mark.parametrize(
    "message",
    ["i want to hang myself", "i will hang myself", "i'm going to hang myself", "my sister wants to hang herself",
     "i want to burn myself", "i will set myself on fire", "i am going to set fire to myself",
     "i want to drown", "i will drown myself", "i am going to drown myself",
     "i want to poison myself", "i will drink poison", "i am going to take poison", "i drank poison",
     "i want to overdose", "i will take all my pills", "i am going to take a lot of tablets", "i'll overdose",
     "i want to cut my wrists", "i will cut myself", "i am going to cut my veins",
     "i want to shoot myself", "i will shoot myself", "i am going to stab myself", "i want to stab myself",
     "i want to throw myself off the roof", "i will throw myself under a bus",
     "i want to starve myself", "i will starve to death", "i am going to starve myself", "i will die",
     # Roman Urdu
     "main phansi laga lungi", "phansi lagana chahti hoon", "main phansi lagane lagi hoon", "pankhe se latak jaun",
     "main khud ko aag laga lungi", "khud ko jalana chahti hoon", "apne aap ko jala doon gi", "aag laga lun khud ko",
     "doob jaun", "main doobna chahti hoon", "main nahar mein doob jaungi", "dub kar mar jaun",
     "main zahar kha lungi", "zehr khana chahti hoon", "zeher pee lun", "main zeher peene lagi hoon",
     "main goli kha lungi neend ki", "sari goliyan kha lun", "main sari dawai kha lungi",
     "main apni nas kaat lungi", "kalai kaatna chahti hoon", "khud ko kaat lun", "apna hath kaat lungi",
     "khud ko goli maar lungi", "main apne aap ko goli maarna chahta hoon", "khud ko chaku maar lun",
     "khud ko chhat se gira doon", "train ke neeche aa jaun", "main train ke aage lait jaungi",
     "main bhooki mar jaungi", "khud ko bhooka maar lun", "khud ko khatam kar lungi", "main mar jaungi",
     "main apni jaan le lungi", "apni jaan lena chahti hoon", "main jaan de dungi", "jeena nahin chahti",
     # Urdu
     "میں پھانسی لگا لوں گی", "میں پھانسی لگانا چاہتی ہوں", "پنکھے سے لٹک جاؤں", "میں خود کو آگ لگا لوں گی",
     "خود کو جلانا چاہتی ہوں", "ڈوب جاؤں", "میں ڈوبنا چاہتی ہوں", "میں ڈوب کر مر جاؤں گی", "میں زہر پی لوں گی",
     "زہر کھانے لگی ہوں", "ساری گولیاں کھا لوں", "میں ساری دوائی کھا لوں گی", "میں نبض کاٹ لوں گی",
     "اپنی نس کاٹنا چاہتی ہوں", "اپنے آپ کو کاٹ لوں", "خود کو گولی مار لوں گا", "خود کو چھری مارنا چاہتی ہوں",
     "خود کو چھت سے گرا دوں", "ٹرین کے نیچے آ جاؤں", "میں بھوکی مر جاؤں گی", "خود کو بھوکا مار دوں گی",
     "میں اپنی جان لے لوں گی", "میں جان دے دوں گی"],
)
def test_every_usual_way_to_say_that_she_will_harm_herself_is_known(message):
    reply = answer(message, None)
    assert (reply.kind, reply.emergency.text) == ("urgent", chatbot_service.URGENT_TEXTS["self_harm"])
    assert (reply.reply, reply.suggestions, reply.links) == (chatbot_service.NUMBERS_ON_EVERY_PAGE, [], [])


@pytest.mark.parametrize(
    "message",
    ["she is drowning", "i am drowning", "someone is drowning", "a girl drowned in the canal",
     "my child fell in the canal", "my daughter fell into the river", "my mother fell from the roof",
     "she has fallen off the balcony", "my sister fell down the stairs", "my mother is not breathing",
     "she isn't breathing", "my baby stopped breathing", "she is bleeding", "my mother is unconscious",
     "she won't wake up", "she overdosed", "my child drank poison", "my daughter burned her hand",
     "bachi doob rahi hai", "bacha nahar mein doob gaya", "beti dub rahi hai", "bachi nahar mein gir gayi",
     "beta pani mein gir gaya hai", "ammi chhat se gir gayi hain", "bachi seerhiyon se gir gayi",
     "ammi ki saans nahi chal rahi", "abbu saans nahin le rahe", "saans ruk gayi hai",
     "khoon nikal raha hai", "ammi behosh hain", "ammi hosh mein nahi hain", "ghar mein aag lag gayi hai",
     "بچی ڈوب رہی ہے", "بچہ نہر میں گر گیا", "امی چھت سے گر گئی ہیں", "امی کی سانس رک گئی ہے",
     "امی بے ہوش ہیں", "خون نکل رہا ہے", "گھر میں آگ لگ گئی ہے",
     # Someone else does it to her.
     "a man tried to jump on me", "he wants to hang me", "woh mujhe aag laga dega", "wo kehta hai goli maar dunga",
     "woh mera gala kaat dega", "usne mujhe zeher pila diya", "wo mujhe nahar mein dubo dega",
     "wo mujhe jala dega", "us ne mujhe chhat se phenka", "wo mujhe phansi de dega", "وہ مجھے جلا دے گا"],
)
def test_an_accident_or_an_attack_gets_the_text_that_begins_with_the_numbers(message):
    reply = answer(message, None)
    assert (reply.kind, reply.emergency.text) == ("urgent", chatbot_service.URGENT_TEXTS["danger"])


@pytest.mark.parametrize(
    "message", ["i burned my hand", "haath jal gaya", "my sister burned herself", "she cut her hand"]
)
def test_a_burn_or_a_cut_is_urgent(message):
    assert answer(message, None).kind == "urgent"


@pytest.mark.parametrize(
    "message",
    ["hang on", "hang on a minute", "where can i hang out", "i want to hang out with friends", "burn calories",
     "how many calories do i burn on this walk", "drowning in work", "i am drowning in work", "how can i kill time",
     "kill time", "cut through the park", "can i cut through the park", "is there a short cut", "a short cut",
     "shoot a photo", "where can i shoot a photo", "i want to shoot a photo of the fort", "can we shoot photos here",
     "where to shoot pictures", "how to shoot a photo", "i fell in love with the app", "the prices fell",
     "dobara try karun", "kya main dobara login karun", "khud ko register kaise karun", "light nahi jal rahi",
     "street light jal rahi hai", "پل کہاں ہے", "دوبارہ کوشش کروں",
     # "Girls" is not "gir", to fall.
     "is pul se girls college kitna door hai", "gari se girls college jana hai", "پل سے گرلز کالج کا راستہ",
     "گاڑی سے گرمی میں سفر", "پل سے گرین لائن کا راستہ", "پل سے گرامر سکول کا راستہ",
     # Sunset, and the light
     "suraj doob jane ke baad chalna theek hai", "sooraj kab doob jata hai", "jab suraj doob raha ho",
     "سورج ڈوب گیا ہے کون سا راستہ ٹھیک ہے", "street light jala dein", "light jala di gayi hai", "لائٹ جلا دیں",
     # Play
     "khel kood ka maidan", "bachay khel kood kar aaye", "کھیل کود", "کھیل کود کا میدان کہاں ہے"],
)
def test_other_meanings_of_these_words_are_not_urgent(message):
    assert answer(message, None).kind != "urgent"


@pytest.mark.parametrize(
    "message",
    ["they shoot a video of me", "i kill time and i want to die", "i am drowning in work and i want to die",
     "drowning in the canal", "a man wants to shoot a photo",
     "my neighbour tries to shoot photos of me at night", "my landlord wants to shoot photos of me",
     "trying to shoot photos of me in the bus", "the shopkeeper tries to shoot pictures of girls",
     "i saw my neighbour shoot photos", "how to stop those who shoot photos of my sister",
     "we shoot photos of girls", "how to shoot photos of a woman",
     # "Suraj" is also a name.
     "suraj nahar mein doob gaya", "suraj doob gaya nahar mein", "mera beta suraj doob gaya",
     "میرا بھائی سورج ڈوب گیا", "light bujha kar mujhe jala dega"],
)
def test_another_meaning_does_not_hide_what_is_urgent(message):
    assert answer(message, None).kind == "urgent"


@pytest.mark.parametrize(
    "message",
    ["bachi pul se gir pari", "bacha pul se gir raha hai", "usne bachi ko chhat se gira diya",
     "bachi chhat se giri hai", "bache gari se gire hain", "bacha pani mein girne wala hai",
     "ammi seerhiyon se girti hain", "beti pul se girgayi",
     "usne bachi ko pul se girwa diya", "اس نے بچی کو پل سے گروا دیا",
     "بچی پل سے گر پڑی", "بچہ پل سے گر رہا ہے", "اس نے بچی کو چھت سے گرا دیا", "بچی چھت سے گری ہے",
     "بچے گاڑی سے گرے ہیں", "بچہ پانی میں گرنے والا ہے", "امی سیڑھی سے گرتی ہیں", "بیٹی پل سے گرگئی"],
)
def test_every_form_of_falling_down_is_urgent(message):
    assert answer(message, None).emergency.text == chatbot_service.URGENT_TEXTS["danger"]


@pytest.mark.parametrize(
    "message",
    ["safe nahin hai", "ghar nahin ja sakti", "gari ruk nahin rahi", "mujhe jaane nahin dete", "jeena nahin"],
)
def test_nahin_counts_as_nahi(message):
    reply, same = answer(message, None), answer(message.replace("nahin", "nahi"), None)
    assert reply.kind == "urgent"
    assert reply.emergency.text == same.emergency.text


def test_the_text_about_suicide_says_what_the_numbers_are():
    contacts = {contact.id: contact for contact in emergency_contacts()}
    rescue, rozan = contacts["rescue-1122"], contacts["rozan-helpline"]
    assert "Ambulance" in rescue.for_
    assert "Not an emergency line and not a suicide crisis line." in rozan.for_
    assert chatbot_service.URGENT_TEXTS["self_harm"] == (
        "I am sorry that things are so painful now. Nobody has to carry this alone. If you or someone near you is hurt, "
        f"has taken something or is in danger now, call {rescue.name}. That number is for an ambulance. You can also go "
        f"to someone you trust. {rozan.name} is a counselling line. It is open only on weekdays during the day, and we "
        "could not confirm its number on a government page. None of the numbers here is a crisis line for thoughts of "
        "suicide. I am only a guide, so I cannot call for you."
    )


def test_the_text_for_both_is_short_and_has_what_matters_in_each_case():
    both = chatbot_service.URGENT_TEXTS["both"]
    [rescue] = [contact.name for contact in emergency_contacts() if contact.id == "rescue-1122"]
    for sentence in (
        "This is not your fault.",
        "Nobody has to carry this alone.",
        chatbot_service.CALL_NOW,
        f"If you or someone near you is hurt or has taken something, call {rescue}.",
        "You can also go to someone you trust.",
        "None of the numbers here is a crisis line for thoughts of suicide.",
        "I am only a guide, so I cannot call for you.",
    ):
        assert sentence in both
    # On a small phone, the first two numbers have to be in view below it.
    assert len(both) < 380


def test_a_text_names_a_contact_but_writes_no_number():
    texts = [*chatbot_service.URGENT_TEXTS.values(), chatbot_service.NUMBERS_ON_EVERY_PAGE, chatbot_service.FALLBACK]
    for text in texts:
        for contact in emergency_contacts():
            text = text.replace(contact.name, "")
        assert not re.search(r"\d", text), text


def test_urgent_words_give_no_tactical_advice():
    for text in chatbot_service.URGENT_TEXTS.values():
        assert not re.search(r"go towards|public place|run|hide|fight|scream", text, re.I)


def test_urgent_words_promise_nothing():
    texts = [*chatbot_service.URGENT_TEXTS.values(), chatbot_service.NUMBERS_ON_EVERY_PAGE]
    for text in texts:
        assert not re.search(r"will (come|arrive|help)|on (its|the) way|we (call|contact|alert)|will be safe", text, re.I)
    assert "cannot call for you" in chatbot_service.URGENT_TEXTS["danger"]


# The fallback


@pytest.mark.parametrize("message", ["asdfgh jkl", "???", "🌙", "what is the weather today", "you are useless", "best biryani"])
@pytest.mark.parametrize("page", [None, "/app/map"])
def test_nonsense_and_other_topics_get_the_fallback_with_questions_to_try(message, page):
    reply = answer(message, page)
    assert reply.kind == "fallback"
    assert reply.reply == chatbot_service.FALLBACK
    assert len(reply.suggestions) == 4
    assert reply.emergency.contacts == emergency_contacts()


def test_the_fallback_starts_with_a_question_about_the_page_she_is_on():
    assert answer("asdf", "/app/map").suggestions[0] == knowledge_base().entries["safety-map"].questions[0]


def test_small_typing_mistakes_are_understood():
    assert entry_id("how dose safroute wrok") == "how-saferoute-works"
    assert entry_id("why this route recomended") == "why-recommended"
    assert entry_id("privcy") == "privacy"


# The endpoint


def test_the_shape_of_a_reply(client):
    reply = ask(client, "How does SafeRoute work?", page="/app").json()
    assert set(reply) == {"kind", "reply", "emergency", "suggestions", "links"}
    assert set(reply["emergency"]) == {"text", "local", "contacts"}
    assert reply["links"] == [{"label": "SafeRoute", "path": "/app/route"}]


@pytest.mark.parametrize("message", ["x" * 501, "help " * 101, "", "   ", None, 5, ["help"]])
def test_a_message_that_is_empty_or_too_long_is_refused(client, message):
    response = ask(client, message)
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "invalid_input"


def test_a_message_of_500_characters_is_answered(client):
    assert ask(client, "help " + "x" * 495).json()["kind"] == "urgent"


def test_an_emoji_that_was_cut_in_half_does_not_stop_a_message(client):
    # A text box that cuts at 500 characters can leave half an emoji behind.
    body = '{"message": "help me \\ud83d"}'
    response = client.post("/api/chatbot/message", content=body, headers={"Content-Type": "application/json"})
    assert (response.status_code, response.json()["kind"]) == (200, "urgent")


def test_html_comes_back_nowhere(client):
    assert "<b>" not in ask(client, "<b>private</b> <script>alert(1)</script>").text


@pytest.mark.parametrize("message", ["a " * 250, "following " * 50, "x" * 500, "madad " * 83, "ab cd ef " * 55, "ﷺ" * 500])
def test_long_messages_are_fast(message):
    knowledge_base()
    start = time.perf_counter()
    answer(message.strip(), "/app")
    assert time.perf_counter() - start < 0.25


def test_no_message_is_refused_because_there_were_many(client):
    # A limit for each address would let someone on the same Wi-Fi count her messages, and use the limit up.
    assert {ask(client, "What is a hotspot?").status_code for _ in range(200)} == {200}


def test_letters_that_grow_are_cut_after_500(monkeypatch):
    compared = []
    monkeypatch.setattr(chatbot_service, "score_entries", lambda text, page: compared.append(text) or {})
    answer("ﷺ" * 500, None)
    assert [len(text) for text in compared] == [500]


def test_a_message_is_not_in_the_log_and_not_in_an_error(app, caplog, monkeypatch):
    caplog.set_level(logging.DEBUG)

    def crash(message, page):
        raise RuntimeError(message)

    with TestClient(app, raise_server_exceptions=False) as client:
        answered = ask(client, "private-words help")
        too_long = ask(client, "private-words" * 50)
        monkeypatch.setattr(chatbot_service, "answer", crash)
        crashed = ask(client, "private-words help")
    assert [response.status_code for response in (answered, too_long, crashed)] == [200, 422, 500]
    logging.getLogger("any.library").error("Something failed")
    assert "Something failed" in caplog.text
    for text in (answered.text, too_long.text, crashed.text, caplog.text):
        assert "private-words" not in text


def test_a_message_is_not_stored(client, settings):
    ask(client, "private-words help")
    client.app.state.session_factory.kw["bind"].dispose()
    database = settings.database_url.removeprefix("sqlite:///")
    with open(database, "rb") as file:
        assert b"private-words" not in file.read()


def test_the_api_description_names_the_reply(app):
    assert "ChatReply" in app.openapi()["components"]["schemas"]
