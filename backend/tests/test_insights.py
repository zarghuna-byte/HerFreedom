"""The Command Center and Reports & Insights. All reports here are made up, and only in a test database."""

import asyncio
import csv
import json
import re
import threading
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from io import StringIO
from math import floor

import pytest
from fastapi.testclient import TestClient

from backend.api import dashboard
from backend.api import map as map_api
from backend.api.errors import ApiError
from backend.api.geo_deps import get_store
from backend.config import REPO_ROOT
from backend.database.reports import Report
from backend.geo.area import PESHAWAR_BBOX
from backend.geo.store import GeoStore
from backend.schemas.common import Point
from backend.schemas.ml import STUDY_LABEL, MlResults
from backend.schemas.reports import PublicReport
from backend.schemas.routes import RouteCompareRequest
from backend.services import auth_service, insight_service, recent_route_service
from backend.services.safety_service import NO_REPORTS, hotspots
from backend.tests.test_auth import register
from backend.tests.test_safety import calculations, facility, group, kept, publish, small_map, use_map, wait_until

SUMMARY, INSIGHTS, CSV = PATHS = ("/api/dashboard/summary", "/api/insights", "/api/insights/reports.csv")
PUBLIC_KEYS = {"indicators", "recent_reports", "trend"}
PERSONAL_KEYS = {"account_id", "current_trip", "recent_routes"}
INDICATORS = ["reports", "hotspots", "facilities", "route_options", "walkway_coverage", "lighting_coverage"]
HER_DESTINATION = "Private Bazaar"
# "Safety" is allowed, as in Safety Map. No text may call a place or a route safe or unsafe.
JUDGING_WORDS = re.compile(r"\b(un)?safe(?!ty)|danger", re.IGNORECASE)
# The clock fixture says 15 January 2026, 12:00 in Peshawar.
FEBRUARY = datetime(2026, 1, 31, 19, 0, tzinfo=UTC)  # the first moment of February in Peshawar


@pytest.fixture(autouse=True)
def city(use_map, clock, kept, monkeypatch) -> GeoStore:
    monkeypatch.setattr(dashboard, "HOTSPOTS_WAIT_S", None)  # a slow computer must not change a result
    store = small_map(facilities=[facility(kind, 100) for kind in ("hospital", "clinic", "clinic", "police")])
    use_map(store)
    return store


@pytest.fixture
def ask(client):
    def ask(path: str = SUMMARY, browser: TestClient = client) -> dict:
        response = browser.get(path)
        assert response.status_code == 200, response.text
        return response.json()

    return ask


@pytest.fixture
def indicator(ask):
    def indicator(key: str, browser: TestClient | None = None) -> dict:
        summary = ask(browser=browser) if browser else ask()
        return next(one for one in summary["indicators"] if one["key"] == key)

    return indicator


@pytest.fixture
def member(app, client):
    """Sign up in a new browser."""

    def member(name: str, route_history: bool = False) -> TestClient:
        browser = TestClient(app)
        browser.her_id = register(browser, email=f"{name}@example.org").json()["id"]
        if route_history:
            browser.patch("/api/account/preferences", json={"route_history": True})
        return browser

    return member


@pytest.fixture
def start_trip(clock):
    def start_trip(browser: TestClient, **more) -> dict:
        details = {
            "destination_name": HER_DESTINATION,
            "destination": {"lat": 34.0086, "lon": 71.5785},
            "expected_arrival": (clock.now + timedelta(hours=1)).isoformat(),
        }
        response = browser.post("/api/trips/start", json=details | more)
        assert response.status_code == 201
        return response.json()

    return start_trip


@pytest.fixture
def save_route(db, clock):
    def save_route(browser: TestClient, option_count: int, **more) -> None:
        points = {"origin": Point(lat=34.0, lon=71.5), "destination": Point(lat=34.01, lon=71.51)}
        request = RouteCompareRequest(**points, **more)
        recent_route_service.save_recent_route(db, browser.her_id, request, option_count, clock.now)
        db.commit()

    return save_route


def csv_rows(text: str) -> list[list[str]]:
    return list(csv.reader(StringIO(text.removeprefix("\ufeff"), newline="")))


