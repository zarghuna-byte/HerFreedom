"""The UK road-collision study: groups of collisions and unusual records. Every row here is made up for the tests."""

import json
from statistics import pstdev
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest
from pydantic import ValidationError
from sklearn.metrics import adjusted_rand_score

from backend.config import REPO_ROOT
from backend.ml import train_anomaly, train_hotspots
from backend.ml.clean import FEATURES, TARGET, UNKNOWN_CODES
from backend.ml.labels import VALUE_LABELS
from backend.ml.train_anomaly import (
    compare_conditions,
    count_share,
    describe_common,
    describe_conditions,
    describe_limits,
    find_unusual,
    flag_records,
)
from backend.ml.train_classifier import encoder, split_by_year
from backend.ml.train_hotspots import (
    check_nearby,
    compare_starts,
    describe_choice,
    describe_nearby,
    describe_stability,
    find_groups,
    fit_groups,
    random_shares,
    share_near,
)
from backend.schemas.ml import RESULTS_FILE, Anomalies, CollisionGroup, Hotspots, MlResults
from backend.tests.test_copy import BANNED_PHRASES, find

MEANING = "Unusual means rare in the records. It does not mean dangerous."
PLANTED = [(420_000, 430_000), (430_000, 430_000), (440_000, 430_000), (425_000, 442_000), (436_000, 442_000)]
PLANTED_NUMBER = np.arange(1000) % 6 % 5  # the first place has twice as many collisions as each other place


@pytest.fixture(scope="module", autouse=True)
def small_settings():
    """Fewer random starts and trees than the real study, so that the tests are quick."""
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(train_hotspots, "STARTS", 3)
        patch.setattr(train_anomaly, "TREES", 40)
        patch.setattr(train_anomaly, "MIN_FLAGGED", 5)
        yield


# Groups of collisions


def places(easting, northing) -> dict[str, np.ndarray]:
    """The four coordinate columns. The latitude and longitude follow the grid closely enough for a test."""
    easting, northing = np.asarray(easting, float), np.asarray(northing, float)
    return {
        "location_easting_osgr": easting,
        "location_northing_osgr": northing,
        "latitude": 53.79 + (northing - 433_000) / 111_300,
        "longitude": -1.54 + (easting - 430_000) / 65_900,
    }


@pytest.fixture(scope="module")
def frame() -> pd.DataFrame:
    """1,000 collisions around five places in Leeds, and 200 in another district."""
    random = np.random.default_rng(3)
    centre = np.array(PLANTED)[PLANTED_NUMBER]
    leeds = pd.DataFrame(places(*(centre + random.normal(0, 900, (1000, 2))).round().T))
    leeds["local_authority_ons_district"] = "E08000035"
    elsewhere = pd.DataFrame(places(random.integers(400_000, 410_000, 200), random.integers(400_000, 410_000, 200)))
    elsewhere["local_authority_ons_district"] = "E08000032"
    rows = pd.concat([leeds, elsewhere], ignore_index=True)
    rows["collision_year"] = 2021 + np.arange(len(rows)) // 6 % 5
    rows[TARGET] = random.choice([1, 2, 3], len(rows), p=[0.05, 0.25, 0.7])
    return rows


@pytest.fixture(scope="module")
def groups(frame) -> Hotspots:
    return find_groups(frame)


def fitted_rows(frame: pd.DataFrame) -> pd.DataFrame:
    return frame[(frame["local_authority_ons_district"] == "E08000035") & (frame["collision_year"] <= 2024)]


def test_the_planted_groups_are_found(groups):
    assert groups.choice.chosen == len(groups.groups) == 5
    expected = pd.DataFrame(places(*np.array(PLANTED).T))[["latitude", "longitude"]].to_numpy()
    found = np.array([(group.latitude, group.longitude) for group in groups.groups])
    distance = np.abs(expected[:, None] - found[None]).max(axis=2).min(axis=1)
    assert (distance < 0.005).all()


