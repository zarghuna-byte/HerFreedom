"""The order of the routes, the past collisions near them, and the directions. All on small maps made by hand."""

import pandas as pd
import pytest
import shapely

from backend.config import REPO_ROOT
from backend.schemas.routes import Priorities
from backend.services import collision_service, ranking_service, route_service
from backend.services.ranking_service import Facts, rank
from backend.tests.test_routes import THREE_WAYS, ask, at, long, names, report_at, short, street


@pytest.fixture
def records(monkeypatch, tmp_path):
    """Write past collisions at these places on the small map."""

    def write(*places: tuple[float, float], severity: int = 3) -> None:
        points = [at(*place) for place in places]
        file = tmp_path / f"collisions-{len(places)}-{severity}.parquet"
        pd.DataFrame({
            "latitude": [p.lat for p in points], "longitude": [p.lon for p in points], "collision_year": 2024,
            "collision_severity": severity, "is_anomaly": False, "hotspot_cluster": 0,
            "local_authority_ons_district": collision_service.LEEDS_DISTRICT,
        }).to_parquet(file)
        monkeypatch.setattr(collision_service, "FILE", file)

    return write


def facts(minutes=10, collisions=0, severe=0, infrastructure=0.5, reports=0) -> Facts:
    return Facts(minutes * 60, collisions, severe, infrastructure, reports)


def order(options: dict[str, Facts], verified: int = 0, **weights) -> list[str]:
    nothing = {"time": 0, "collisions": 0, "infrastructure": 0, "community": 0}
    return [one.id for one in rank(options, Priorities(**nothing | weights), "walk", verified).options]


QUICK, CALM = facts(10, 60, 12, 0.2), facts(14, 10, 2, 0.8)


def test_each_weight_decides_when_it_is_alone():
    options = {"A": QUICK, "B": CALM}
    assert order(options, time=3) == ["A", "B"]
    assert order(options, collisions=3) == ["B", "A"]
    assert order(options, infrastructure=1) == ["B", "A"]


def test_the_points_can_be_checked_by_hand():
    ranking = rank({"A": QUICK, "B": CALM}, Priorities(time=1, collisions=0, infrastructure=1), "walk", 0)
    points = {one.id: one.points for one in ranking.options}
    # A: 0 for the time and a gap of 0.6 for the infrastructure. B: 4 of 10 minutes more, and 0.
    assert points == {"A": pytest.approx(0.3), "B": pytest.approx(0.2)}
    for option in ranking.options:
        assert option.points == pytest.approx(sum(one.points for one in option.factors), abs=0.002)


def test_unknown_collisions_help_nobody():
    options = {"A": facts(12)._replace(collisions=None, fatal_or_serious=None), "B": facts(10, 90, 30)}
    ranking = rank(options, Priorities(time=1, collisions=3, infrastructure=0), "walk", 0)
    assert [one.id for one in ranking.options] == ["B", "A"]  # only the time is left
    [factor] = [one for one in ranking.options[0].factors if one.key == "collisions"]
    assert (factor.counts, factor.points, factor.is_best) == (False, 0, False) and "not available" in factor.note


def test_reports_count_only_when_there_are_enough_verified_ones():
    options = {"A": facts(10, reports=9), "B": facts(11, reports=0)}
    assert order(options, verified=29, community=3) == ["A", "B"]  # nothing to compare, so the quickest is first
    assert order(options, verified=30, community=3) == ["B", "A"]


def test_a_tiny_difference_is_a_tie():
    options = {"A": facts(10, 5), "B": facts(9.9, 7)}
    ranking = rank(options, Priorities(time=2, collisions=2, infrastructure=2), "walk", 0)
    assert [one.points for one in ranking.options] == [0, 0]
    assert ranking.is_close and "close call" in ranking.summary