# Without any report


def test_with_an_empty_database_every_indicator_is_real_or_says_why_not(ask):
    summary = ask()
    found = {one["key"]: one for one in summary["indicators"]}
    assert list(found) == INDICATORS
    assert {key for key, one in found.items() if one["available"]} == {
        "facilities", "walkway_coverage", "lighting_coverage",
    }
    for one in found.values():
        assert one["label"] and one["plain"] and one["why"] and one["evidence"]["note"]
        assert (one["value"] is None) == (one["unit"] is None) == (not one["available"])
    assert (summary["recent_reports"], summary["trend"]["months"]) == ([], [])


def test_no_reports_is_not_shown_as_zero(ask, indicator):
    for reports in (indicator("reports"), ask(INSIGHTS)["reports"]):
        assert (reports["available"], reports["value"], reports["plain"]) == (False, None, NO_REPORTS)
        assert not re.search(r"\b0\b", json.dumps(reports))
    assert ask()["trend"]["reason"].startswith(NO_REPORTS)
    insights = ask(INSIGHTS)
    assert (insights["by_category"], insights["by_time_band"]) == ({}, {})


def test_the_facilities_are_counted_from_the_map(indicator):
    facilities = indicator("facilities")
    assert (facilities["value"], facilities["unit"]) == (4, "places")
    assert facilities["plain"].endswith("3 hospitals or clinics, 1 police station.")
    assert "We do not know how complete it is" in facilities["evidence"]["note"]


def test_every_kind_of_facility_is_named(use_map, indicator):
    kinds = ["hospital", "clinic", "police", "police", "pharmacy", "transport", "transport", "transport", "fire_station"]
    use_map(small_map(facilities=[facility(kind, 100) for kind in kinds]))
    facilities = indicator("facilities")
    assert facilities["value"] == 9
    assert facilities["plain"] == (
        "9 facilities in Peshawar on OpenStreetMap: 2 hospitals or clinics, 2 police stations, 1 pharmacy, "
        "3 transport stops, 1 fire station."
    )


def test_a_map_without_any_facility_does_not_say_that_there_is_none(use_map, indicator):
    use_map(small_map())
    facilities = indicator("facilities")
    assert (facilities["available"], facilities["value"]) == (False, None)
    assert "may be incomplete" in facilities["plain"]


def test_walkways_and_lighting_are_two_figures_with_the_date_of_the_map(indicator):
    walkways, lighting = indicator("walkway_coverage"), indicator("lighting_coverage")
    assert (walkways["value"], lighting["value"]) == (15, 0.02)
    assert "15%" in walkways["plain"] and "less than 1%" in lighting["plain"]
    assert [one["evidence"]["coverage"] for one in (walkways, lighting)] == [0.15, 0.0002]
    assert {one["evidence"]["collected_on"] for one in (walkways, lighting)} == {"2026-11-30"}
    assert {one["unit"] for one in (walkways, lighting)} == {"%"}


@pytest.mark.parametrize(
    "share, value, words",
    [
        (0.14953, 14, "14%"),
        (0.29, 29, "29%"),  # 100 * 0.29 is a little less than 29
        (0.9999, 99, "99%"),
        (1, 100, "100%"),
        (0.01, 1, "1%"),
        (0.00996, 0.99, "less than 1%"),  # the card would show 0.996 as 1
        (0.00023, 0.023, "less than 1%"),
    ],
)
def test_the_known_share_is_rounded_down_in_the_number_and_in_the_words(use_map, indicator, share, value, words):
    use_map(small_map(walkway=share, lit=share))
    for key in ("walkway_coverage", "lighting_coverage"):
        found = indicator(key)
        assert found["value"] == value
        assert f" for {words} of the street length" in found["plain"]


def test_no_number_when_nothing_is_mapped(use_map, indicator):
    use_map(small_map(walkway=0, lit=0))
    for key in ("walkway_coverage", "lighting_coverage"):
        found = indicator(key)
        assert (found["available"], found["value"], found["unit"]) == (False, None, None)
        assert "Nobody has mapped" in found["plain"] and "%" not in found["plain"]


