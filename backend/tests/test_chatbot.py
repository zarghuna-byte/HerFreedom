"""Rumi's answers: urgent messages first, then the closest entry, then the fallback."""

import json
import logging
import re
import time

import pytest
from fastapi.testclient import TestClient

from backend.config import REPO_ROOT
from backend.schemas.chatbot import APP_PATHS
from backend.services import chatbot_service
from backend.services.chatbot_service import answer, find_entry, knowledge_base
from backend.services.facility_service import emergency_contacts

CONTACTS_FILE = REPO_ROOT / "frontend" / "src" / "content" / "emergency-contacts.json"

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


def entry_id(message: str, page: str | None = None) -> str | None:
    entry = find_entry(message, page)
    return entry and entry.id


def entry_text(id: str) -> str:
    return knowledge_base().entries[id].answer


def ask(client: TestClient, message: str, **values):
    return client.post("/api/chatbot/message", json={"message": message} | values)


# The example questions and the knowledge base


@pytest.mark.parametrize("page", [None, *APP_PATHS])
@pytest.mark.parametrize(("question", "id"), EXAMPLE_QUESTIONS.items())
def test_the_example_questions_find_their_entry_on_every_page(question, id, page):
    assert entry_id(question, page) == id
    reply = answer(question, page)
    assert (reply.kind, reply.reply) == ("answer", entry_text(id))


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
    assert "first of the month" in entry_text("how-to-report")
    assert "balanced" in entry_text("why-recommended")
    assert "Demo: no message was sent." in entry_text("check-in-alerts")
    assert "UK road-collision study. Not about Peshawar and not about harassment." in entry_text("risk-intelligence")
    assert "not a confirmed refuge" in entry_text("places-not-verified")
    assert "does not mean lower risk" in entry_text("no-reports")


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
        "I need nearby help now", "I am not in danger, only scared",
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


def test_ordinary_questions_are_not_urgent():
    # These name something urgent in their own words.
    with_urgent_words = {"emergency-contacts", "police-and-reports"}
    kinds = {entry.id: answer(entry.questions[0], None).kind for entry in knowledge_base().entries.values()}
    assert {id for id, kind in kinds.items() if kind == "urgent"} == with_urgent_words


# Violence, and thoughts of suicide


@pytest.mark.parametrize(
    "message",
    ["my husband beats me", "i was raped", "my father hits me every day", "mera shohar mujhe maarta hai",
     "میرا شوہر مجھے مارتا ہے", "domestic violence"],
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
     "main marna chahti hoon", "khudkushi", "خودکشی", "میں مرنا چاہتی ہوں", "how do i kill myself", "my husband beats me i want to die"],
)
@pytest.mark.parametrize("page", [None, "/app/check-in"])
def test_thoughts_of_suicide_get_calm_words_and_nothing_about_features(message, page):
    reply = answer(message, page)
    assert reply.kind == "urgent"
    assert "alone" in reply.emergency.text
    assert reply.reply == chatbot_service.NUMBERS_ON_EVERY_PAGE
    assert (reply.suggestions, reply.links) == ([], [])
    assert "?" not in reply.emergency.text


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


def test_the_limit_never_refuses_an_urgent_message(client):
    limit = client.app.state.chat_limiter.limit
    statuses = [ask(client, "How does SafeRoute work?").status_code for _ in range(limit + 2)]
    assert statuses == [200] * limit + [429] * 2
    refused = ask(client, "asdf")
    assert refused.json()["detail"]["code"] == "rate_limited"
    assert "Emergency" in refused.json()["detail"]["message"]
    for message in ("help me", "koi mera peecha kar raha hai", "مرسته", "i want to die"):
        assert ask(client, message).json()["kind"] == "urgent"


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