def test_no_2025_row_shapes_the_groups(frame, groups):
    moved = frame.copy()
    is_2025 = moved["collision_year"] == 2025
    for name, values in places(np.full(is_2025.sum(), 445_000), np.full(is_2025.sum(), 449_000)).items():
        moved.loc[is_2025, name] = values
    moved.loc[is_2025, TARGET] = 1
    other = find_groups(moved)
    assert (other.years, other.collisions) == ([2021, 2022, 2023, 2024], len(fitted_rows(frame)))
    for part in ("choice", "stability", "groups", "severity_note"):
        assert getattr(other, part) == getattr(groups, part)
    # Only the check looks at 2025.
    assert other.nearby_check.share == 0 != groups.nearby_check.share


def test_only_leeds_is_used(frame, groups):
    is_leeds = frame["local_authority_ons_district"] == "E08000035"
    assert find_groups(frame[is_leeds]) == groups


def test_every_number_from_4_to_20_is_scored_and_the_best_is_chosen(groups, frame):
    choice = groups.choice
    assert [score.groups for score in choice.scores] == list(range(4, 21))
    assert choice.chosen == max(choice.scores, key=lambda score: score.silhouette).groups
    assert not choice.at_edge
    assert choice.collisions_scored == len(fitted_rows(frame))
    assert f"all {choice.collisions_scored:,} collisions" in choice.plain


def test_a_tie_goes_to_fewer_groups_and_an_edge_is_named(frame, monkeypatch):
    monkeypatch.setattr(train_hotspots, "silhouette_score", lambda *_: 0.4)
    choice = find_groups(frame).choice
    assert choice.chosen == 4 and choice.at_edge
    assert "edge" in choice.plain


def scored(best: int, near: float = 0.2, score: float = 0.4):
    return {count: score if count == best else near for count in range(4, 21)}


def test_text_on_the_number_of_groups():
    clear = describe_choice(scored(9, near=0.2, score=0.7), 9, 500)
    assert "0.70" in clear and "edge" not in clear and "almost as well" not in clear and "run into" not in clear
    weak = describe_choice(scored(9) | {8: 0.395, 11: 0.3911}, 9, 500)
    assert "0.40" in weak and "run into each other" in weak and "8, 11" in weak and "almost as well" in weak
    for edge in (4, 20):
        assert "edge of the range" in describe_choice(scored(edge), edge, 500)


def test_groups_add_up_and_match_a_count_by_hand(frame, groups):
    rows = fitted_rows(frame)
    assert sum(group.collisions for group in groups.groups) == len(rows)
    assert [group.number for group in groups.groups] == [1, 2, 3, 4, 5]
    sizes = [group.collisions for group in groups.groups]
    assert sizes == sorted(sizes, reverse=True) and sizes[0] > sizes[-1]

    by_centre = {}
    for place in range(5):
        part = rows[PLANTED_NUMBER[rows.index] == place]
        centre = part[["location_easting_osgr", "location_northing_osgr"]].mean()
        away = np.hypot(
            part["location_easting_osgr"] - centre.iloc[0], part["location_northing_osgr"] - centre.iloc[1]
        )
        middle = (round(part["latitude"].mean(), 3), round(part["longitude"].mean(), 3))
        by_centre[middle] = (len(part), round(float(away.median()), -2), (part[TARGET] < 3).sum())
    for group in groups.groups:
        severe, slight = group.severity
        assert (severe.label, slight.label) == ("Fatal or serious", "Slight")
        assert by_centre[group.latitude, group.longitude] == (group.collisions, group.radius_m, severe.count)
        assert severe.count + slight.count == group.collisions
        assert severe.share == round(severe.count / group.collisions, 4)
    assert "half" in groups.radius_note


def test_a_count_that_could_point_to_one_collision_is_refused(groups):
    group = groups.groups[0].model_dump()
    assert CollisionGroup.model_validate(group)
    with pytest.raises(ValidationError):
        CollisionGroup.model_validate(group | {"collisions": 9})
    with pytest.raises(ValidationError):
        CollisionGroup.model_validate(group | {"severity": [group["severity"][0] | {"count": 3}, group["severity"][1]]})


def test_stability_compares_five_seeds(groups):
    stability = groups.stability
    assert len(set(stability.seeds)) == 5
    # The planted groups are far apart, so every start finds the same ones.
    assert stability.mean_adjusted_rand == stability.lowest_adjusted_rand == 1
    assert "almost the same" in stability.plain


