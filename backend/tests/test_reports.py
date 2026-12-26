import json
import logging
import re
import sqlite3
import urllib.error
import urllib.request
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from datetime import UTC, date, datetime, time, timedelta
from hashlib import sha256
from itertools import count, groupby
from pathlib import Path
from threading import BrokenBarrierError, Barrier, Event, Lock
from time import sleep

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, event, inspect, select, update

from backend.database.reports import Report
from backend.database.users import User
from backend.geo.area import snap_to_cell
from backend.schemas.common import Point
from backend.schemas.reports import NewReport
from backend.services import auth_service, housekeeping, report_service
from backend.services.report_service import SENSITIVE, public_reports
from backend.tests.conftest import free_port, running_server, server_command

# The clock fixture says 15 January 2026, 12:00 in Peshawar.
HERE = {"lat": 34.01234, "lon": 71.55678}
CELL = {"lat": 34.01125, "lon": 71.55625}
NEXT_CELL = {"lat": 34.01234, "lon": 71.55978}
HOME = "192.0.2.1"  # one internet connection that several people share
FEBRUARY = datetime(2026, 1, 31, 19, 0, tzinfo=UTC)  # the first moment of February in Peshawar
MARCH = datetime(2026, 2, 28, 19, 0, tzinfo=UTC)
PASSWORD = "a long test password"
PUBLIC_KEYS = {"id", "category", "cell", "month", "time_band", "verification"}


def body(**changes) -> dict:
    return {"category": "poor_lighting", "point": HERE, "happened_on": "2026-01-14", "time": "14:37"} | changes


def post(browser: TestClient, content: str):
    """Send this exact text. The test client's own `json=` refuses some values that a visitor can send."""
    return browser.post("/api/reports", content=content, headers={"Content-Type": "application/json"})


def register(browser: TestClient, name: str) -> dict:
    account = {"email": f"{name}@example.org", "password": PASSWORD, "display_name": name}
    return browser.post("/api/auth/register", json=account).json()


@pytest.fixture
def send(app, client, clock):
    """Send a report as a new visitor, so that the hourly limit does not get in the way."""
    addresses = (f"198.51.100.{n}" for n in count(1))

    def send(address: str | None = None, **changes):
        visitor = TestClient(app, client=(address or next(addresses), 50000))
        return post(visitor, json.dumps(body(**changes)))

    return send


@pytest.fixture
def rows(db):
    def rows() -> list[Report]:
        db.rollback()  # see what the app has saved since the last look
        return list(db.scalars(select(Report)))

    return rows


@pytest.fixture
def moderator(app, client, clock, db) -> TestClient:
    browser = TestClient(app, client=("203.0.113.5", 50000))
    register(browser, "moderator")
    db.execute(update(User).where(User.email == "moderator@example.org").values(role="moderator"))
    db.commit()
    return browser


@pytest.fixture
def ask(moderator):
    """Send a request as the moderator, who signs in again when her session has ended."""

    def ask(method: str, path: str, **request):
        reply = moderator.request(method, path, **request)
        if reply.status_code == 401:
            moderator.post("/api/auth/login", json={"email": "moderator@example.org", "password": PASSWORD})
            reply = moderator.request(method, path, **request)
        return reply

    return ask


@pytest.fixture
def queue(ask):
    def queue(**params) -> list[dict]:
        return ask("GET", "/api/moderation/reports", params=params).json()["reports"]

    return queue


@pytest.fixture
def decide(ask):
    def decide(report_id: str, action: str, **more):
        return ask("POST", f"/api/moderation/reports/{report_id}", json={"action": action} | more)

    return decide


@pytest.fixture
def add(send, rows, decide):
    """Send one more report and decide on it. Gives its id."""
    numbers = count(1)

    def add(action: str | None = "approve_unverified", **changes) -> str:
        before = {row.id for row in rows()}
        assert send(**{"description": f"Text number {next(numbers)}"} | changes).status_code == 201
        [new_id] = {row.id for row in rows()} - before
        if action:
            assert decide(new_id, action).status_code == 200
        return new_id

    return add


@pytest.fixture
def shown(client):
    """The ids that the public list shows."""

    def shown(**filters) -> set[str]:
        response = client.get("/api/reports", params=filters)
        assert response.status_code == 200
        return {report["id"] for report in response.json()}

    return shown


def assert_refused(response, code: str, status: int = 422) -> str:
    assert response.status_code == status
    detail = response.json()["detail"]
    assert set(detail) == {"code", "message"}
    assert detail["code"] == code
    return detail["message"]


# Sending a report


def test_a_new_report_waits_for_review_and_is_not_public(send, rows, client):
    response = send()
    assert response.status_code == 201
    [row] = rows()
    assert row.status == "pending"
    assert client.get("/api/reports").json() == []


def test_the_reply_says_it_waits_for_review_and_holds_no_id(send, rows):
    response = send()
    assert set(response.json()) == {"message"}
    assert "review" in response.json()["message"]
    assert rows()[0].id not in response.text
    assert "set-cookie" not in response.headers


def test_the_stored_row_holds_only_coarse_facts(send, rows):
    send(description="  The lamp is broken. ", supporting_text="Seen by two people")
    [row] = rows()
    stored = {column.key: getattr(row, column.key) for column in inspect(Report).columns}
    # A new column needs a new look at what it could tell about the person.
    assert stored.pop("id") == row.id and len(row.id) == 32
    assert stored == {
        "category": "poor_lighting",
        "cell_lat": CELL["lat"],
        "cell_lon": CELL["lon"],
        "happened_on": date(2026, 1, 14),
        "time_band": "afternoon",
        "description": "The lamp is broken.",
        "supporting_text": "Seen by two people",
        "text_removed": False,
        "submitted_on": date(2026, 1, 15),
        "over_limit": False,
        "status": "pending",
        "verification": None,
        "moderated_on": None,
        "public_from": None,
    }


def test_the_database_does_not_number_the_rows_by_arrival(send, db):
    send()
    # SQLite gives each row a hidden running number unless the table asks it not to.
    with pytest.raises(Exception, match="no such column"):
        db.connection().exec_driver_sql("select rowid from reports")


def test_the_day_of_sending_is_the_day_in_peshawar(send, rows, clock):
    clock.now = datetime(2026, 1, 15, 19, 30, tzinfo=UTC)
    send()
    assert rows()[0].submitted_on == date(2026, 1, 16)


@pytest.mark.parametrize(
    "at, band",
    [
        ("00:00", "night"), ("04:59", "night"), ("05:00", "morning"), ("11:59", "morning"),
        ("12:00", "afternoon"), ("16:59", "afternoon"), ("17:00", "evening"), ("20:59", "evening"),
        ("21:00", "night"), ("23:59", "night"),
    ],
)
def test_time_bands(at, band):
    assert report_service.band_of(time.fromisoformat(at)) == band