def test_a_little_lighting_never_becomes_zero(use_map, indicator):
    use_map(small_map(lit=0.000001))
    assert 0 < indicator("lighting_coverage")["value"] < 0.01


# Counts


def test_every_count_is_the_number_of_public_reports(client, ask, indicator, publish):
    publish(20, category="other", time_band="night", happened_on=date(2025, 11, 3))
    publish(13)
    publish(3, 900, 0, category="street_harassment", happened_on=date(2025, 12, 5))
    public = client.get("/api/reports").json()
    assert len(public) == 36
    insights, trend = ask(INSIGHTS), ask()["trend"]
    assert indicator("reports") == insights["reports"]
    assert (insights["reports"]["value"], insights["reports"]["plain"]) == (36, "36 public reports.")
    assert insights["by_category"] == Counter(report["category"] for report in public)
    assert insights["by_time_band"] == Counter(report["time_band"] for report in public)
    assert trend == insights["by_month"]
    assert {month["month"]: month["count"] for month in trend["months"]} == Counter(r["month"] for r in public)
    assert len(csv_rows(client.get(CSV).text)) == 1 + 36
    assert " of the 36 reports are in " in indicator("hotspots")["plain"]


def test_the_most_common_comes_first_and_what_has_no_report_is_left_out(ask, publish):
    publish(1, time_band="morning")
    publish(2, category="other", time_band="night")
    insights = ask(INSIGHTS)
    assert list(insights["by_category"].items()) == [("other", 2), ("poor_lighting", 1)]
    assert list(insights["by_time_band"].items()) == [("night", 2), ("morning", 1)]


def test_hidden_reports_change_no_answer(client, member, publish, calculations):
    publish(30)
    browsers = [client, member("amina", route_history=True)]

    def answers():
        replies = [browser.get(path) for browser in browsers for path in PATHS]
        assert {reply.status_code for reply in replies} == {200}
        return [(reply.headers, reply.content) for reply in replies]

    before = answers()
    assert calculations == [30]
    publish(2, 500, 0, category="street_harassment")
    publish(4, 900, 0, category="concerning_conditions", public_from=date(2026, 2, 1))
    publish(5, status="pending", verification=None, public_from=None)
    publish(5, status="rejected", verification=None, public_from=None)
    assert answers() == before
    assert calculations == [30]  # a new calculation would make the reply slower, and so tell


def test_sensitive_reports_appear_everywhere_at_once_when_their_month_begins(client, ask, publish, clock):
    publish(30)
    publish(4, 900, 0, category="street_harassment", public_from=date(2026, 2, 1))

    def totals():
        insights = ask(INSIGHTS)
        return {
            len(client.get("/api/reports").json()), insights["reports"]["value"], sum(insights["by_category"].values()),
            sum(insights["by_time_band"].values()), sum(month["count"] for month in ask()["trend"]["months"]),
            len(csv_rows(client.get(CSV).text)) - 1,
        }

    clock.now = FEBRUARY - timedelta(seconds=1)
    assert totals() == {30}
    clock.now = FEBRUARY
    assert totals() == {34}


@pytest.mark.parametrize("path", PATHS)
def test_nothing_can_be_asked_for_in_the_address(client, publish, path):
    publish(30)
    publish(4, category="street_harassment", public_from=date(2026, 2, 1))
    question = "today=2030-01-01&now=2030-01-01T00:00:00Z&category=other&user_id=1&time_band=night"
    assert client.get(f"{path}?{question}").content == client.get(path).content


def test_the_recent_reports_are_the_first_of_the_public_list(client, ask, publish):
    publish(4, happened_on=date(2025, 12, 5))
    assert len(ask()["recent_reports"]) == 4
    publish(3, description="private-words")
    recent = ask()["recent_reports"]
    assert recent == client.get("/api/reports").json()[:5]
    assert [report["month"] for report in recent] == ["2026-01"] * 3 + ["2025-12"] * 2


# Month by month