def test_each_compared_start_gets_its_own_seed(frame, groups, monkeypatch):
    seen = []

    def spy(places, count, seed):
        seen.append((count, seed))
        return fit_groups(places, count, seed)

    monkeypatch.setattr(train_hotspots, "fit_groups", spy)
    find_groups(frame)
    assert seen[-5:] == [(groups.choice.chosen, seed) for seed in groups.stability.seeds]


def test_the_groups_follow_their_seed():
    scattered = np.random.default_rng(4).uniform(0, 10_000, (400, 2))
    one, again, other = (fit_groups(scattered, 8, seed).labels_ for seed in (42, 42, 43))
    assert (one == again).all()
    assert adjusted_rand_score(one, other) < 0.99


def test_a_start_with_other_groups_lowers_the_stability():
    usual, renamed, odd = np.arange(100) % 5, 4 - np.arange(100) % 5, np.arange(100) // 20
    assert compare_starts([usual, renamed, usual, usual, usual]).lowest_adjusted_rand == 1
    stability = compare_starts([odd, usual, usual, usual, usual])
    # Four of the ten pairs hold the odd one out. The other six agree fully.
    assert stability.lowest_adjusted_rand < 0.1
    assert stability.mean_adjusted_rand == pytest.approx(0.6 + 0.4 * stability.lowest_adjusted_rand, abs=0.001)


@pytest.mark.parametrize(("mean", "words"), [(0.95, "almost the same"), (0.8, "mostly the same"), (0.4, "different")])
def test_text_on_stability(mean, words):
    text = describe_stability(mean, 5)
    assert words in text and f"{mean:.2f}" in text


def test_the_share_nearby_is_a_count_of_metres():
    centres = np.array([[0.0, 0.0], [10_000.0, 0.0]])
    points = np.array([[300.0, 400.0], [301.0, 400.0], [10_000.0, -500.0], [5_000.0, 0.0]])
    assert share_near(points, centres, 500) == 0.5


def test_the_random_points_use_as_many_points_as_groups(frame, groups):
    baseline = groups.nearby_check.random_points
    assert baseline.points == groups.choice.chosen == len(groups.groups)
    assert baseline.draws == 100
    assert baseline.lowest_share <= baseline.mean_share <= baseline.highest_share
    assert baseline.spread > 0
    check = groups.nearby_check
    is_later = (frame["local_authority_ons_district"] == "E08000035") & (frame["collision_year"] == 2025)
    assert (check.year, check.collisions, check.distance_m) == (2025, is_later.sum(), 500)

    # The planted groups are far apart, so each centre is the mean of one of them.
    rows, columns = fitted_rows(frame), ["location_easting_osgr", "location_northing_osgr"]
    centres = rows.groupby(PLANTED_NUMBER[rows.index])[columns].mean().to_numpy()
    assert check.share == round(share_near(frame.loc[is_later, columns].to_numpy(), centres, 500), 4) > 0


def test_the_check_compares_the_centres_with_earlier_collisions():
    earlier = np.array([[0.0, 0.0], [10_000.0, 0.0], [20_000.0, 0.0]])
    later = np.array([[0.0, 1.0], [0.0, 2.0], [10_000.0, 1.0], [50_000.0, 0.0]])
    # Three centres and three earlier collisions, so every draw takes all of them and finds three of the four.
    check = check_nearby(earlier, later, np.array([[50_000.0, 0.0], [60_000.0, 0.0], [70_000.0, 0.0]]))
    baseline = check.random_points
    assert (check.share, baseline.mean_share, baseline.spread, baseline.points) == (0.25, 0.75, 0, 3)
    assert baseline.draws_at_least_as_good == 100
    # A draw with the same share counts as one that did as well.
    assert check_nearby(earlier, later, earlier).random_points.draws_at_least_as_good == 100
    assert check_nearby(earlier, later, later[1:]).random_points.draws_at_least_as_good == 0

    shares, baseline = random_shares(earlier, later, 1), check_nearby(earlier, later, later[:1]).random_points
    assert (baseline.lowest_share, baseline.highest_share) == (min(shares), max(shares)) == (0, 0.5)
    assert baseline.spread == round(pstdev(shares), 4)