@pytest.mark.parametrize("band", ["morning", "afternoon", "evening", "night"])
def test_a_time_band_can_be_given_instead_of_a_time(send, rows, band):
    assert send(time=None, time_band=band).status_code == 201
    assert rows()[0].time_band == band


@pytest.mark.parametrize(
    "changes",
    [
        {"time": None},
        {"time_band": "night"},
        {"time": "14:37+05:00"},
        {"time": "half past two"},
        {"time": None, "time_band": "noon"},
        {"category": "gossip"},
        {"point": None},
        {"point": {"lat": 34.01}},
        {"happened_on": None},
        {"happened_on": "2026-02-30"},
        {"description": "x" * 1001},
        {"supporting_text": "x" * 501},
    ],
)
def test_a_report_needs_complete_and_valid_details(send, rows, changes):
    assert_refused(send(**changes), "invalid_input")
    assert rows() == []


def test_the_longest_texts_are_kept_whole(send, rows):
    assert send(description="م" * 1000, supporting_text="y" * 500).status_code == 201
    assert (rows()[0].description, rows()[0].supporting_text) == ("م" * 1000, "y" * 500)


@pytest.mark.parametrize("sent, kept", [
    # A text box with a length limit can cut an emoji in two.
    ("Dark here \ud83c", "Dark here \N{REPLACEMENT CHARACTER}"),
    # A copied text can bring marks that nobody sees.
    ("One\x0blamp\x00is\x7fout\x85", "One lamp is out"),
    ("\x00\x07", None),
    # These have a meaning: new lines and tabs, and the joiners of Urdu words and of some emoji.
    ("One line\nand\tanother\r\nand one more", "One line\nand\tanother\r\nand one more"),
    ("می\u200cخواہم 👩\u200d⚕️", "می\u200cخواہم 👩\u200d⚕️"),
])
@pytest.mark.parametrize("field", ["description", "supporting_text"])
def test_marks_that_cannot_be_shown_do_not_stop_a_report(send, rows, field, sent, kept):
    assert send(**{field: sent}).status_code == 201
    assert getattr(rows()[0], field) == kept


@pytest.mark.parametrize(
    "point",
    [
        {"lat": 33.6844, "lon": 73.0479},  # Islamabad
        {"lat": 71.55, "lon": 34.01},
        {"lat": 34.0701, "lon": 71.55},
        {"lat": float("nan"), "lon": 71.55},
        {"lat": float("inf"), "lon": 71.55},
    ],
)
def test_points_outside_peshawar_are_refused(send, rows, point):
    assert "Peshawar" in assert_refused(send(point=point), "outside_area")
    assert rows() == []


@pytest.mark.parametrize(
    "happened_on, when, accepted",
    [
        ("2026-01-15", {"time": "23:59"}, True),
        ("2026-01-15", {"time_band": "night"}, True),
        ("2026-01-16", {"time": "00:30"}, True),
        ("2026-01-16", {"time": "00:31"}, False),
        ("2026-01-16", {"time_band": "night"}, True),
        ("2026-01-16", {"time_band": "morning"}, False),
        ("2026-01-17", {"time": "00:00"}, False),
        ("2026-01-17", {"time_band": "night"}, False),
        ("9999-12-31", {"time": "23:59"}, False),
    ],
)
def test_the_future_is_judged_in_peshawar(send, rows, clock, happened_on, when, accepted):
    clock.now = datetime(2026, 1, 15, 19, 30, tzinfo=UTC)  # 16 January, 00:30 in Peshawar
    response = send(**{"time": None, "happened_on": happened_on} | when)
    if accepted:
        assert response.status_code == 201
    else:
        assert "future" in assert_refused(response, "invalid_input")
    assert len(rows()) == accepted


@pytest.mark.parametrize(
    "today, happened_on, accepted",
    [
        ("2026-01-15", "2025-01-15", True),
        ("2026-01-15", "2025-01-14", False),
        ("2026-01-15", "0001-01-01", False),
        ("2028-02-29", "2027-02-28", False),
        ("2028-02-29", "2027-03-01", True),
        ("2029-02-28", "2028-02-29", True),
        ("2029-03-01", "2028-02-29", False),
    ],
)
def test_events_older_than_twelve_months_are_refused(send, rows, clock, today, happened_on, accepted):
    clock.now = datetime.fromisoformat(f"{today}T12:00:00+05:00")
    response = send(happened_on=happened_on)
    if accepted:
        assert response.status_code == 201
    else:
        assert "12 months" in assert_refused(response, "invalid_input")
    assert len(rows()) == accepted


@pytest.mark.parametrize(
    "content",
    [
        json.dumps(body(category="private-words", description="private-words")),
        json.dumps(body(description="private-words " * 100)),
        json.dumps(body(time="private-words", description="private-words")),
        json.dumps(body(happened_on="2026-02-01", description="private-words")),
        json.dumps(body(point={"lat": 1, "lon": 2}, description="private-words")),
        '{"description": "private-words", ',
        '"private-words"',
    ],
)
def test_a_refusal_repeats_nothing_and_logs_nothing(client, clock, caplog, capfd, content):
    caplog.set_level(logging.DEBUG)
    response = post(client, content)
    assert response.status_code == 422
    assert set(response.json()["detail"]) == {"code", "message"}
    printed = capfd.readouterr()
    for text in (response.text, str(response.headers), caplog.text, printed.out, printed.err):
        assert "private-words" not in text


# Nothing links a report to a person


def test_sending_a_report_never_looks_at_the_session(client, clock, rows, monkeypatch):
    register(client, "amina")

    def fail(*_):
        raise AssertionError("The session was read.")

    monkeypatch.setattr(auth_service, "find_session_user", fail)
    assert client.post("/api/reports", json=body()).status_code == 201
    assert len(rows()) == 1


def everything_in(database: Path) -> Iterator[tuple[str, object]]:
    with sqlite3.connect(database) as connection:
        tables = [name for [name] in connection.execute("select name from sqlite_master where type = 'table'")]
        for table in tables:
            for row in connection.execute(f"select * from {table}"):
                yield from ((table, value) for value in row)
    connection.close()