def test_the_trend_is_hidden_below_thirty_reports(ask, publish):
    publish(29)
    for trend in (ask()["trend"], ask(INSIGHTS)["by_month"]):
        assert (trend["available"], trend["months"]) == (False, [])
        assert trend["reason"].startswith("Public reports so far: 29. ") and "at least 30" in trend["reason"]
    publish(1)
    for trend in (ask()["trend"], ask(INSIGHTS)["by_month"]):
        assert trend["available"] and trend["months"] == [{"month": "2026-01", "count": 30}]


def test_a_month_without_reports_is_not_left_out(ask, publish):
    publish(30, happened_on=date(2025, 10, 31))
    publish(2, happened_on=date(2025, 12, 1))
    assert [(month["month"], month["count"]) for month in ask()["trend"]["months"]] == [
        ("2025-10", 30), ("2025-11", 0), ("2025-12", 2), ("2026-01", 0),
    ]


def test_the_trend_says_that_the_last_months_can_still_grow(ask, publish, clock):
    publish(30)
    clock.now = FEBRUARY
    trend = ask()["trend"]
    assert trend["this_month"] == trend["months"][-1]["month"] == "2026-02"  # in UTC it is still January
    assert ask(INSIGHTS)["by_month"] == trend
    assert "The present month is not over yet." in trend["reason"]
    note = trend["evidence"]["note"]
    assert "the latest months can still grow" in note
    assert "Reports about harassment or worrying conditions appear in the next month at the earliest" in note


# Hotspots


def test_the_hotspots_are_those_of_the_map(client, indicator, publish, calculations):
    few = indicator("hotspots")
    assert (few["available"], few["value"]) == (False, None)
    assert few["plain"] == client.get("/api/map/hotspots").json()["reason"]
    publish(35, -3000, 0)
    publish(31, 3000, 0)
    calculations.clear()
    found = indicator("hotspots")
    of_the_map = client.get("/api/map/hotspots").json()
    assert (found["available"], found["value"], found["plain"]) == (True, 2, of_the_map["reason"])
    assert found["evidence"] == of_the_map["evidence"]
    assert calculations == [66]


def test_no_hotspot_is_not_shown_as_zero(indicator, publish):
    for east in range(-6000, 6000, 400):
        publish(1, east, 0)
    found = indicator("hotspots")
    assert (found["available"], found["value"], found["unit"]) == (True, None, None)
    assert found["plain"] == "No clear concentration in the reports. That does not mean lower risk."


def without_hotspots(summary: dict) -> dict:
    return summary | {"indicators": [one for one in summary["indicators"] if one["key"] != "hotspots"]}


def test_when_the_hotspots_are_too_busy_only_they_say_so(ask, indicator, publish, kept, monkeypatch):
    publish(30)
    usual = ask()
    kept.clear()
    monkeypatch.setattr(map_api, "_places", threading.BoundedSemaphore(1))
    with map_api._places:
        busy = indicator("hotspots")
        assert (busy["available"], busy["value"]) == (False, None)
        assert busy["plain"].startswith("Many people are using the map right now.")
        assert busy["evidence"] == next(one for one in usual["indicators"] if one["key"] == "hotspots")["evidence"]
        assert without_hotspots(ask()) == without_hotspots(usual)
    assert ask() == usual


def test_a_long_search_for_hotspots_does_not_hold_the_page(ask, indicator, publish, kept, monkeypatch):
    publish(30)
    usual = ask()
    kept.clear()
    may_finish = threading.Event()

    def slow(*args):
        assert may_finish.wait(30)
        return hotspots(*args)

    monkeypatch.setattr(map_api.safety_service, "hotspots", slow)
    monkeypatch.setattr(dashboard, "HOTSPOTS_WAIT_S", 0.05)
    try:
        waiting = indicator("hotspots")
        assert (waiting["available"], waiting["value"]) == (False, None)
        assert waiting["plain"] == (
            "SheRoute is still looking for hotspots in the public reports. Please try again in a few seconds."
        )
        assert without_hotspots(ask()) == without_hotspots(usual)
    finally:
        may_finish.set()
    [calculation] = kept.values()  # nobody started it again, and the next visitor gets its result
    calculation.result(timeout=30)
    assert ask() == usual