def test_a_random_draw_picks_different_training_collisions():
    earlier = np.array([[0.0, 0.0], [10_000.0, 0.0], [20_000.0, 0.0]])
    later = np.array([[0.0, 1.0], [10_000.0, 1.0], [20_000.0, 1.0], [20_000.0, 2.0]])
    # Three points out of three are all of them, every time. A repeated pick would miss some.
    assert (random_shares(earlier, later, 3) == 1).all()
    one = random_shares(earlier, later, 1)
    assert len(one) == 100 and set(one) == {0.25, 0.5}
    assert (random_shares(earlier, later, 1) == one).all()


@pytest.mark.parametrize(
    ("share", "as_good", "winner", "is_clear"),
    [
        (0.20, 0, "better", True), (0.20, 5, "better", True), (0.20, 6, "better", False),
        (0.12, 94, "worse", False), (0.12, 95, "worse", True), (0.12, 100, "worse", True),
    ],
)
def test_text_on_the_random_points_says_who_wins(share, as_good, winner, is_clear):
    text = describe_nearby(share, 0.1523, 13, 1395, as_good)
    loser = {"better": "worse", "worse": "better"}[winner]
    assert f"the centres did {winner} than the average random pick" in text and f"did {loser}" not in text
    assert ("not by a clear margin" in text) != is_clear
    assert ("also in the quiet parts" in text) == (winner == "worse")
    assert "that is often not where" not in text
    assert f"{share:.1%}" in text and "15.2%" in text and "1,395" in text and "500 m" in text
    assert f"{as_good} of the 100" in text


def test_text_when_the_centres_and_the_random_points_are_level():
    text = describe_nearby(0.1523, 0.1523, 13, 1395, 50)
    assert "did as well as the average random pick" in text and "better" not in text and "worse" not in text


def test_the_group_texts_say_what_a_centre_is(groups):
    text = groups.plain_summary
    assert "middle of a large area" in text and "not a spot" in text
    assert "more traffic" in text and "always finds groups" in text
    assert groups.nearby_check.plain in text
    assert "compare" in groups.severity_note
    shares = [group.severity[0].share for group in groups.groups]
    fewest = min(group.collisions for group in groups.groups)
    assert "do not use them to rank parts of Leeds" in groups.severity_note
    assert f"from {min(shares):.1%} to {max(shares):.1%}" in groups.severity_note
    assert f"only {fewest:,} collisions" in groups.severity_note
    assert any("No setting was changed after the first look at 2025" in text for text in groups.limitations)


# Unusual records


ORDINARY = {
    "number_of_vehicles": 2, "day_of_week": 3, "speed_limit": 30, "first_road_class": 3, "road_type": 6,
    "junction_detail": 0, "pedestrian_crossing": 0, "light_conditions": 1, "weather_conditions": 1,
    "road_surface_conditions": 1, "urban_or_rural_area": 1, "month": 5, "hour": 12,
    "involves_pedestrian": 0, "involves_cycle": 0, "involves_motorcycle": 0, "involves_hgv": 0, "involves_bus": 0,
}


def details(**columns) -> pd.DataFrame:
    """Records with an ordinary value in every column that is not given."""
    count = len(next(iter(columns.values())))
    rows = pd.DataFrame({name: columns.get(name, [value] * count) for name, value in ORDINARY.items()})
    rows = rows.astype("float32")
    rows["hour_sin"] = np.sin(2 * np.pi * rows["hour"] / 24)
    rows["hour_cos"] = np.cos(2 * np.pi * rows["hour"] / 24)
    return rows