def test_a_report_sent_while_signed_in_leaves_no_trace_of_the_person(tmp_path):
    port = free_port()
    base = f"http://127.0.0.1:{port}"
    today = datetime.now(report_service.KARACHI).date()
    account = {"email": "amina@example.org", "password": PASSWORD, "display_name": "Amina"}
    report = body(category="street_harassment", description="A made-up text", time="14:37:41")

    def send(path: str, content: dict, cookie: str = ""):
        headers = {"Content-Type": "application/json", "Cookie": cookie}
        return urllib.request.urlopen(
            urllib.request.Request(f"{base}{path}", json.dumps(content).encode(), headers), timeout=10
        )

    with running_server(server_command("start", port), base, tmp_path) as log_path:
        with send("/api/auth/register", account) as reply:
            user = json.load(reply)
            cookie = reply.headers["Set-Cookie"].partition(";")[0]
        with send("/api/reports", report | {"happened_on": str(today - timedelta(days=1))}, cookie) as reply:
            assert reply.status == 201
        with pytest.raises(urllib.error.HTTPError) as error:
            send("/api/reports", report | {"happened_on": str(today + timedelta(days=2))}, cookie)
        assert error.value.code == 422
        error.value.close()

    saved = list(everything_in(tmp_path / "server.db"))
    assert ("reports", "A made-up text") in saved
    token = cookie.partition("=")[2]
    who = [user["id"], user["email"], "Amina", token, sha256(token.encode()).hexdigest()]
    exact = ["127.0.0.1", "34.01234", "71.55678", "14:37"]
    accounts = {"users", "user_sessions"}
    assert [(t, v) for t, v in saved for word in who if t not in accounts and word in str(v)] == []
    assert [(t, v) for t, v in saved for word in exact if word in str(v)] == []

    output = log_path.read_text()
    output = output.partition("Uvicorn running on")[2].partition("\n")[2]  # that line names the server itself
    assert "Shutting down" in output
    assert [word for word in [*who, *exact, "A made-up text", "/api/"] if word in output] == []


def test_account_export_and_deletion_know_nothing_of_reports(client, clock, rows):
    register(client, "amina")
    client.post("/api/reports", json=body(description="A made-up text"))
    export = client.get("/api/account/export")
    assert "report" not in export.text and "A made-up text" not in export.text
    assert client.request("DELETE", "/api/account", json={"password": PASSWORD}).status_code == 204
    assert len(rows()) == 1


# The limit for one address


def test_after_five_reports_an_address_gets_the_same_reply_but_goes_to_the_end_of_the_queue(send, rows, queue, clock):
    replies = [send(HOME, description=f"Text {n}") for n in range(7)]
    assert {(reply.status_code, reply.content) for reply in replies} == {(201, replies[0].content)}
    assert all(reply.headers == replies[0].headers for reply in replies)
    assert {row.description: row.over_limit for row in rows()} == {f"Text {n}": n >= 5 for n in range(7)}
    clock.now += timedelta(days=1)
    send(description="From elsewhere")
    listed = [(report["description"], report["over_limit"]) for report in queue()]
    assert listed[5] == ("From elsewhere", False)
    assert set(listed[6:]) == {("Text 5", True), ("Text 6", True)}


@pytest.mark.parametrize("action", ["approve_unverified", "reject"])
def test_the_decision_clears_the_mark(send, rows, decide, action):
    for n in range(6):
        send(HOME, description=f"Text {n}")
    [marked] = [row.id for row in rows() if row.over_limit]
    assert decide(marked, action).json()["over_limit"] is False
    assert not any(row.over_limit for row in rows())


@pytest.mark.parametrize("sent_before", [0, 3, 4, 5, 9])
def test_someone_at_home_cannot_notice_her_report(send, rows, sent_before):
    probes = [
        {"extra_notes": "x"},
        {"extra_notes": "x", "description": "Hers", "category": "street_harassment"},
        {"description": "His"},  # a duplicate of his own
        {"happened_on": "2026-01-20"},
        {"point": {"lat": 33.6844, "lon": 73.0479}},
        {"category": "gossip"},
    ]
    for n in range(sent_before):
        send(HOME, description=f"His {n}")
    his = send(HOME, description="His")

    def answers():
        replies = [send(HOME, **probe) for probe in probes * 3]
        return [(reply.status_code, reply.headers, reply.content) for reply in replies]

    before = answers()
    hers = send(HOME, category="street_harassment", description="Hers")
    assert answers() == before
    # Neither a guess at her exact words nor one more report of his own looks different.
    guess = send(HOME, category="street_harassment", description="Hers")
    one_more = send(HOME, description="One more of his")
    assert hers.status_code == 201
    assert hers.content == his.content == guess.content == one_more.content
    assert [row.description for row in rows()].count("Hers") == 1


@pytest.mark.parametrize("from_her", [0, 1, 2])
def test_counting_the_replies_does_not_tell_how_many_reports_she_sent(send, from_her):
    for n in range(from_her):
        send(HOME, category="street_harassment", description=f"Hers {n}")
    # There was a limit once. He repeated one report until it was refused: 205 replies when she had
    # sent nothing, 204 when she had sent one.
    replies = [send(HOME, description="His") for _ in range(210)]
    assert [reply.status_code for reply in replies].count(201) == 210
    assert {(reply.content, str(reply.headers)) for reply in replies} == {(replies[0].content, str(replies[0].headers))}


def test_someone_at_home_cannot_keep_her_report_out(send, rows):
    for n in range(30):
        send(HOME, description=f"His {n}")
        send(HOME, extra_notes="x")
    assert send(HOME, category="street_harassment", description="Hers").status_code == 201
    assert "Hers" in {row.description for row in rows()}


def test_the_work_for_a_report_does_not_depend_on_earlier_ones(app, send, monkeypatch):
    # Otherwise the time of a reply could tell what the reply itself does not.
    monkeypatch.setattr(report_service, "MAX_MARKED_REPORTS", 1)

    def work_for(description: str) -> list[str]:
        statements = []

        def note(connection, cursor, statement, *_):
            statements.append(statement)

        engine = app.state.session_factory.kw["bind"]
        event.listen(engine, "before_cursor_execute", note)
        send(HOME, description=description)
        event.remove(engine, "before_cursor_execute", note)
        return statements

    first, *later = [work_for(f"Text {n}") for n in range(9)]  # from the sixth on they are marked
    assert later == [first] * 8
    assert first and "LIMIT" not in "".join(first)  # a search that stops at the first match is faster with one
    duplicate = work_for("Text 0")
    assert len(duplicate) == len(first)
    assert duplicate[:-1] == first[:-1]


def test_only_stored_reports_count(send, rows):
    for _ in range(4):
        send(HOME)  # stored once
        send(HOME, extra_notes="x")
        send(HOME, happened_on="2026-01-20")
    for n in range(4):
        send(HOME, description=f"Text {n}")
    assert [row.over_limit for row in rows()] == [False] * 5
    send(HOME, description="Text 5")
    assert sum(row.over_limit for row in rows()) == 1


def test_addresses_of_one_ipv6_network_count_together(send, rows):
    for n in range(6):
        send(f"2001:db8::{n + 1}", description=f"Text {n}")
    send("2001:db8:0:1::1", description="Another network")
    assert {row.description for row in rows() if row.over_limit} == {"Text 5"}