@pytest.mark.parametrize("error", [
    RuntimeError("private-words"), MemoryError("private-words"), TimeoutError("private-words"),
    ApiError(503, "results_missing", "private-words"),
])
def test_when_the_hotspots_fail_she_keeps_the_rest_of_the_page(
    ask, member, publish, start_trip, save_route, kept, monkeypatch, caplog, error
):
    her = member("amina", route_history=True)
    publish(30)
    start_trip(her)
    save_route(her, 3)
    usual = ask(browser=her)
    kept.clear()

    def fail(*_args):
        raise error

    with monkeypatch.context() as broken:
        broken.setattr(map_api.safety_service, "hotspots", fail)
        summary = ask(browser=her)
    assert without_hotspots(summary) == without_hotspots(usual)
    assert summary["current_trip"] and summary["recent_routes"] and summary["trend"]["available"]
    failed = summary["indicators"][1]
    assert (failed["key"], failed["available"], failed["value"], failed["unit"]) == ("hotspots", False, None, None)
    assert failed["plain"] == "We cannot show hotspots right now. The rest of SheRoute works as usual."
    assert failed["why"].startswith("Something went wrong on our side.") and "moment" not in failed["why"]
    assert type(error).__name__ in caplog.text
    assert "private-words" not in caplog.text + json.dumps(summary)
    assert ask(browser=her) == usual  # the next visit looks again


def test_hotspots_that_fail_after_the_wait_are_looked_for_again(ask, indicator, publish, kept, monkeypatch):
    publish(30)
    usual = ask()
    kept.clear()
    may_finish = threading.Event()

    def fail(*_args):
        assert may_finish.wait(30)
        raise RuntimeError("made up")

    with monkeypatch.context() as broken:
        broken.setattr(map_api.safety_service, "hotspots", fail)
        broken.setattr(dashboard, "HOTSPOTS_WAIT_S", 0.05)
        assert "still looking for hotspots" in indicator("hotspots")["plain"]
        may_finish.set()
        wait_until(lambda: not kept)
    assert ask() == usual


def test_when_no_search_can_start_only_the_hotspots_say_so(ask, indicator, publish, kept, monkeypatch):
    publish(30)
    usual = ask()
    kept.clear()

    class NoThread:
        def submit(self, *_args):
            raise RuntimeError("made up")

    monkeypatch.setattr(map_api, "_places", threading.BoundedSemaphore(1))
    with monkeypatch.context() as broken:
        broken.setattr(map_api, "_calculator", NoThread())
        for _ in range(2):  # the second time, a lost place would say "too busy"
            assert indicator("hotspots")["plain"].startswith("We cannot show hotspots right now.")
    assert ask() == usual


def test_a_visitor_who_leaves_ends_her_request(kept, monkeypatch):
    may_finish = threading.Event()
    monkeypatch.setattr(map_api.safety_service, "hotspots", lambda *_: may_finish.wait(30))

    async def leave():
        request = asyncio.create_task(dashboard.hotspots_indicator(map_api.Chosen(group(30, 0, 0), 30), b"facts"))
        await asyncio.sleep(0.05)
        request.cancel()
        with pytest.raises(asyncio.CancelledError):
            await request
        may_finish.set()

    asyncio.run(leave())


def test_the_reports_are_read_once_and_no_connection_waits_for_the_hotspots(app, member, publish, monkeypatch):
    reads, in_use, read_reports = [], [], map_api.public_reports

    def counted(*args, **options):
        reads.append(1)
        return read_reports(*args, **options)

    def recorded(*args):
        in_use.append(app.state.session_factory.kw["bind"].pool.checkedout())
        return hotspots(*args)

    browser = member("amina", route_history=True)
    publish(30)
    idle = app.state.session_factory.kw["bind"].pool.checkedout()  # the session of `publish`
    monkeypatch.setattr(map_api, "public_reports", counted)
    monkeypatch.setattr(map_api.safety_service, "hotspots", recorded)
    assert browser.get(SUMMARY).status_code == 200
    assert (len(reads), in_use) == (1, [idle])


# Her own trip and routes