@pytest.fixture(scope="module")
def records() -> pd.DataFrame:
    """2,000 ordinary records, of which 20 have snow, a bus and a road without lights. Every tenth has a blank."""
    random = np.random.default_rng(5)
    count = 2000
    odd = np.arange(count) % 100 == 7
    rows = details(
        day_of_week=random.integers(1, 8, count),
        month=random.integers(1, 13, count),
        speed_limit=random.choice([20, 30, 40], count),
        weather_conditions=np.where(odd, 3, random.choice([1, 2], count)),
        light_conditions=np.where(odd, 6, 1),
        involves_bus=np.where(odd, 1, 0),
        road_type=np.where(np.arange(count) % 10 == 3, np.nan, 6),
    )
    rows["collision_year"] = 2021 + np.arange(count) // 7 % 5
    rows[TARGET] = random.choice([1, 2, 3], count)
    return rows


def look(rows: pd.DataFrame) -> Anomalies:
    train = split_by_year(rows).train
    return find_unusual(rows, encoder(train), encoder(train, keep_blanks=True))


@pytest.fixture(scope="module")
def unusual(records) -> Anomalies:
    return look(records)


def test_the_marked_records_follow_their_seed():
    scattered = np.random.default_rng(4).normal(size=(2000, 6))
    one, again, other = (flag_records(scattered, seed) for seed in (42, 42, 43))
    assert one.sum() == other.sum() == 20
    assert (one == again).all()
    assert (one != other).any()


def test_the_planted_records_are_flagged(unusual):
    assert (unusual.contamination, unusual.records, unusual.flagged) == (0.01, 2000, 20)
    assert unusual.years == [2021, 2022, 2023, 2024, 2025]
    found = {(entry.key, entry.code): entry for entry in unusual.conditions}
    assert {("weather_conditions", 3), ("light_conditions", 6), ("involves_bus", 1)} <= set(found)
    snow = found["weather_conditions", 3]
    assert (snow.detail, snow.value) == ("Weather", "Snowing no high winds")
    assert (snow.flagged, snow.flagged_share, snow.all_records, snow.all_share, snow.times) == (20, 1, 20, 0.01, 100)


def test_the_exact_sentence_stands_with_the_results(unusual):
    assert unusual.meaning == MEANING
    with pytest.raises(ValidationError):
        Anomalies.model_validate(unusual.model_dump() | {"meaning": "Unusual records are rare."})
    with pytest.raises(ValidationError):
        Anomalies.model_validate({key: value for key, value in unusual.model_dump().items() if key != "meaning"})


def test_severity_is_not_read(records, unusual):
    assert look(records.assign(**{TARGET: 1})) == unusual


def test_a_blank_is_never_the_reason_in_the_main_result(records, unusual):
    usual = records.assign(road_type=6.0)
    filled = look(usual)
    assert filled.conditions == unusual.conditions
    assert filled.missing.blank.all_records == 0 != unusual.missing.blank.all_records


def test_blanks_are_reported_apart(records, unusual):
    missing = unusual.missing
    assert (missing.blank.all_records, missing.blank.all_share) == (200, 0.1)
    # When a blank may count, more of the flagged records have one.
    assert missing.blanks_kept.all_records == 200
    assert missing.blanks_kept.flagged >= missing.blank.flagged
    assert not [entry for entry in unusual.conditions if "missing" in entry.value.lower()]


def test_conditions_match_a_count_by_hand():
    rows = details(
        # 4 of the 5 flagged records are in fog, and 5 of all 20. The two blanks still count as records.
        weather_conditions=[7, 7, 7, 7, 1] + [7] + [1] * 12 + [np.nan] * 2,
        # Both records with snow on the road are flagged.
        road_surface_conditions=[3, 3, 1, 1, 1] + [1] * 15,
        # 3 of the flagged records have a blank here. A blank is no condition.
        road_type=[np.nan, np.nan, np.nan, 6, 6] + [6] * 15,
        # 3 of the flagged records say "Other". That says nothing about the junction.
        junction_detail=[19, 19, 19, 0, 0] + [0] * 15,
        # 4 of 5 against 16 of 20 is no difference.
        speed_limit=[30, 30, 30, 30, 60] + [30] * 12 + [60] * 3,
        number_of_vehicles=[4, 5, 9, 2, 2] + [2] * 15,
    )
    flagged = np.arange(20) < 5
    keys = ["weather_conditions", "road_surface_conditions", "road_type", "junction_detail", "speed_limit",
            "number_of_vehicles"]
    found = compare_conditions(rows, flagged, keys)
    assert [(entry.key, entry.code) for entry in found] == [
        ("number_of_vehicles", 4), ("road_surface_conditions", 3), ("weather_conditions", 7),
    ]
    many, snow, fog = found
    assert (snow.flagged, snow.all_records, snow.times) == (2, 2, 4)
    assert (many.detail, many.value, many.flagged, many.all_records) == ("Number of vehicles", "4 or more", 3, 3)
    assert (fog.flagged, fog.flagged_share, fog.all_records, fog.all_share, fog.times) == (4, 0.8, 5, 0.25, 3.2)