def test_only_the_last_hour_counts(send, rows, monkeypatch):
    now = 1000.0
    monkeypatch.setattr("backend.services.rate_limit.monotonic", lambda: now)
    for n in range(6):
        send(HOME, description=f"Text {n}")
    now += 3600
    send(HOME, description="An hour later")
    assert {row.description for row in rows() if row.over_limit} == {"Text 5"}


def test_the_limit_keeps_no_address_and_forgets_its_salt_each_day(app, send, clock):
    send(HOME, description="One")
    clock.now += timedelta(hours=11, minutes=59)
    send(HOME, description="Two")
    clock.now += timedelta(minutes=1)  # midnight in Peshawar
    send(HOME, description="Three")
    keys = list(app.state.report_limit._limiter._hits)
    assert len(keys) == 2
    assert all(len(key) == 64 for key in keys)
    assert sha256(HOME.encode()).hexdigest() not in keys


def test_two_running_apps_name_an_address_differently():
    now = datetime(2026, 1, 15, tzinfo=UTC)
    first, second = report_service.ReportLimit(), report_service.ReportLimit()
    assert not first.is_over(HOME, now) and not second.is_over(HOME, now)
    assert set(first._limiter._hits).isdisjoint(second._limiter._hits)


# A flood of reports


def stored(number: int, **facts) -> list[Report]:
    place = {"cell_lat": CELL["lat"], "cell_lon": CELL["lon"], "category": "other"}
    days = {"happened_on": date(2026, 1, 14), "time_band": "night", "submitted_on": date(2026, 1, 15)}
    return [Report(**place, **days, description=f"Flood {n}", **facts) for n in range(number)]


def test_five_thousand_marked_reports_are_kept_and_no_other_is_deleted(app, db, rows, clock):
    db.add_all(stored(5010, over_limit=True))
    db.add_all(stored(20))
    # The decision clears the mark. Even if it did not, a decided report would stay.
    db.add_all(stored(3, over_limit=True, status="rejected"))
    db.commit()
    for _ in range(2):
        housekeeping.run_jobs(app.state.session_factory, clock.now)
        kept = [(row.status, row.over_limit) for row in rows()]
        assert kept.count(("pending", True)) == 5000
        assert kept.count(("pending", False)) == 20
        assert kept.count(("rejected", True)) == 3


def test_chance_decides_which_marked_reports_are_deleted(app, db, rows, clock, monkeypatch):
    monkeypatch.setattr(report_service, "MAX_MARKED_REPORTS", 30)
    flood = stored(60, over_limit=True)
    db.add_all(flood)
    db.commit()
    arrived = [report.id for report in flood]
    housekeeping.run_jobs(app.state.session_factory, clock.now)
    kept = {row.id for row in rows()}
    assert len(kept) == 30
    for order in (arrived, sorted(arrived)):
        assert kept not in (set(order[:30]), set(order[30:]))


def test_in_a_flood_every_report_gets_the_usual_reply(app, send, rows, clock, monkeypatch):
    monkeypatch.setattr(report_service, "MAX_MARKED_REPORTS", 3)
    replies = [send(HOME, description=f"Flood {n}") for n in range(20)]
    housekeeping.run_jobs(app.state.session_factory, clock.now)
    assert [row.over_limit for row in rows()].count(True) == 3
    replies += [send(HOME, description="Hers"), send(description="From elsewhere"), send(HOME, description="Flood 19")]
    assert {(reply.status_code, reply.content) for reply in replies} == {(201, replies[0].content)}
    # A visitor from elsewhere loses nothing, however long the flood goes on.
    housekeeping.run_jobs(app.state.session_factory, clock.now)
    assert "From elsewhere" in {row.description for row in rows()}


# Duplicates and the hidden field


@pytest.mark.parametrize("texts", [{}, {"description": "The same text", "supporting_text": "And more"}])
def test_a_duplicate_gets_the_same_reply_and_is_not_stored(send, rows, texts):
    first = send(**texts)
    # Another point of the same cell, another time of the same part of the day, spaces around the text.
    again = send(
        **{key: f" {text}\n" for key, text in texts.items()}, point={"lat": 34.0101, "lon": 71.5551}, time="12:00"
    )
    assert (again.status_code, again.content) == (first.status_code, first.content)
    assert again.headers == first.headers
    assert len(rows()) == 1


@pytest.mark.parametrize(
    "change",
    [
        {"category": "other"},
        {"point": NEXT_CELL},
        {"happened_on": "2026-01-13"},
        {"description": "Another text"},
        {"description": None},
        {"supporting_text": "Another text"},
    ],
)
def test_a_report_with_one_difference_is_not_a_duplicate(send, rows, change):
    send(description="The same text")
    send(**{"description": "The same text"} | change)
    assert len(rows()) == 2


@pytest.mark.parametrize("time", ["11:59", "17:00", "23:00"])
def test_another_part_of_the_day_is_another_report_without_a_text_too(send, rows, time):
    send()  # 14:37
    send(time=time)
    assert len(rows()) == 2


def test_equal_reports_sent_at_the_same_moment_are_stored_once(send, rows):
    with ThreadPoolExecutor(8) as visitors:
        replies = list(visitors.map(lambda _: send(description="The same text"), range(8)))
    assert [reply.status_code for reply in replies] == [201] * 8
    assert len(rows()) == 1


def test_a_report_waits_for_an_equal_one_that_is_being_stored(app, client, clock, rows):
    new, limit = NewReport(**body()), app.state.report_limit

    def save_another():
        with app.state.session_factory() as db:
            report_service.save_report(db, new, limit, HOME, clock.now)
            db.commit()

    with ThreadPoolExecutor(1) as other_visitor, app.state.session_factory() as db:
        report_service.save_report(db, new, limit, HOME, clock.now)
        another = other_visitor.submit(save_another)
        with pytest.raises(TimeoutError):
            another.result(timeout=0.2)
        db.commit()
        another.result(timeout=5)
    assert len(rows()) == 1


@pytest.mark.parametrize("text", ["A text", None])
def test_a_new_report_is_no_duplicate_of_one_that_was_erased(add, send, rows, clock, app, text):
    # Erasing leaves the first day of the month and no text, and that says nothing about the real ones.
    add(description=text, happened_on="2026-01-10")
    clock.now += timedelta(days=30)
    housekeeping.run_jobs(app.state.session_factory, clock.now)
    assert send(happened_on="2026-01-01").status_code == 201
    assert len(rows()) == 2


def test_a_rejected_report_does_not_block_an_equal_new_one(add, send, rows):
    add("reject", description=None)
    send()
    assert [row.status for row in rows()].count("pending") == 1
    send()
    assert len(rows()) == 2


def test_the_hidden_field_gets_the_same_reply_and_stores_nothing(send, rows):
    normal = send(description="A real report")
    trapped = send(description="Buy now", extra_notes="https://spam.example")
    assert (trapped.status_code, trapped.content) == (normal.status_code, normal.content)
    assert trapped.headers == normal.headers
    assert [row.description for row in rows()] == ["A real report"]