def test_a_guest_gets_no_personal_keys(ask, publish):
    publish(1)
    summary = ask()
    assert set(summary) == PUBLIC_KEYS
    assert not PERSONAL_KEYS & set(re.findall(r'"(\w+)":', json.dumps(summary)))


def test_a_guest_reads_why_there_are_no_route_alternatives(indicator):
    routes = indicator("route_options")
    assert (routes["available"], routes["value"]) == (False, None)
    assert "not signed in" in routes["plain"]


def test_a_personal_summary_says_whose_it_is(ask, member):
    """A tab can still show the name of the person before. Only this tells it that the answer is for someone else."""
    her, stranger = member("amina"), member("sana")
    assert [ask(browser=browser)["account_id"] for browser in (her, stranger)] == [her.her_id, stranger.her_id]


def test_a_new_member_has_the_keys_without_content(ask, member):
    summary = ask(browser=member("amina"))
    assert set(summary) == PUBLIC_KEYS | PERSONAL_KEYS
    assert (summary["current_trip"], summary["recent_routes"]) == (None, None)
    with_history = ask(browser=member("sana", route_history=True))
    assert (with_history["current_trip"], with_history["recent_routes"]) == (None, [])


def test_her_trip_without_its_link_and_her_position(ask, member, start_trip, clock):
    her = member("amina")
    contact = her.post("/api/contacts", json={"name": "Private Sana", "phone": "0301 2345678"}).json()
    started = start_trip(
        her, share_enabled=True, share_location=True, notify_contact=True, contact_id=contact["id"],
    )
    her.post("/api/trips/checkin", json={"location": {"lat": 34.00111, "lon": 71.54022}})
    summary = ask(browser=her)
    assert summary["current_trip"] == {
        "id": started["id"], "destination_name": HER_DESTINATION, "expected_arrival": "2026-01-15T08:00:00Z",
        "status": "active", "late": False,
    }
    text = json.dumps(summary)
    token = started["share_url"].rpartition("/")[2]
    for private in (token, "/t/", "34.00111", "71.54022", contact["id"], "Private Sana"):
        assert private not in text

    clock.now += timedelta(hours=1)
    assert ask(browser=her)["current_trip"] | {"status": "overdue", "late": True} == ask(browser=her)["current_trip"]
    clock.now += timedelta(hours=12)
    assert ask(browser=her)["current_trip"] is None  # closed by itself


def test_a_trip_that_ended_is_not_shown(ask, member, start_trip):
    her = member("amina")
    start_trip(her)
    her.post("/api/trips/complete")
    assert ask(browser=her)["current_trip"] is None


def test_nobody_else_sees_her_trip_or_routes(client, member, start_trip, save_route):
    her, stranger = member("amina", route_history=True), member("sana", route_history=True)
    start_trip(her)
    save_route(her, 3, origin_name="Private Home")
    for browser in (client, stranger):
        for path in PATHS:
            text = browser.get(path).text
            assert HER_DESTINATION not in text and "Private Home" not in text
    assert (stranger.get(SUMMARY).json()["current_trip"], stranger.get(SUMMARY).json()["recent_routes"]) == (None, [])


def test_after_signing_out_nothing_personal_is_left(ask, member, start_trip):
    her = member("amina")
    start_trip(her)
    her.post("/api/auth/logout")
    assert set(ask(browser=her)) == PUBLIC_KEYS


def test_her_saved_routes_and_the_options_in_them(ask, indicator, member, save_route):
    her = member("amina", route_history=True)
    nothing_yet = indicator("route_options", her)
    assert (nothing_yet["available"], nothing_yet["value"]) == (False, None)
    assert "no saved routes yet" in nothing_yet["plain"]

    save_route(her, 1, origin_name="Home")
    assert indicator("route_options", her)["plain"] == "Your saved comparison gave 1 route option."
    save_route(her, 3)
    assert ask(browser=her)["recent_routes"] == her.get("/api/routes/recent").json() != []
    routes = indicator("route_options", her)
    assert (routes["available"], routes["value"], routes["unit"]) == (True, 4, "options")
    assert routes["plain"] == "Your 2 saved comparisons gave 4 route options."
    # Whoever runs the server can read them too, so "only you" would promise too much.
    assert "no other visitor can see them" in routes["evidence"]["note"]


