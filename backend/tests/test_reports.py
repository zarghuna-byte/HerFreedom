import json
import logging
import sqlite3
import urllib.error
import urllib.request
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, time, timedelta
from hashlib import sha256
from itertools import count
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, inspect, select, update

from backend.database.reports import Report
from backend.database.users import User
from backend.geo.area import snap_to_cell
from backend.schemas.common import Point
from backend.schemas.reports import NewReport
from backend.services import auth_service, housekeeping, report_service
from backend.services.report_service import SENSITIVE, public_reports
from backend.tests.conftest import running_server
from backend.tests.test_foundation import free_port, server_command

# The clock fixture says 15 January 2026, 12:00 in Peshawar.
HERE = {"lat": 34.01234, "lon": 71.55678}
CELL = {"lat": 34.01125, "lon": 71.55625}
NEXT_CELL = {"lat": 34.01234, "lon": 71.55978}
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
def decide(moderator):
    def decide(report_id: str, action: str):
        return moderator.post(f"/api/moderation/reports/{report_id}", json={"action": action})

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
        "status": "pending",
        "verification": None,
        "moderated_on": None,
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
        {"description": "\ud800"},
    ],
)
def test_a_report_needs_complete_and_valid_details(send, rows, changes):
    assert_refused(send(**changes), "invalid_input")
    assert rows() == []


def test_the_longest_texts_are_kept_whole(send, rows):
    assert send(description="م" * 1000, supporting_text="y" * 500).status_code == 201
    assert (rows()[0].description, rows()[0].supporting_text) == ("م" * 1000, "y" * 500)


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


# Limits, duplicates and the hidden field


def test_the_sixth_report_in_an_hour_is_refused_for_that_address_only(send, rows):
    for n in range(5):
        assert send("192.0.2.1", description=f"Text {n}").status_code == 201
    message = assert_refused(send("192.0.2.1", description="Text 6"), "rate_limited", status=429)
    assert "5 reports" in message
    assert len(rows()) == 5
    assert send("192.0.2.2", description="Text 6").status_code == 201


def test_the_limit_ends_after_an_hour(send, monkeypatch):
    now = 1000.0
    monkeypatch.setattr("backend.services.rate_limit.monotonic", lambda: now)
    assert [send("192.0.2.1").status_code for _ in range(6)] == [201] * 5 + [429]
    now += 3600
    assert send("192.0.2.1").status_code == 201


def test_a_refused_report_does_not_use_up_the_limit(send):
    for _ in range(6):
        assert send("192.0.2.1", happened_on="2026-01-20").status_code == 422
    assert send("192.0.2.1").status_code == 201


def test_the_limit_keeps_no_address_and_forgets_its_salt_each_day(app, send, clock):
    send("192.0.2.1")
    clock.now += timedelta(hours=11, minutes=59)
    send("192.0.2.1")
    clock.now += timedelta(minutes=1)  # midnight in Peshawar
    send("192.0.2.1")
    keys = list(app.state.report_limit._limiter._hits)
    assert len(keys) == 2
    assert all(len(key) == 64 for key in keys)
    assert sha256(b"192.0.2.1").hexdigest() not in keys
    assert "192.0.2.1" not in str(vars(app.state.report_limit))


def test_two_running_apps_name_an_address_differently():
    now = datetime(2026, 1, 15, tzinfo=UTC)
    limits = [report_service.ReportLimit(), report_service.ReportLimit()]
    assert all(limit.allows("192.0.2.1", now) for limit in limits)
    first, second = (list(limit._limiter._hits) for limit in limits)
    assert first != second