def test_a_code_without_an_official_label_is_named_as_such():
    rows = details(weather_conditions=[12, 1, 1, 1])
    [entry] = compare_conditions(rows, np.arange(4) < 1, ["weather_conditions"])
    assert entry.value == "Code 12, not in the data guide"


def test_every_code_that_the_cleaning_keeps_has_a_label():
    assert {key for key in FEATURES if not key.startswith("hour_")} | {"hour"} <= VALUE_LABELS.keys()
    committed = json.loads((REPO_ROOT / "data" / RESULTS_FILE).read_text())["data_quality"]["codes_per_year"]
    for key, years in committed.items():
        if key != "number_of_vehicles":
            codes = {int(code) for year in years.values() for code in year if code != "missing"}
            unknown = {UNKNOWN_CODES.get(key)}
            assert codes - unknown <= VALUE_LABELS[key].keys(), key


def test_only_conditions_that_stand_out_in_every_start_are_listed(records, monkeypatch):
    always, sometimes = np.arange(2000) % 100 == 7, np.arange(2000) % 100 == 3
    seen = []

    def fake(inputs, seed):
        seen.append((inputs, seed))
        return always if len(seen) != 3 else sometimes

    monkeypatch.setattr(train_anomaly, "flag_records", fake)
    result = look(records)
    assert result.conditions == []
    assert len(set(result.repeat_check.seeds)) == 5
    # The other four starts share none of their 20 records with the third one, and all with each other.
    assert result.repeat_check.mean_overlap == 0.6
    assert "No condition" in result.plain_summary

    # The first start is the main one. None of its records has a blank, and all of the third one's do.
    assert result.missing.blank.flagged == 0
    # Five starts read the filled details. One more run, for the text on blanks, reads them with the blanks kept.
    train = split_by_year(records).train
    filled, kept = encoder(train).transform(records), encoder(train, keep_blanks=True).transform(records)
    assert [seed for _, seed in seen] == [*result.repeat_check.seeds, result.repeat_check.seeds[0]]
    assert filled.shape != kept.shape
    assert [inputs.shape for inputs, _ in seen] == [filled.shape] * 5 + [kept.shape]


SNOW = ("weather_conditions", 3)


@pytest.mark.parametrize(
    ("in_first", "in_third", "is_too_rare", "is_unsteady"),
    [(20, 20, False, False), (20, 4, True, True), (20, 0, False, True), (4, 20, True, False)],
    ids=["listed", "too few in another start", "not common in another start", "too few in the first start"],
)
def test_why_a_condition_is_not_listed(records, monkeypatch, in_first, in_third, is_too_rare, is_unsteady):
    """The limit is 5 records here. Each start marks 20 records, and the other starts mark all 20 with snow."""
    number, seeds, reasons = np.arange(2000), [], []

    def fake(inputs, seed):
        seeds.append(seed)
        snow = {1: in_first, 3: in_third}.get(len(seeds), 20)
        return ((number % 100 == 7) & (number < 100 * snow)) | ((number % 50 == 1) & (number < 50 * (20 - snow)))

    def spy(*given):
        reasons.extend({(entry.key, entry.code) for entry in entries} for entries in given)
        return describe_limits(*given)

    monkeypatch.setattr(train_anomaly, "flag_records", fake)
    monkeypatch.setattr(train_anomaly, "describe_limits", spy)
    result = look(records)
    too_rare, unsteady = reasons
    assert (SNOW in too_rare, SNOW in unsteady) == (is_too_rare, is_unsteady)
    is_listed = not is_too_rare and not is_unsteady
    assert (SNOW in {(entry.key, entry.code) for entry in result.conditions}) == is_listed
    [limits] = [part for part in result.limitations if "very rare conditions can be missing" in part]
    assert ("(20.0 times as common, 4 unusual records)" in limits) == (in_first == 4)