# The public list


def test_an_approved_report_shows_only_the_public_facts(add, client):
    report_id = add(description="private-words", supporting_text="private-words")
    response = client.get("/api/reports")
    assert response.json() == [
        {
            "id": report_id,
            "category": "poor_lighting",
            "cell": CELL,
            "month": "2026-01",
            "time_band": "afternoon",
            "verification": "unverified",
        }
    ]
    assert set(response.json()[0]) == PUBLIC_KEYS
    assert "private-words" not in response.text


def test_rejected_reports_stay_hidden(add, shown, clock):
    for category in ("poor_lighting", *SENSITIVE, *SENSITIVE):
        add("reject", category=category)
    assert shown() == set()
    clock.now = FEBRUARY
    assert shown() == set()


@pytest.mark.parametrize("decided", [datetime(2026, 1, 15, 7, 0, tzinfo=UTC), FEBRUARY - timedelta(seconds=1)])
def test_sensitive_reports_appear_together_when_the_next_month_begins(add, shown, clock, decided):
    clock.now = decided
    ids = {add(category="street_harassment") for _ in range(3)}
    assert shown() == set()
    clock.now = FEBRUARY - timedelta(seconds=1)
    assert shown() == set()
    clock.now = FEBRUARY
    assert shown() == ids


def test_a_report_decided_in_december_appears_in_january(add, rows, clock):
    clock.now = datetime(2025, 12, 31, 7, 0, tzinfo=UTC)
    add(category="street_harassment", happened_on="2025-12-30")
    assert rows()[0].public_from == date(2026, 1, 1)


def test_sensitive_reports_need_three_in_the_cell(add, shown, clock):
    # Both sensitive categories and all dates count together.
    first = add(category="street_harassment", happened_on="2025-06-01")
    second = add("approve_verified", category="concerning_conditions", time="23:00")
    clock.now = FEBRUARY
    assert shown() == set()
    third = add(category="street_harassment")
    # The third one waits for its own month, and until then it does not count either.
    assert shown() == set()
    clock.now = MARCH
    assert shown() == {first, second, third}


def test_a_new_sensitive_report_in_an_open_cell_waits_too(add, shown, clock):
    ids = {add(category="street_harassment") for _ in range(3)}
    clock.now = FEBRUARY
    late = add(category="street_harassment")
    assert shown() == ids
    clock.now = MARCH
    assert shown() == ids | {late}


def test_only_approved_sensitive_reports_of_the_same_cell_count(add, shown, clock):
    for _ in range(2):
        add(category="street_harassment")
    add(None, category="street_harassment")
    add("reject", category="street_harassment")
    add(category="street_harassment", point=NEXT_CELL)
    lighting = add(category="poor_lighting")
    assert shown() == {lighting}  # it appears at once
    clock.now = FEBRUARY
    assert shown() == {lighting}


@pytest.mark.parametrize(
    "status, category", [("rejected", "street_harassment"), ("pending", "street_harassment"), ("approved", "other")]
)
def test_a_wrong_date_on_another_report_does_not_open_a_cell(add, db, shown, clock, status, category):
    # Only approved sensitive reports should have this date. The count must not depend on that.
    others = {add(category="street_harassment") for _ in range(2)}
    [wrong] = stored(1, status=status, verification="unverified", public_from=date(2026, 2, 1))
    wrong.category = category
    db.add(wrong)
    db.commit()
    clock.now = FEBRUARY
    assert others.isdisjoint(shown())


FILTERS = [
    {},
    *({"category": category} for category in ("street_harassment", "concerning_conditions", "poor_lighting", "other")),
    {"time_band": "afternoon"},
    {"time_band": "night"},
    {"date_from": "2026-01-14", "date_to": "2026-01-14"},
    {"date_from": "2026-01-01"},
    {"date_to": "2025-12-31"},
    {"category": "street_harassment", "date_from": "2026-01-14", "time_band": "afternoon"},
]


def test_no_answer_changes_when_there_are_hidden_reports(add, client, clock):
    add(category="poor_lighting")

    def answers():
        replies = [client.get("/api/reports", params=filters) for filters in FILTERS]
        return [(reply.status_code, reply.headers, reply.content) for reply in replies]

    before = answers()
    for action in ("approve_unverified", "approve_verified", "reject", None):
        add(action, category="street_harassment")
    assert answers() == before
    clock.now = FEBRUARY
    assert answers() == before  # two are approved
    add(category="concerning_conditions")
    assert answers() == before  # and now three, but one of them has to wait


def test_filters_work_on_what_is_already_public(add, shown, clock):
    old = add(category="street_harassment", happened_on="2025-12-31")
    night = add(category="street_harassment", time="23:00")
    conditions = add(category="concerning_conditions")
    lighting = add(category="poor_lighting", happened_on="2025-12-01")
    clock.now = FEBRUARY
    assert shown(category="concerning_conditions") == {conditions}
    assert shown(category="street_harassment") == {old, night}
    assert shown(time_band="night") == {night}
    assert shown(date_from="2026-01-01") == {night, conditions}
    assert shown(date_to="2025-12-31") == {old, lighting}
    assert shown(category="street_harassment", date_from="2026-01-01", time_band="night") == {night}
    assert shown(category="other") == set()


def test_date_filters_work_by_whole_months_so_they_cannot_find_the_day(add, shown):
    report = add(happened_on="2026-01-14")
    for day in ("2026-01-01", "2026-01-13", "2026-01-14", "2026-01-15", "2026-01-31"):
        assert shown(date_from=day) == shown(date_to=day) == shown(date_from=day, date_to=day) == {report}
    assert shown(date_from="2026-02-01") == shown(date_to="2025-12-31") == set()
    assert shown(date_from="0001-01-01", date_to="9999-12-31") == {report}


def test_a_changed_decision_that_leaves_two_hides_them_again(add, decide, shown, clock):
    ids = [add(category="street_harassment") for _ in range(3)]
    clock.now = FEBRUARY
    assert shown() == set(ids)
    decide(ids[0], "approve_verified", category="concerning_conditions")
    assert shown() == set(ids)  # it was public already, so it does not wait again
    decide(ids[0], "reject")
    assert shown() == set()
    decide(ids[0], "approve_verified")
    assert shown() == set()
    clock.now = MARCH
    assert shown() == set(ids)


def test_a_deletion_that_leaves_two_hides_them_again(add, db, shown, clock):
    ids = [add(category="concerning_conditions") for _ in range(3)]
    clock.now = FEBRUARY
    assert shown() == set(ids)
    db.execute(delete(Report).where(Report.id == ids[1]))
    db.commit()
    assert shown() == set()