@pytest.mark.parametrize("texts", [{}, {"description": "The same text", "supporting_text": "And more"}])
def test_a_duplicate_gets_the_same_reply_and_is_not_stored(send, rows, texts):
    first = send(**texts)
    # Another point of the same cell, another time of the same day, spaces around the text.
    again = send(
        **{key: f" {text}\n" for key, text in texts.items()}, point={"lat": 34.0101, "lon": 71.5551}, time="09:00"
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


def test_equal_reports_sent_at_the_same_moment_are_stored_once(send, rows):
    with ThreadPoolExecutor(8) as visitors:
        replies = list(visitors.map(lambda _: send(description="The same text"), range(8)))
    assert [reply.status_code for reply in replies] == [201] * 8
    assert len(rows()) == 1


def test_a_report_waits_for_an_equal_one_that_is_being_stored(app, client, clock, rows):
    new = NewReport(**body())

    def save_another():
        with app.state.session_factory() as db:
            report_service.save_report(db, new, clock.now)
            db.commit()

    with ThreadPoolExecutor(1) as other_visitor, app.state.session_factory() as db:
        report_service.save_report(db, new, clock.now)
        another = other_visitor.submit(save_another)
        with pytest.raises(TimeoutError):
            another.result(timeout=0.2)
        db.commit()
        another.result(timeout=5)
    assert len(rows()) == 1


def test_a_report_without_text_is_no_duplicate_of_one_whose_text_was_erased(add, send, rows, clock, app):
    add(description="A text")
    clock.now += timedelta(days=30)
    housekeeping.run_jobs(app.state.session_factory, clock.now)
    assert send().status_code == 201
    assert len(rows()) == 2


def test_the_hidden_field_gets_the_same_reply_and_stores_nothing(send, rows):
    normal = send(description="A real report")
    trapped = send(description="Buy now", extra_notes="https://spam.example")
    assert (trapped.status_code, trapped.content) == (normal.status_code, normal.content)
    assert trapped.headers == normal.headers
    assert [row.description for row in rows()] == ["A real report"]


def test_duplicates_and_trapped_reports_count_for_the_limit(send):
    # If they did not, the limit would tell her that somebody had already sent the same report.
    for changes in ({}, {}, {}, {"extra_notes": "x"}, {"extra_notes": "x"}):
        assert send("192.0.2.1", **changes).status_code == 201
    assert send("192.0.2.1").status_code == 429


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


def test_rejected_reports_stay_hidden(add, shown):
    for category in ("poor_lighting", *SENSITIVE, *SENSITIVE):
        add("reject", category=category)
    assert shown() == set()


def test_sensitive_reports_appear_when_the_cell_holds_three(add, shown):
    # Both sensitive categories and all dates count together.
    first = add(category="street_harassment", happened_on="2025-06-01")
    assert shown() == set()
    second = add("approve_verified", category="concerning_conditions", time="23:00")
    assert shown() == set()
    third = add(category="street_harassment")
    assert shown() == {first, second, third}


def test_only_approved_sensitive_reports_of_the_same_cell_count(add, shown):
    for _ in range(2):
        add(category="street_harassment")
    add(None, category="street_harassment")
    add("reject", category="street_harassment")
    add(category="street_harassment", point=NEXT_CELL)
    lighting = add(category="poor_lighting")
    assert shown() == {lighting}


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


def test_no_answer_changes_when_there_are_hidden_reports(add, client):
    add(category="poor_lighting")

    def answers():
        replies = [client.get("/api/reports", params=filters) for filters in FILTERS]
        return [(reply.status_code, reply.headers, reply.content) for reply in replies]

    before = answers()
    for action in ("approve_unverified", "approve_verified", "reject", None):
        add(action, category="street_harassment")
    assert answers() == before


def test_filters_work_on_what_is_already_public(add, shown):
    old = add(category="street_harassment", happened_on="2025-12-31")
    night = add(category="street_harassment", time="23:00")
    conditions = add(category="concerning_conditions")
    lighting = add(category="poor_lighting", happened_on="2025-12-01")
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


def test_a_changed_decision_that_leaves_two_hides_them_again(add, decide, shown):
    ids = [add(category="street_harassment") for _ in range(3)]
    assert shown() == set(ids)
    decide(ids[0], "reject")
    assert shown() == set()
    decide(ids[0], "approve_verified")
    assert shown() == set(ids)


def test_a_deletion_that_leaves_two_hides_them_again(add, db, shown):
    ids = [add(category="concerning_conditions") for _ in range(3)]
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


def test_public_reports_can_be_called_by_other_features(add, client, db):
    add("approve_verified")
    db.rollback()
    [report] = public_reports(db, category="poor_lighting", date_from=date(2026, 1, 1), time_band="afternoon")
    assert set(type(report).model_fields) == PUBLIC_KEYS
    assert report.cell == snap_to_cell(Point(**HERE))
    assert report.verification == "verified"
    assert public_reports(db, category="other") == []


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
                "status": "pending",
                "verification": None,
                "moderated_on": None,
            }
        ],
    }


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
    expected = {"status": status, "verification": verification, "moderated_on": "2026-01-21"}
    assert reply.json() | expected == reply.json()
    assert reply.json()["id"] == report_id
    assert (rows()[0].status, rows()[0].verification) == (status, verification)
    assert [report["verification"] for report in client.get("/api/reports").json()] == ([verification] if verification else [])


def test_a_decision_can_be_changed_later(add, decide, client):
    report_id = add("approve_verified")
    for action, expected in (("approve_unverified", ["unverified"]), ("reject", []), ("approve_verified", ["verified"])):
        assert decide(report_id, action).status_code == 200
        assert [report["verification"] for report in client.get("/api/reports").json()] == expected


def test_a_wrong_decision_is_refused(add, decide, rows):
    report_id = add(None)
    assert_refused(decide(report_id, "pending"), "invalid_input")
    assert_refused(decide("0" * 32, "reject"), "not_found", status=404)
    assert rows()[0].status == "pending"


# Erasing texts


@pytest.fixture
def texts_after(app, clock, moderator):
    """Move the clock, run the job and list the texts that moderators can still read."""

    def texts_after(status: str = "pending", **step):
        clock.now += timedelta(**step)
        housekeeping.run_jobs(app.state.session_factory, clock.now)
        # Sessions last 7 days, so the moderator signs in again.
        moderator.post("/api/auth/login", json={"email": "moderator@example.org", "password": PASSWORD})
        page = moderator.get("/api/moderation/reports", params={"status": status}).json()
        return [(r["description"], r["supporting_text"], r["text_removed"]) for r in page["reports"]]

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


def test_texts_nobody_moderates_are_erased_after_ninety_days(add, decide, texts_after):
    report_id = add(None, supporting_text="Text two")
    assert texts_after(days=89) == [("Text number 1", "Text two", False)]
    assert texts_after(days=1) == [(None, None, True)]
    assert decide(report_id, "approve_unverified").json()["text_removed"] is True


def test_a_report_that_never_had_a_text_is_not_marked(add, texts_after):
    add(None, description=None)
    assert texts_after(days=90) == [(None, None, False)]


def test_an_erased_text_is_gone_from_the_database_file(add, texts_after, settings):
    file = Path(settings.database_url.removeprefix("sqlite:///"))
    add(description="private-words " * 70, supporting_text="private-words")
    add(description="private-words")
    assert b"private-words" in file.read_bytes()
    texts_after(days=30)
    assert b"private-words" not in file.read_bytes()