def test_other_and_unknown_answers_are_counted_apart():
    # One such answer in each of three records. A blank in the second record is not one.
    rows = details(
        light_conditions=[7, 1, 1, 1], weather_conditions=[1, 1, 8, 1], junction_detail=[0, 0, 0, 19],
        road_type=[np.nan, np.nan, 6, 6],
    )
    flagged = np.array([True, True, False, False])
    unclear = count_share(train_anomaly.has_unclear_answer(rows, list(ORDINARY)), flagged)
    assert (unclear.flagged, unclear.flagged_share, unclear.all_records, unclear.all_share) == (1, 0.5, 3, 0.75)


def test_text_on_the_conditions():
    def entry(detail, value, flagged_share, all_share):
        return SimpleNamespace(detail=detail, value=value, flagged_share=flagged_share, all_share=all_share)

    listed = [
        entry("Weather", "Fog or mist", 0.2, 0.004), entry("Type of road", "Slip road", 0.1, 0.0172),
        entry("Bus or coach involved", "Yes", 0.3, 0.02), entry("Month", "May", 0.3, 0.1),
    ]
    text = describe_conditions(listed)
    assert "Weather: Fog or mist (20.0% of the unusual records, 0.4% of all)" in text
    assert "Type of road: Slip road (10.0% of the unusual records, 1.7% of all)" in text
    assert "Bus or coach involved (30.0% of the unusual records, 2.0% of all)" in text
    assert "May" not in text  # only the first three are named
    assert "No condition" in describe_conditions([])


def left_out(value: str, times: float, flagged: int, all_share: float = 0.01):
    return SimpleNamespace(detail="Weather", value=value, times=times, flagged=flagged, all_share=all_share)


def test_text_on_the_two_limits(monkeypatch):
    monkeypatch.setattr(train_anomaly, "MIN_FLAGGED", 100)
    fog, snow, hail = left_out("Fog", 4.2, 90), left_out("Snow", 3.7, 67), left_out("Hail", 2.1, 3)
    none = describe_limits([], [])
    assert "in each of the 5 starts" in none and "at least 100 unusual records" in none
    assert "at least 2 times as common" in none
    assert "very rare conditions can be missing" in none and "common condition can be missing too" in none
    assert "For example" not in none and "enough" not in none
    one = describe_limits([fog], [])
    assert "1 condition is common enough among the unusual records, but too few records have it in at least one" in one
    assert "For example: Weather: Fog (4.2 times as common, 90 unusual records)." in one
    three = describe_limits([fog, snow, hail], [])
    assert "3 conditions are common enough among the unusual records, but too few records have them in at" in three
    assert "Fog (4.2" in three and "Snow (3.7 times as common, 67" in three and "Hail" not in three  # two are named


def test_a_rare_example_never_has_as_many_records_as_the_limit(monkeypatch):
    monkeypatch.setattr(train_anomaly, "MIN_FLAGGED", 100)
    # The numbers are those of the first start. The first two have too few records only in another start.
    many = [left_out("Ice", 9.9, 110), left_out("Mud", 8.8, 100)]
    text = describe_limits([*many, left_out("Fog", 4.2, 99), left_out("Snow", 3.7, 67)], [])
    assert "4 conditions are common enough" in text
    assert "For example: Weather: Fog (4.2 times as common, 99 unusual records) and Weather: Snow (3.7" in text
    assert "Ice" not in text and "Mud" not in text
    only_many = describe_limits(many, [])
    assert "2 conditions are common enough" in only_many and "For example" not in only_many