def test_the_order_shows_the_month_and_nothing_about_arrival(add, client):
    for n in range(8):
        add(happened_on=f"2025-12-{28 - n}" if n % 2 else f"2026-01-{10 - n:02}")
    listed = [(report["month"], report["id"]) for report in client.get("/api/reports").json()]
    january, december = listed[:4], listed[4:]
    assert {month for month, _ in january} == {"2026-01"}
    assert {month for month, _ in december} == {"2025-12"}
    assert january == sorted(january) and december == sorted(december)  # ids are random


def test_the_public_list_does_not_read_the_texts(add, db):
    add(description="private-words")
    db.connection()
    statements = []
    event.listen(db.get_bind(), "before_cursor_execute", lambda *details: statements.append(details[2]))
    assert len(public_reports(db)) == 1
    [query] = statements
    assert set(re.findall(r"reports\.(\w+)", query.partition("FROM")[0])) == {
        "id", "category", "cell_lat", "cell_lon", "happened_on", "time_band", "verification",
    }


@pytest.fixture
def many_public_reports(db):
    day = date(2026, 1, 14)
    db.add_all(
        Report(
            cell_lat=CELL["lat"], cell_lon=CELL["lon"], category="other", happened_on=day, time_band="night",
            description="", submitted_on=day, moderated_on=day, status="approved", verification="unverified",
        )
        for _ in range(100)
    )
    db.commit()


def test_reports_are_read_one_at_a_time_and_a_save_gets_through(app, send, rows, many_public_reports):
    steps, reads, everyone = [], count(1), Barrier(9)

    def watch(connection, _cursor, statement, *_):
        """SQLite calls `step` again and again until the last row of a read is there."""
        read = next(reads)

        def step():
            steps.append(read)
            sleep(0.0005)  # lets the other threads go on

        is_public_list = statement.startswith("SELECT reports.id, reports.category")
        connection.connection.driver_connection.set_progress_handler(step if is_public_list else None, 100)

    def read_twice(browser):
        everyone.wait()
        return [browser.get("/api/reports") for _ in range(2)]

    event.listen(app.state.session_factory.kw["bind"], "before_cursor_execute", watch)
    with ThreadPoolExecutor(8) as threads:
        reading = [threads.submit(read_twice, TestClient(app)) for _ in range(8)]
        everyone.wait()
        assert send().status_code == 201
        replies = [reply for visitor in reading for reply in visitor.result()]
    turns = [read for read, _ in groupby(steps)]
    assert len(steps) > len(turns) == len(set(turns)) == 16  # each read came to its end before the next one began
    assert [len(reply.json()) for reply in replies] == [100] * 16
    assert len(rows()) == 101


def test_when_the_next_read_may_start_the_database_is_free_for_a_save(settings, many_public_reports, db, monkeypatch):
    saved = []

    class LockThatSavesAfterwards:
        def __enter__(self):
            assert db.in_transaction()  # nobody waits for a connection in here

        def __exit__(self, *_):
            with sqlite3.connect(settings.database_url.removeprefix("sqlite:///"), timeout=0) as other:
                saved.append(other.execute("UPDATE reports SET description = 'changed'").rowcount)

    monkeypatch.setattr(report_service, "_reading", LockThatSavesAfterwards())
    assert len(public_reports(db)) == 100
    assert saved == [100]


def test_a_read_that_fails_lets_the_next_one_start(many_public_reports, db, monkeypatch):
    monkeypatch.setattr(report_service, "_reading", Lock())  # so that a failure here stays in this test
    def fail(*_):
        raise RuntimeError

    event.listen(db.get_bind(), "before_cursor_execute", fail)
    with pytest.raises(RuntimeError):
        public_reports(db)
    event.remove(db.get_bind(), "before_cursor_execute", fail)
    assert not report_service._reading.locked()
    assert len(public_reports(db)) == 100


def test_public_reports_can_be_called_by_other_features(add, client, db):
    add("approve_verified")
    db.rollback()
    [report] = public_reports(db, category="poor_lighting", date_from=date(2026, 1, 1), time_band="afternoon")
    assert set(type(report).model_fields) == PUBLIC_KEYS
    assert report.cell == snap_to_cell(Point(**HERE))
    assert report.verification == "verified"
    assert public_reports(db, category="other") == []


def test_other_features_can_say_which_day_it_is(add, client, db, monkeypatch):
    for _ in range(3):
        add(category="street_harassment")
    db.rollback()
    assert public_reports(db, today=date(2026, 1, 31)) == []
    assert len(public_reports(db, today=date(2026, 2, 1))) == 3
    # Without a day it is today in Peshawar.
    monkeypatch.setattr(report_service, "get_now", lambda: FEBRUARY - timedelta(seconds=1))
    assert public_reports(db) == []
    monkeypatch.setattr(report_service, "get_now", lambda: FEBRUARY)
    assert len(public_reports(db)) == 3


@pytest.mark.parametrize("filters", [{"category": "private-words"}, {"time_band": "noon"}, {"date_from": "soon"}])
def test_unknown_filters_are_refused_without_repeating_them(client, filters):
    response = client.get("/api/reports", params=filters)
    assert_refused(response, "invalid_input")
    assert "private-words" not in response.text


# Moderation


def test_only_moderators_can_open_the_queue_or_decide(app, client, add):
    report_id = add(None)
    user = TestClient(app)
    register(user, "amina")
    for browser, status, code in ((client, 401, "sign_in_required"), (user, 403, "not_allowed")):
        queue = browser.get("/api/moderation/reports")
        assert_refused(queue, code, status)
        real, made_up = (
            browser.post(f"/api/moderation/reports/{name}", json={"action": "reject"}) for name in (report_id, "0" * 32)
        )
        assert_refused(real, code, status)
        assert real.content == made_up.content == queue.content


def test_the_queue_shows_moderators_the_whole_report(add, moderator):
    report_id = add(None, description="The lamp is broken.", supporting_text="Seen by two people")
    response = moderator.get("/api/moderation/reports")
    assert response.headers["Cache-Control"] == "no-store"
    assert response.json() == {
        "total": 1,
        "reports": [
            {
                "id": report_id,
                "category": "poor_lighting",
                "cell": CELL,
                "happened_on": "2026-01-14",
                "time_band": "afternoon",
                "description": "The lamp is broken.",
                "supporting_text": "Seen by two people",
                "text_removed": False,
                "submitted_on": "2026-01-15",
                "over_limit": False,
                "status": "pending",
                "verification": None,
                "moderated_on": None,
                "public_from": None,
                "same_cell": [],
            }
        ],
    }