def test_with_route_history_off_there_are_no_routes(ask, indicator, member, save_route):
    her = member("amina", route_history=True)
    save_route(her, 3)
    her.patch("/api/account/preferences", json={"route_history": False})
    assert ask(browser=her)["recent_routes"] is None
    routes = indicator("route_options", her)
    assert (routes["available"], routes["value"]) == (False, None)
    assert "Route history is off" in routes["plain"]


@pytest.mark.parametrize("path", PATHS)
def test_the_replies_are_not_stored(client, path):
    assert client.get(path).headers["Cache-Control"] == "no-store"


@pytest.mark.parametrize("path", [INSIGHTS, CSV])
def test_what_is_the_same_for_everybody_never_looks_at_the_session(client, member, publish, monkeypatch, path):
    publish(3)
    her = member("amina")

    def fail(*_):
        raise AssertionError("The session was read.")

    monkeypatch.setattr(auth_service, "find_session_user", fail)
    assert her.get(path).content == client.get(path).content


# Where the data comes from


def test_the_sources_are_read_from_the_files(ask, publish):
    publish(2, happened_on=date(2025, 11, 3))
    publish(1)
    study = MlResults.model_validate_json((REPO_ROOT / "data/processed/ml_results.json").read_bytes())
    streets, reports, uk = ask(INSIGHTS)["sources"]

    assert (streets["key"], streets["dates"]) == ("openstreetmap", "Map of 30 November 2026.")
    assert (streets["credit"], streets["licence"]) == ("© OpenStreetMap contributors", "ODbL")
    assert "4 facilities" in streets["holds"]
    assert [(one["what"], one["evidence"]["coverage"]) for one in streets["coverage"]] == [
        ("Walkways", 0.15), ("Street lighting", 0.0002), ("Facilities", None),
    ]

    assert (reports["key"], reports["available"]) == ("reports", True)
    assert (reports["holds"], reports["dates"]) == ("3 public reports.", "Events from November 2025 to January 2026.")
    assert reports["licence"] is None
    assert reports["licence_note"] == "SheRoute has not chosen a licence for these reports yet."
    assert streets["licence_note"] is None and uk["licence_note"] is None

    assert (uk["key"], uk["label"], uk["available"]) == ("uk_study", STUDY_LABEL, True)
    assert f"{study.dataset.collisions:,}" in uk["holds"]
    assert "Collisions from 2021 to 2025." in uk["dates"] and f"{study.generated_on:%B %Y}" in uk["dates"]
    assert (uk["licence"], uk["credit"]) == (study.dataset.licence, study.dataset.attribution)
    assert uk["coverage"][0]["evidence"] == study.dataset.evidence.model_dump(mode="json")
    assert {streets["label"], reports["label"]} == {None}


def test_the_source_of_reports_without_any(ask, publish):
    reports = ask(INSIGHTS)["sources"][1]
    assert (reports["available"], reports["holds"], reports["dates"]) == (False, NO_REPORTS, None)
    publish(1)
    assert ask(INSIGHTS)["sources"][1]["dates"] == "Events from January 2026."


def test_a_chosen_licence_for_the_reports_replaces_the_note(ask, monkeypatch):
    monkeypatch.setattr(insight_service, "REPORTS_LICENCE", "Some Licence 1.0")
    reports = ask(INSIGHTS)["sources"][1]
    assert (reports["licence"], reports["licence_note"]) == ("Some Licence 1.0", None)


def test_the_insights_work_without_the_results_of_the_study(app, ask, tmp_path):
    app.state.settings.data_dir = tmp_path
    uk = ask(INSIGHTS)["sources"][2]
    assert (uk["available"], uk["label"], uk["dates"], uk["coverage"]) == (False, STUDY_LABEL, None, [])
    assert (uk["licence"], uk["licence_note"]) == (None, None)  # not known here, which is not the same as not chosen
    assert "right now" in uk["holds"]