def test_the_most_common_unsteady_condition_is_the_example(monkeypatch):
    monkeypatch.setattr(train_anomaly, "MIN_FLAGGED", 100)
    ice, rain = left_out("Ice", 3.5, 110, all_share=0.006), left_out("Rain", 2.8, 2573, all_share=0.1766)
    text = describe_limits([], [ice, rain, left_out("Dark", 2.0, 558, all_share=0.0534)])
    assert (
        "A common condition can be missing too, when it misses a limit in even one start. Weather: Rain passes both "
        "limits in the first start (2.8 times as common, 2,573 unusual records), but not in every start."
    ) in text
    assert "Ice" not in text and "Dark" not in text


def test_text_on_a_common_condition():
    def entry(value, all_share):
        return SimpleNamespace(detail="Road surface", value=value, all_share=all_share)

    assert describe_common([entry("Snow", 0.002), entry("Wet or damp", 0.2347), entry("Mud", 0.001)]) == (
        "A condition on this list can be common by itself. For example, 23.5% of all records have this one: "
        "Road surface: Wet or damp."
    )
    assert describe_common([]) is None


def test_the_unusual_texts_say_what_was_done(unusual):
    text = unusual.plain_summary
    assert "2,000" in text and "20" in text
    assert "setting" in text  # the 1% was chosen, not found
    assert "a blank does not make a record unusual" in text
    missing = unusual.missing
    for part in (missing.blank.flagged_share, missing.blank.all_share, missing.blanks_kept.flagged_share):
        assert f"{part:.1%}" in missing.plain
    assert f"{unusual.repeat_check.mean_overlap:.0%}" in unusual.repeat_check.plain
    assert any("were chosen after seeing those results" in text for text in unusual.limitations)
    assert any("can be common by itself" in text for text in unusual.limitations)
    assert "at least 5 unusual records have it" in text and "at least 2 times as common" in text
    assert "repeated with 5 different starts" in text and "only when, in every one of them," in text


# Both sections in the results file


def all_words(*sections) -> str:
    return " ".join(section.model_dump_json() for section in sections).replace(MEANING, "")


def assert_words_are_fine(*sections) -> None:
    text = all_words(*sections)
    assert find(BANNED_PHRASES, text) == []
    words = ("danger", "predict", "Peshawar", "harass", "hotspot", "because of the", "caused by", "nan%")
    assert [word for word in words if word in text] == []


def test_the_words_are_fine(groups, unusual):
    assert_words_are_fine(groups, unusual)


def test_two_runs_give_identical_results(frame, groups, records, unusual):
    assert find_groups(frame).model_dump_json() == groups.model_dump_json()
    assert look(records).model_dump_json() == unusual.model_dump_json()

    # What is planted is found from any start. Without it, a start that ignores its seed gives another answer.
    random = np.random.default_rng(4)
    scattered = frame.assign(
        **places(random.uniform(420_000, 440_000, len(frame)), random.uniform(430_000, 445_000, len(frame)))
    )
    assert find_groups(scattered) == find_groups(scattered)
    mixed = records.assign(**{name: random.permutation(records[name]) for name in ORDINARY})
    assert look(mixed) == look(mixed)


def committed_file() -> dict:
    return json.loads((REPO_ROOT / "data" / RESULTS_FILE).read_text())


@pytest.mark.parametrize("section", ["hotspots", "anomalies"])
def test_both_sections_are_required(section):
    file = committed_file()
    assert MlResults.model_validate(file)
    with pytest.raises(ValidationError):
        MlResults.model_validate(file | {section: None})
    del file[section]
    with pytest.raises(ValidationError):
        MlResults.model_validate(file)


def test_the_committed_sections_come_from_the_full_study():
    results = MlResults.model_validate(committed_file())
    hotspots, anomalies = results.hotspots, results.anomalies
    assert_words_are_fine(hotspots, anomalies)
    assert (hotspots.area_code, hotspots.years) == ("E08000035", [2021, 2022, 2023, 2024])
    assert sum(group.collisions for group in hotspots.groups) == hotspots.collisions
    assert hotspots.nearby_check.random_points.points == hotspots.choice.chosen == len(hotspots.groups)
    assert anomalies.records == results.dataset.collisions
    assert anomalies.years == results.dataset.years
    assert anomalies.conditions and all(entry.flagged >= 100 for entry in anomalies.conditions)