def test_a_sensitive_report_comes_with_the_other_sensitive_ones_of_its_cell(add, queue, decide, clock):
    earlier = add(category="street_harassment", happened_on="2025-12-30", time="23:00")
    clock.now += timedelta(days=5)
    for _ in range(2):
        add(category="concerning_conditions")
    add("reject", category="concerning_conditions")
    add(category="street_harassment", point=NEXT_CELL)
    add(None, category="poor_lighting")
    hers = add(None, category="street_harassment")

    old = {"submitted_on": "2026-01-15", "category": "street_harassment", "month": "2025-12", "time_band": "night"}
    new = {"submitted_on": "2026-01-20", "category": "concerning_conditions", "month": "2026-01", "time_band": "afternoon"}
    others = [
        old | {"status": "approved", "count": 1},
        new | {"status": "approved", "count": 2},  # two on one day
        new | {"status": "rejected", "count": 1},
    ]
    carried = {report["category"]: report["same_cell"] for report in queue()}
    assert carried == {"street_harassment": others, "poor_lighting": []}
    assert decide(hers, "approve_unverified").json()["same_cell"] == others
    [seen_from_earlier] = [report["same_cell"] for report in queue(status="approved") if report["id"] == earlier]
    assert new | {"category": "street_harassment", "status": "approved", "count": 1} in seen_from_earlier
    assert sum(group["count"] for group in seen_from_earlier) == 4


def test_the_queue_lists_one_status_with_the_oldest_day_first(add, moderator, clock):
    start = clock.now
    ids = {}
    for day in (3, 1, 2):
        clock.now = start + timedelta(days=day)
        ids[day] = add(None)
    rejected, approved = add("reject"), add()

    def listed(**params):
        page = moderator.get("/api/moderation/reports", params=params).json()
        return [report["id"] for report in page["reports"]], page["total"]

    assert listed() == listed(status="pending") == ([ids[1], ids[2], ids[3]], 3)
    assert listed(limit=2) == ([ids[1], ids[2]], 3)
    assert listed(limit=2, offset=2) == ([ids[3]], 3)
    assert listed(status="rejected") == ([rejected], 1)
    assert listed(status="approved") == ([approved], 1)


def test_the_queue_shows_erased_reports_after_the_others(add, texts_after, send, queue):
    add(None)
    texts_after(days=90)
    for n in range(6):
        send(HOME, description=f"Text {n}")
    days = [(report["submitted_on"], report["over_limit"]) for report in queue()]
    assert days == [("2026-04-15", False)] * 5 + [(None, False), ("2026-04-15", True)]


@pytest.mark.parametrize(
    "params", [{"status": "lost"}, {"limit": 0}, {"limit": 101}, {"offset": -1}, {"offset": 10**30}]
)
def test_the_queue_refuses_wrong_paging(moderator, params):
    assert_refused(moderator.get("/api/moderation/reports", params=params), "invalid_input")


@pytest.mark.parametrize(
    "action, status, verification",
    [
        ("approve_unverified", "approved", "unverified"),
        ("approve_verified", "approved", "verified"),
        ("reject", "rejected", None),
    ],
)
def test_decisions(add, decide, client, rows, clock, action, status, verification):
    report_id = add(None)
    clock.now = datetime(2026, 1, 20, 20, 0, tzinfo=UTC)
    reply = decide(report_id, action)
    assert reply.status_code == 200
    expected = {"status": status, "verification": verification, "moderated_on": "2026-01-21", "public_from": None}
    assert reply.json() | expected == reply.json()
    assert reply.json()["id"] == report_id
    assert (rows()[0].status, rows()[0].verification) == (status, verification)
    assert [report["verification"] for report in client.get("/api/reports").json()] == ([verification] if verification else [])


def test_a_decision_can_be_changed_later(add, decide, client):
    report_id = add("approve_verified")
    for action, expected in (("approve_unverified", ["unverified"]), ("reject", []), ("approve_verified", ["verified"])):
        assert decide(report_id, action).status_code == 200
        assert [report["verification"] for report in client.get("/api/reports").json()] == expected


def test_a_date_left_on_a_rejected_report_is_not_used_when_it_is_approved(db, decide):
    [report] = stored(1, status="rejected", public_from=date(2025, 12, 1))
    report.category = "street_harassment"
    db.add(report)
    db.commit()
    assert decide(report.id, "approve_unverified").json()["public_from"] == "2026-02-01"


APPROVE, REJECT = {"action": "approve_unverified"}, {"action": "reject"}


@pytest.mark.parametrize("turned", [False, True])
@pytest.mark.parametrize(
    "category, before, one, other",
    [
        ("street_harassment", None, APPROVE, REJECT),
        ("street_harassment", None, APPROVE, APPROVE | {"category": "poor_lighting"}),
        ("other", "approve_unverified", APPROVE | {"category": "street_harassment"}, REJECT),
    ],
)
def test_two_decisions_at_the_same_moment_never_mix(
    app, add, moderator, rows, shown, clock, monkeypatch, category, before, one, other, turned
):
    others = {add(category="street_harassment") for _ in range(2)}
    report_id = add(before, category=category)
    first, second = (other, one) if turned else (one, other)
    both_are_deciding, first_is_done = Barrier(2), Event()
    real_decide = report_service.decide

    def decide_together(db, report, decision, now):
        # Both wait here for each other, and then the second one for the first. That only works when
        # both could read the report before one of them has changed it. Else they go on after a while.
        with suppress(BrokenBarrierError):
            both_are_deciding.wait(0.3)
        if decision.model_dump(exclude_unset=True) == second:
            first_is_done.wait(0.3)
        real_decide(db, report, decision, now)

    monkeypatch.setattr(report_service, "decide", decide_together)

    def send_decision(content: dict):
        browser = TestClient(app, cookies=moderator.cookies)
        reply = browser.post(f"/api/moderation/reports/{report_id}", json=content)
        if content == first:
            first_is_done.set()
        return reply

    with ThreadPoolExecutor(2) as moderators:
        replies = list(moderators.map(send_decision, (first, second)))

    [row] = [row for row in rows() if row.id not in others]
    result = (row.status, row.verification, row.category, row.public_from)
    approved = ("approved", "unverified", "street_harassment", date(2026, 2, 1))
    assert result in {
        approved,
        ("approved", "unverified", "poor_lighting", None),
        ("rejected", None, category, None),
    }
    # The second one finds no report when the first one has given it a new id.
    statuses = sorted(reply.status_code for reply in replies)
    assert statuses == [200, 200] or (statuses == [200, 404] and row.id != report_id)
    clock.now = FEBRUARY
    assert others & shown() == (others if result == approved else set())


def test_a_decision_on_a_report_that_was_just_deleted_answers_404(app, add, moderator, decide):
    report_id = add(None)
    with ThreadPoolExecutor(1) as other, app.state.session_factory() as db:
        db.execute(delete(Report).where(Report.id == report_id))
        decision = other.submit(decide, report_id, "reject")
        with pytest.raises(TimeoutError):
            decision.result(timeout=0.3)  # it waits until the deletion is saved
        db.commit()
        assert_refused(decision.result(timeout=5), "not_found", status=404)