def test_the_figures_of_the_real_map(app, ask, indicator):
    del app.dependency_overrides[get_store]
    folder = REPO_ROOT / "data/geographic"
    manifest = json.loads((folder / "manifest.json").read_text())
    assert indicator("facilities")["value"] == len(json.loads((folder / "facilities.json").read_text()))
    for key, tag in (("walkway_coverage", "walkway"), ("lighting_coverage", "lit")):
        exact = 100 * manifest["coverage"][tag]
        assert indicator(key)["value"] == pytest.approx(floor(exact) if exact >= 1 else exact)
        assert indicator(key)["evidence"]["collected_on"] == manifest["osm_timestamp"][:10]
    assert f"{manifest['counts']['places']:,} named places" in ask(INSIGHTS)["sources"][0]["holds"]


# The file


def test_the_file_of_reports(client, publish):
    publish(1, happened_on=date(2025, 12, 5), time_band="night", description="private-words")
    publish(1, category="broken_facility", verification="verified")
    response = client.get(CSV)
    assert response.headers["Content-Type"] == "text/csv; charset=utf-8"
    assert response.headers["Content-Disposition"] == 'attachment; filename="sheroute-public-reports.csv"'
    assert response.content.startswith(b"\xef\xbb\xbfcategory,")  # with this mark, Excel reads it as UTF-8
    assert csv_rows(response.text) == [
        ["category", "cell_lat", "cell_lon", "month", "time_band", "verification"],
        ["broken_facility", "34.00125", "71.50125", "2026-01", "evening", "verified"],
        ["poor_lighting", "34.00125", "71.50125", "2025-12", "night", "unverified"],
    ]


def test_the_file_has_the_public_fields_except_the_id(client):
    [header] = csv_rows(client.get(CSV).text)
    public = PublicReport.model_fields.keys() - {"id", "cell"}
    assert set(header) == public | {"cell_lat", "cell_lon"}


def test_the_order_of_the_file_depends_only_on_what_is_in_it(client, db, publish):
    different = [
        {"category": category, "time_band": band, "happened_on": day}
        for category in ("other", "poor_lighting") for band in ("night", "morning")
        for day in (date(2026, 1, 2), date(2025, 12, 2))
    ]
    files = []
    for order in (different, different[::-1]):
        for values in order:
            publish(1, **values)
        files.append(client.get(CSV).content)
        db.query(Report).delete()
        db.commit()
    assert files[0] == files[1]
    months = [row[3] for row in csv_rows(files[0].decode())[1:]]
    assert months == ["2026-01"] * 4 + ["2025-12"] * 4


@pytest.mark.parametrize("start", ["=", "+", "-", "@", "\t", "\r"])
def test_a_cell_can_never_be_a_formula(start):
    trick = f'{start}HYPERLINK("https://evil.example";"x"),1'
    tricky = PublicReport.model_construct(
        id="1", category=trick, cell=Point(lat=34.0, lon=71.5), month=trick, time_band=trick, verification=trick,
    )
    _, row = csv_rows(insight_service.as_csv([tricky]))
    assert row == [f"'{trick}", "34.0", "71.5", f"'{trick}", f"'{trick}", f"'{trick}"]


def test_the_escape_cannot_change_a_coordinate():
    # Only a negative number would begin with one of the signs, and Peshawar has none.
    left, bottom, _, _ = PESHAWAR_BBOX
    assert left > 0 and bottom > 0
    assert (insight_service.csv_cell(left), insight_service.csv_cell(bottom)) == ("71.38", "33.93")


# Words, and many visitors


def test_no_text_judges_a_place(client, member, publish, save_route):
    her = member("amina", route_history=True)
    for size in (0, 12, 30):
        publish(size)
        for browser in (client, her):
            for path in PATHS:
                assert not JUDGING_WORDS.search(browser.get(path).text), path
        save_route(her, 2)


def test_many_visitors_at_once_get_the_same_answer(client, publish, calculations):
    publish(30)
    with ThreadPoolExecutor(30) as visitors:
        answers = list(visitors.map(lambda _: client.get(SUMMARY), range(60)))
    assert {answer.status_code for answer in answers} == {200}
    assert len({answer.content for answer in answers}) == 1
    assert calculations == [30]