def test_no_word_promises_safety():
    ranking = rank({"A": QUICK, "B": CALM}, Priorities(), "walk", 0)
    texts = [ranking.summary, *(one.reason for one in ranking.options)]
    assert not any(word in text.lower() for text in texts for word in ("safe", "danger", "risk"))
    assert "They are not a safety score." in ranking.method


def test_records_within_fifty_metres_of_the_route_count(records):
    records((200, 0), (400, 45), (600, -49), (800, 60), (500, 900))
    [option] = ask([short()]).options
    assert (option.collisions.total, option.collisions.slight, option.collisions.per_km) == (3, 3, 3.0)


def test_a_way_with_fewer_past_collisions_is_found_and_can_come_first(records):
    records(*[(east, 0) for east in range(60, 960, 20)])
    streets = [short(), long(1300)]
    weights = {"time": 0, "infrastructure": 0, "community": 0}
    first = ask(streets, priorities={"collisions": 3} | weights).options[0]
    assert names(first) == ["Long Street"] and "lower_exposure" in first.matched_preferences
    assert names(ask(streets, priorities={"time": 3, "collisions": 0} | weights | {"time": 3}).options[0]) == ["Short Street"]
    assert names(ask(streets, preference="lower_exposure").options[0]) == ["Long Street"]


def test_the_letters_follow_the_order():
    result = ask(THREE_WAYS, priorities={"time": 0, "collisions": 0, "infrastructure": 3})
    assert [one.id for one in result.options] == ["A", "B", "C"] == [one.id for one in result.ranking.options]
    assert result.recommended_id == "A" and [one.rank for one in result.ranking.options] == [1, 2, 3]


def test_without_weights_there_is_no_ranking():
    assert ask(THREE_WAYS).ranking is None


def test_the_sources_say_how_old_and_how_complete_they_are(records):
    records((200, 0))
    sources = {one.name: one for one in ask([short()], reports=[report_at(300)]).sources}
    assert sources["OpenStreetMap"].as_of.isoformat() == "2026-11-30"
    assert sources["STATS19 road collisions"].period == "2021 to 2025"
    assert "1 public reports" in sources["Community reports"].coverage


def test_directions_name_each_turn_once():
    streets = [
        street("Park Row", (0, 0), (300, 0)), street("Park Row", (300, 0), (600, 0), walkway="yes"),
        street("Albion Street", (600, 0), (600, 400)), street(None, (600, 400), (610, 400)),
        street("The Headrow", (610, 400), (1000, 400)),
    ]
    [option] = ask(streets, end=(1000, 400)).options
    assert [(one.turn, one.text) for one in option.directions] == [
        ("start", "Start on Park Row"), ("left", "Turn left onto Albion Street"), ("right", "Turn right onto The Headrow"),
    ]
    assert sum(one.distance_m for one in option.directions) == pytest.approx(option.distance_m, abs=1)


def test_the_committed_records_are_leeds_only():
    collision_service_file = REPO_ROOT / "data" / "processed" / "collision_explorer.parquet"
    assert collision_service_file.is_file()
    known = collision_service.collisions()
    assert known is not None and len(known.year) > 5000
    assert set(known.severity.tolist()) == {1, 2, 3} and set(known.year.tolist()) == {2021, 2022, 2023, 2024, 2025}


def test_a_missing_file_is_no_error(monkeypatch, tmp_path, client):
    monkeypatch.setattr(collision_service, "FILE", tmp_path / "none.parquet")
    assert collision_service.near_line(shapely.LineString([(0, 0), (1, 1)])) is None
    assert client.get("/api/map/collisions").status_code == 503


def test_the_map_gets_columns_of_one_length(client):
    body = client.get("/api/map/collisions").json()
    assert len(body["lat"]) == len(body["lon"]) == len(body["year"]) == len(body["severity"]) > 5000
    assert "nothing about harassment" in body["note"]


def test_the_reasons_cover_every_factor():
    assert set(ranking_service.REASONS) == set(ranking_service.FACTORS) == set(Priorities.model_fields)
    assert route_service.MAX_OPTIONS == 3