def test_a_moderator_can_correct_the_category_to_a_sensitive_one(add, decide, shown, clock):
    report_id = add(None, category="other", description="A man followed me.")
    reply = decide(report_id, "approve_unverified", category="street_harassment").json()
    assert (reply["category"], reply["public_from"]) == ("street_harassment", "2026-02-01")
    assert shown() == set()
    clock.now = FEBRUARY
    assert shown() == set()  # alone in its cell
    more = {add(category="street_harassment") for _ in range(2)}
    clock.now = MARCH
    assert shown() == {report_id} | more


@pytest.mark.parametrize(
    "steps",
    [
        [("approve_unverified", "street_harassment")],
        [("reject", "street_harassment"), ("approve_unverified", None)],
        [("reject", None), ("approve_verified", "street_harassment")],
    ],
)
def test_a_public_report_that_becomes_sensitive_is_hidden_and_gets_a_new_id(add, decide, rows, shown, clock, steps):
    # With the old id, a saved copy of the list would tell which report comes back next month.
    old_id = new_id = add(category="other")
    assert shown() == {old_id}
    for action, category in steps:
        new_id = decide(new_id, action, category=category).json()["id"]
        assert shown() == set()
    assert len(new_id) == 32 and new_id != old_id
    assert [row.id for row in rows()] == [new_id]
    assert_refused(decide(old_id, "reject"), "not_found", status=404)
    more = {add(category="street_harassment") for _ in range(2)}
    clock.now = FEBRUARY
    assert shown() == {new_id} | more


def test_correcting_a_sensitive_category_to_another_one_shows_it_at_once(add, decide, shown):
    report_id = add(category="street_harassment")
    reply = decide(report_id, "approve_verified", category="poor_lighting").json()
    assert (reply["category"], reply["public_from"]) == ("poor_lighting", None)
    assert shown(category="poor_lighting") == {report_id}


def test_a_decision_without_a_category_keeps_it(add, decide):
    report_id = add(None, category="broken_facility")
    assert decide(report_id, "approve_unverified", category=None).json()["category"] == "broken_facility"


def test_a_wrong_decision_is_refused(add, decide, rows):
    report_id = add(None)
    assert_refused(decide(report_id, "pending"), "invalid_input")
    assert_refused(decide(report_id, "reject", category="gossip"), "invalid_input")
    assert_refused(decide("0" * 32, "reject"), "not_found", status=404)
    assert rows()[0].status == "pending"


# Erasing texts


@pytest.fixture
def texts_after(app, clock, queue):
    """Move the clock, run the job and list the texts that moderators can still read."""

    def texts_after(status: str = "pending", **step):
        clock.now += timedelta(**step)
        housekeeping.run_jobs(app.state.session_factory, clock.now)
        return [(r["description"], r["supporting_text"], r["text_removed"]) for r in queue(status=status)]

    return texts_after


@pytest.mark.parametrize("action, status", [("approve_verified", "approved"), ("reject", "rejected")])
def test_texts_are_erased_thirty_days_after_moderation(add, texts_after, shown, action, status):
    report_id = add(action, description="Text one", supporting_text="Text two")
    assert texts_after(status, days=29) == [("Text one", "Text two", False)]
    assert texts_after(status, days=1) == [(None, None, True)]
    assert shown() == ({report_id} if status == "approved" else set())


def test_changing_the_decision_does_not_keep_the_text_longer(add, decide, texts_after):
    report_id = add("reject", description="Text one")
    assert texts_after("rejected", days=20) == [("Text one", None, False)]
    decide(report_id, "approve_verified")
    assert texts_after("approved", days=10) == [(None, None, True)]


def test_texts_nobody_moderates_are_erased_after_ninety_days(add, decide, texts_after, rows):
    report_id = add(None, supporting_text="Text two")
    assert texts_after(days=89) == [("Text number 1", "Text two", False)]
    assert texts_after(days=1) == [(None, None, True)]
    # It can still be decided, and that day is erased later too.
    assert decide(report_id, "approve_unverified").json()["text_removed"] is True
    assert rows()[0].moderated_on == date(2026, 4, 15)
    assert texts_after("approved", days=30) == [(None, None, True)]
    assert rows()[0].moderated_on is None


@pytest.mark.parametrize("action, days", [("approve_unverified", 30), ("reject", 30), (None, 90)])
@pytest.mark.parametrize("text", ["A text", None])
def test_with_the_text_go_the_days(send, rows, decide, texts_after, action, days, text):
    for n in range(5):
        send(HOME, description=f"Text {n}", category="other")
    send(HOME, description=text, category="street_harassment")
    [report_id] = [row.id for row in rows() if row.category == "street_harassment"]
    if action:
        decide(report_id, action)
    texts_after(days=days)
    [row] = [row for row in rows() if row.id == report_id]
    stored = {column.key: getattr(row, column.key) for column in inspect(Report).columns}
    assert stored == {
        "id": report_id,
        "category": "street_harassment",
        "cell_lat": CELL["lat"],
        "cell_lon": CELL["lon"],
        "happened_on": date(2026, 1, 1),  # only the month is left
        "time_band": "afternoon",
        "description": None,
        "supporting_text": None,
        "text_removed": text is not None,
        "submitted_on": None,
        "over_limit": action is None,  # it stays at the end of the queue until somebody decides
        "status": {"approve_unverified": "approved", "reject": "rejected", None: "pending"}[action],
        "verification": "unverified" if action == "approve_unverified" else None,
        "moderated_on": None,
        "public_from": date(2026, 2, 1) if action == "approve_unverified" else None,
    }


def test_erasing_does_not_change_what_the_public_sees(add, client, clock, texts_after):
    # Decided on the first of a month with 31 days, the text goes one day before the report appears.
    clock.now = datetime(2026, 1, 1, 7, 0, tzinfo=UTC)
    for day in (3, 20, 31):
        add(category="street_harassment", happened_on=f"2025-12-{day:02}")
    clock.now = FEBRUARY
    before = client.get("/api/reports").json()
    assert len(before) == 3
    clock.now = datetime(2026, 1, 1, 7, 0, tzinfo=UTC)
    assert texts_after("approved", days=30) == [(None, None, True)] * 3
    assert client.get("/api/reports").json() == []
    clock.now = FEBRUARY
    assert client.get("/api/reports").json() == before


def test_an_erased_text_is_gone_from_the_database_file(add, texts_after, settings):
    file = Path(settings.database_url.removeprefix("sqlite:///"))
    add(description="private-words " * 70, supporting_text="private-words")
    add(description="private-words")
    assert b"private-words" in file.read_bytes()
    texts_after(days=30)
    assert b"private-words" not in file.read_bytes()
