"""The UK road-collision study: severity models, results file and endpoint. Every row here is made up for the tests."""

import ast
import json
import subprocess
import sys
from collections.abc import Iterator
from datetime import date
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from backend.config import REPO_ROOT
from backend.ml import evaluate, train_anomaly, train_classifier, train_hotspots
from backend.ml.clean import FEATURES, META, TARGET, CleanResult
from backend.ml.evaluate import (
    TEMPORAL_HOLDOUT_NOTE,
    build_results,
    count_patterns,
    describe_blanks,
    describe_comparison,
    describe_fatal,
    describe_importance,
    describe_recording,
    describe_share_right,
    describe_verdict,
    measure_importance,
    quality_notes,
    score_model,
)
from backend.ml.train_classifier import GRID, encoder, split_by_year, train_models
from backend.schemas.ml import RESULTS_FILE, STUDY_LABEL, UNUSUAL_MEANING, MlResults
from backend.tests.test_copy import BANNED_PHRASES, find
from backend.tests.test_stats19 import RawFiles

SMALL_GRID = (
    {"max_depth": 2, "n_estimators": 5, "max_features": "sqrt"},
    {"max_depth": None, "n_estimators": 20, "max_features": 0.3},
)
TODAY = date(2026, 1, 15)


@pytest.fixture(scope="module", autouse=True)
def small_side_studies():
    """The groups and the unusual records have their own tests, so here they only have to be quick."""
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(train_hotspots, "STARTS", 1)
        patch.setattr(train_hotspots, "GROUP_COUNTS", range(4, 7))
        patch.setattr(train_anomaly, "TREES", 10)
        yield


@pytest.fixture(scope="module")
def cleaned(tmp_path_factory: pytest.TempPathFactory) -> CleanResult:
    """1,500 made-up collisions. Fast roads and pedestrians make a severe one more likely."""
    raw = RawFiles(tmp_path_factory.mktemp("raw"))
    random = np.random.default_rng(1)
    for number in range(1500):
        speed, on_foot = random.choice([20, 30, 60]), random.random() < 0.3
        severe = 0.05 + 0.3 * (speed == 60) + 0.3 * on_foot
        raw.add(
            f"c{number}",
            year=2021 + number % 5,
            vehicles=random.choice(["9", "1", "3", "11", "99"], size=random.integers(1, 3)),
            casualties=["3" if on_foot else "1"],
            collision_severity=str(random.choice([1, 2, 3], p=[severe / 4, severe * 3 / 4, 1 - severe])),
            speed_limit=str(speed),
            time=f"{random.integers(24):02}:30",
            date=f"10/{random.integers(1, 13):02}/2021",
            weather_conditions=str(random.choice([1, 2, 8, 9])),
            light_conditions=str(random.choice([1, 4, 6])),
            junction_detail=str(random.choice([0, 13, -1], p=[0.6, 0.3, 0.1])),
            # Half of the records in every year but the last, and then all of them.
            collision_injury_based="1" if number % 5 == 4 else str(number % 2),
            # Five places in Leeds, each about a kilometre wide.
            location_easting_osgr=str(420_000 + 5_000 * (number // 5 % 5) + number * 37 % 1_000),
            location_northing_osgr=str(430_000 + number * 71 % 1_000),
        )
    return raw.clean()


@pytest.fixture(scope="module")
def built(cleaned: CleanResult):
    return build_results(*cleaned, TODAY, grid=SMALL_GRID, cores=1)


@pytest.fixture(scope="module")
def results(built) -> MlResults:
    return built[0]


# Years


def test_the_three_year_sets_do_not_overlap(cleaned):
    sets = split_by_year(cleaned.frame)
    ids = [set(rows["collision_index"]) for rows in sets]
    assert not ids[0] & ids[1] and not ids[0] & ids[2] and not ids[1] & ids[2]
    assert sum(map(len, ids)) == len(cleaned.frame)
    assert [sorted(set(rows["collision_year"])) for rows in sets] == [[2021, 2022, 2023], [2024], [2025]]


@pytest.mark.parametrize("year", [2024, 2025])
def test_the_encoder_refuses_the_later_years(cleaned, year):
    frame = cleaned.frame
    with pytest.raises(ValueError, match="2021"):
        encoder(frame[frame["collision_year"].isin([2021, 2022, 2023, year])])


def test_the_trained_encoders_know_nothing_from_2024_or_2025(cleaned):
    frame = cleaned.frame.copy()
    later = frame["collision_year"] >= 2024
    # A code and a most common value that only the later years have.
    frame.loc[later, "weather_conditions"] = 7
    frame.loc[later, "speed_limit"] = 70
    sets = split_by_year(frame)
    models = train_models(sets.train, sets.tune, SMALL_GRID, cores=1)
    for used in (models.encoder, models.encoder_with_blanks):
        known = dict(zip(used.categories, used.one_hot.categories_, strict=True))
        assert 7 not in known["weather_conditions"] and 70 not in known["speed_limit"]
        assert used.most_common["weather_conditions"] == sets.train["weather_conditions"].mode()[0] != 7


def test_the_other_two_sections_get_every_year_and_the_trained_encoders(cleaned, built):
    results, models = built
    frame = cleaned.frame
    assert results.hotspots == train_hotspots.find_groups(frame)
    assert results.anomalies == train_anomaly.find_unusual(frame, models.encoder, models.encoder_with_blanks)


def test_2025_never_affects_a_choice(cleaned, results):
    frame = cleaned.frame.copy()
    is_test = frame["collision_year"] == 2025
    frame.loc[is_test, TARGET] = frame.loc[is_test, TARGET].to_numpy()[::-1]
    frame.loc[is_test, "speed_limit"] = 20
    other, _ = build_results(frame, cleaned.quality, TODAY, grid=SMALL_GRID, cores=1)
    assert other.classifier.tuning == results.classifier.tuning
    assert other.classifier.models != results.classifier.models


# Encoder


def rows(**columns: list[float]) -> pd.DataFrame:
    """Training rows with a normal value in every column that is not given."""
    count = len(next(iter(columns.values())))
    frame = pd.DataFrame(dict.fromkeys(FEATURES, [1.0] * count) | columns, dtype="float32")
    return frame.assign(collision_year=2021, **{TARGET: 3})


def test_a_missing_value_becomes_the_most_common_one():
    train = rows(road_type=[6, 6, 3, np.nan], involves_bus=[0, 0, np.nan, 1], number_of_vehicles=[2, 2, 1, np.nan])
    fitted = encoder(train)
    blank = rows(road_type=[np.nan], involves_bus=[np.nan], number_of_vehicles=[np.nan])
    usual = rows(road_type=[6], involves_bus=[0], number_of_vehicles=[2])
    assert (fitted.transform(blank) == fitted.transform(usual)).all()


def test_a_missing_hour_becomes_one_real_hour():
    # The most common hour is 3. Hours 1 and 11 share a sine and hours 4 and 20 share a cosine, and both are more
    # common on their own. Together they are no hour at all.
    hours = pd.Series([3, 3, 3, 1, 1, 11, 11, 4, 4, 20, 20])
    sin, cos = np.sin(2 * np.pi * hours / 24).round(6), np.cos(2 * np.pi * hours / 24).round(6)
    assert sin.mode()[0] != sin[0] and cos.mode()[0] != cos[0]
    fitted = encoder(rows(hour_sin=list(sin), hour_cos=list(cos)))
    filled = fitted.transform(rows(hour_sin=[np.nan], hour_cos=[np.nan]))
    assert (filled == fitted.transform(rows(hour_sin=[sin[0]], hour_cos=[cos[0]]))).all()


def test_the_check_with_blanks_keeps_missing_as_its_own_category():
    train = rows(road_type=[6, 6, 3, np.nan], number_of_vehicles=[2, 2, 1, np.nan])
    fitted = encoder(train, keep_blanks=True)
    blank, usual = rows(road_type=[np.nan]), rows(road_type=[6])
    assert (fitted.transform(blank) != fitted.transform(usual)).any()
    no_count, usual_count = rows(number_of_vehicles=[np.nan]), rows(number_of_vehicles=[2])
    assert (fitted.transform(no_count) != fitted.transform(usual_count)).any()


def test_only_the_side_check_can_see_a_blank(built, cleaned):
    _, models = built
    usual = cleaned.frame.head(1).fillna(models.encoder.most_common)
    blank = usual.assign(weather_conditions=np.nan)
    usual = usual.assign(weather_conditions=models.encoder.most_common["weather_conditions"])
    assert (models.encoder.transform(blank) == models.encoder.transform(usual)).all()
    assert (models.encoder_with_blanks.transform(blank) != models.encoder_with_blanks.transform(usual)).any()


def test_a_code_the_encoder_never_saw_does_not_stop_it():
    fitted = encoder(rows(road_type=[6, 3]))
    known, new = fitted.transform(rows(road_type=[6])), fitted.transform(rows(road_type=[12]))
    assert known.sum() - new.sum() == 1


def test_every_model_reads_the_same_inputs(built, cleaned):
    _, models = built
    width = models.encoder.transform(cleaned.frame.head(1)).shape[1]
    assert models.random_forest.n_features_in_ == models.logistic_regression.n_features_in_ == width
    assert models.majority_class.n_features_in_ == width


def test_columns_that_describe_a_row_are_never_inputs(cleaned):
    used = encoder(split_by_year(cleaned.frame).train)
    assert {*used.numbers, *used.categories} == set(FEATURES)
    assert not {*used.numbers, *used.categories} & {*META, TARGET}


def test_a_dropped_feature_is_left_out(cleaned):
    frame = cleaned.frame.drop(columns="road_type")
    quality = cleaned.quality | {"dropped_features": {"road_type": "2.0% of its 2024 values are new codes."}}
    built, _ = build_results(frame, quality, TODAY, grid=SMALL_GRID[:1], cores=1)
    assert "road_type" not in {feature.key for feature in built.classifier.features}
    assert any("Type of road" in note and "2.0%" in note for note in built.data_quality.notes)


# Training


def test_the_fixed_settings_are_the_agreed_ones(built):
    _, models = built
    settings = models.random_forest.get_params()
    assert (settings["class_weight"], settings["min_samples_leaf"], settings["random_state"]) == (
        "balanced_subsample", 20, 42,
    )
    assert not {"class_weight", "min_samples_leaf", "random_state"} & {name for entry in GRID for name in entry}
    assert models.logistic_regression.get_params()["class_weight"] == "balanced"


def test_the_grid_covers_depth_and_features():
    assert len(GRID) <= 12
    for name in ("max_depth", "max_features"):
        assert len({entry[name] for entry in GRID}) > 1
    assert {entry["n_estimators"] for entry in GRID} == {100}  # more trees took much longer and changed little


def test_the_choice_is_the_best_2024_score(results):
    tuning = results.classifier.tuning
    assert tuning.year == 2024
    assert len(tuning.candidates) == len(SMALL_GRID)
    best = max(tuning.candidates, key=lambda candidate: candidate.macro_f1)
    assert tuning.chosen.model_dump() == best.model_dump(exclude={"macro_f1"})


def test_a_tie_goes_to_the_first_and_simpler_forest(cleaned):
    sets = split_by_year(cleaned.frame)
    # No tree gets 40 levels deep here, so both forests are the same.
    grid = tuple(SMALL_GRID[0] | {"max_depth": depth} for depth in (40, None))
    models = train_models(sets.train, sets.tune, grid, cores=1)
    assert models.tuning[0]["macro_f1"] == models.tuning[1]["macro_f1"]
    assert models.chosen["max_depth"] == 40


def test_the_forest_is_not_trained_again_with_2024(built, cleaned):
    _, models = built
    sets = split_by_year(cleaned.frame)
    # The same training years and other 2024 rows give the same trees for the same settings.
    again = train_models(sets.train, sets.tune.head(50), (models.chosen,), cores=1)
    inputs = models.encoder.transform(sets.test)
    assert (again.random_forest.predict_proba(inputs) == models.random_forest.predict_proba(inputs)).all()


def test_two_runs_give_identical_results_on_one_core_and_on_several(cleaned, results):
    again, _ = build_results(*cleaned, TODAY, grid=SMALL_GRID, cores=4)
    assert again.model_dump_json() == results.model_dump_json()


# Scores


class Answers:
    """A model that gives the answers it was made with."""

    def __init__(self, answers: list[int]):
        self.answers = np.array(answers)

    def predict(self, inputs) -> np.ndarray:
        return self.answers


def test_scores_match_a_count_by_hand():
    scores = score_model("random_forest", "Forest", Answers([1, 2, 2, 3, 3, 1]), None, np.array([1, 1, 2, 3, 3, 3]))
    assert scores.confusion_matrix == [[1, 1, 0], [0, 1, 0], [1, 0, 2]]
    fatal, serious, slight = scores.per_class
    assert (fatal.precision, fatal.recall, fatal.f1, fatal.support) == (0.5, 0.5, 0.5, 2)
    assert (serious.precision, serious.recall, serious.f1, serious.support) == (0.5, 1.0, 0.6667, 1)
    assert (slight.precision, slight.recall, slight.f1, slight.support) == (1.0, 0.6667, 0.8, 3)
    assert scores.macro_f1 == 0.6556
    assert scores.balanced_accuracy == 0.7222


def test_a_class_that_is_never_answered_scores_zero_without_a_warning():
    scores = score_model("majority_class", "Majority", Answers([3, 3, 3]), None, np.array([1, 2, 3]))
    assert [entry.f1 for entry in scores.per_class] == [0, 0, 0.5]
    assert scores.balanced_accuracy == 0.3333


def test_confusion_matrix_rows_sum_to_the_2025_counts(results, cleaned):
    frame = cleaned.frame
    recorded = frame.loc[frame["collision_year"] == 2025, TARGET].value_counts()
    compared = results.classifier.models
    for scores in (
        compared.random_forest, compared.logistic_regression, compared.majority_class,
        results.classifier.blanks_kept.scores,
    ):
        assert [entry.code for entry in scores.per_class] == [1, 2, 3]
        assert [sum(row) for row in scores.confusion_matrix] == [entry.support for entry in scores.per_class]
        assert [entry.support for entry in scores.per_class] == [recorded[code] for code in (1, 2, 3)]
    # The majority model gives one answer to everything.
    assert [row[:2] for row in compared.majority_class.confusion_matrix] == [[0, 0]] * 3


# Importance


class LateOrFast:
    """Says "fatal" after dark on fast roads. It looks at the shuffled rows it is given."""

    def __init__(self, frame: pd.DataFrame):
        self.inputs = {"hour": ("hour_sin", "hour_cos"), "speed_limit": ("speed_limit",), "month": ("month",)}
        self.real_hours = set(zip(frame["hour_sin"], frame["hour_cos"], strict=True))
        self.seen = []

    def transform(self, frame: pd.DataFrame) -> pd.DataFrame:
        self.seen.append(frame.copy())
        return frame

    def predict(self, frame: pd.DataFrame) -> np.ndarray:
        return np.where((frame["speed_limit"] == 60) & (frame["hour_cos"] > 0), 1, 3)


def test_importance_shuffles_one_original_column_at_a_time_and_the_hour_as_one(cleaned):
    sample = cleaned.frame.head(400).reset_index(drop=True)
    model = LateOrFast(sample)
    sample[TARGET] = model.predict(sample)
    importance = measure_importance(model, model, sample, repeats=3)
    by_key = {entry.key: entry for entry in importance.features}
    assert importance.score_before == 0.6667  # "serious" never appears, so it scores 0
    assert by_key["month"].mean == by_key["month"].spread == 0
    assert by_key["hour"].mean > 0.1 and by_key["speed_limit"].mean > 0.1
    assert importance.features[-1].key == "month"
    assert (importance.sample_size, importance.repeats) == (400, 3)

    shuffled = model.seen[1:]
    assert len(shuffled) == 9
    for frame in shuffled:
        assert set(zip(frame["hour_sin"], frame["hour_cos"], strict=True)) <= model.real_hours
        changed = {name for name in FEATURES if not frame[name].equals(sample[name])}
        assert changed in ({"hour_sin", "hour_cos"}, {"speed_limit"}, {"month"})
        for name in changed:
            assert sorted(frame[name]) == sorted(sample[name])
    # Every repeat is a new shuffle.
    assert len({tuple(frame[["hour_sin", "speed_limit", "month"]].to_numpy().ravel()) for frame in shuffled}) == 9


def test_importance_is_measured_on_2025(results):
    # The sample is all of 2025 here, so the score before shuffling is the score of the forest.
    importance = results.classifier.importance
    assert (importance.year, importance.sample_size) == (2025, results.data_quality.rows_kept["2025"])
    assert importance.score_before == results.classifier.models.random_forest.macro_f1


def test_importance_covers_every_original_feature(results):
    keys = {entry.key for entry in results.classifier.importance.features}
    assert keys == {"hour", *FEATURES} - {"hour_sin", "hour_cos"}
    assert keys == {feature.key for feature in results.classifier.features}


# Patterns


def test_patterns_are_plain_counts(results, cleaned):
    frame, patterns = cleaned.frame, results.patterns
    assert patterns.years == [2021, 2022, 2023, 2024, 2025]
    columns = {
        "hour": "hour", "month": "month", "light": "light_conditions", "weather": "weather_conditions",
        "severity": TARGET,
    }
    for key, column in columns.items():
        pattern = getattr(patterns, key)
        counted = {entry.code: entry.count for entry in pattern.counts if entry.count}
        assert counted == frame[column].value_counts().to_dict()
        assert pattern.no_value == frame[column].isna().sum()
        assert sum(entry.count for entry in pattern.counts) + pattern.no_value == len(frame)
    assert patterns.weather.no_value > 0
    assert f"{patterns.weather.no_value:,} records have no value" in patterns.weather.plain


def test_patterns_use_the_official_labels(results):
    def labels(pattern):
        return {entry.code: entry.label for entry in pattern.counts}

    patterns = results.patterns
    assert labels(patterns.severity) == {1: "Fatal", 2: "Serious", 3: "Slight"}
    assert labels(patterns.light) == {
        1: "Daylight", 4: "Darkness - lights lit", 5: "Darkness - lights unlit", 6: "Darkness - no lighting",
        7: "Darkness - lighting unknown",
    }
    assert labels(patterns.weather) == {
        1: "Fine no high winds", 2: "Raining no high winds", 3: "Snowing no high winds", 4: "Fine + high winds",
        5: "Raining + high winds", 6: "Snowing + high winds", 7: "Fog or mist", 8: "Other",
    }
    assert list(labels(patterns.hour)) == list(range(24)) and labels(patterns.hour)[17] == "17:00 to 17:59"
    assert list(labels(patterns.month)) == list(range(1, 13)) and labels(patterns.month)[1] == "January"


def test_a_code_without_an_official_label_is_still_counted(cleaned):
    frame = cleaned.frame.copy()
    frame.loc[:4, "weather_conditions"] = 12
    entry = count_patterns(frame, cleaned.quality).weather.counts[-1]
    assert (entry.code, entry.label, entry.count) == (12, "Code 12, not in the data guide", 5)


def test_the_severity_pattern_says_that_the_recording_changed(results, cleaned):
    change = describe_recording(cleaned.quality)
    assert change and change in results.patterns.severity.plain
    assert "add the years together" in results.patterns.severity.plain
    assert change not in results.patterns.weather.plain


# Texts


@pytest.mark.parametrize(("macro_f1", "is_weak"), [(0.2, True), (0.4999, True), (0.5, False), (0.8, False)])
def test_the_verdict_comes_from_the_score(macro_f1, is_weak):
    text = describe_verdict(comparison(macro_f1, 0.3, 0.2))
    assert text.startswith("The main model in this study is weak.") == is_weak


def test_both_scores_are_explained():
    text = describe_comparison(comparison(0.45, 0.40, 0.29))
    assert (
        "It is high only when a method finds most collisions of each severity and is usually right when it names one."
    ) in text
    assert (
        "balanced accuracy, is the share of collisions that a method finds, averaged over the three severities. "
        "Always giving one answer scores 0.333."
    ) in text


def test_the_score_of_one_fixed_answer_comes_from_the_number_of_severities(monkeypatch):
    monkeypatch.setattr(evaluate, "SEVERITIES", (1, 2, 3, 4))
    assert "Always giving one answer scores 0.250." in describe_comparison(comparison(0.45, 0.40, 0.29))


def comparison(forest: float, regression: float, majority: float, balanced=(0.5, 0.4, 0.3333)):
    def scores(macro_f1: float, balanced_accuracy: float):
        return SimpleNamespace(macro_f1=macro_f1, balanced_accuracy=balanced_accuracy)

    return SimpleNamespace(
        random_forest=scores(forest, balanced[0]),
        logistic_regression=scores(regression, balanced[1]),
        majority_class=scores(majority, balanced[2]),
    )


def test_text_when_the_forest_beats_both():
    text = describe_comparison(comparison(0.45, 0.40, 0.29))
    assert "0.450" in text and "better than both" in text and "0.400" in text and "0.290" in text
    assert "small" not in text and "simpler method" not in text and "gets more" not in text


def test_text_when_the_forest_beats_both_by_little():
    assert "The gap to logistic regression is small." in describe_comparison(comparison(0.41, 0.40, 0.29))


def test_text_when_the_forest_beats_one():
    text = describe_comparison(comparison(0.40, 0.42, 0.29))
    assert "better than always answering" in text and "not better than logistic regression (0.420)" in text
    assert "A simpler method does at least as well." in text


@pytest.mark.parametrize("regression", [0.30, 0.2801, 0.28])
def test_text_when_the_forest_beats_none(regression):
    # The same three decimals are a tie, and a tie is not better.
    text = describe_comparison(comparison(0.2804, regression, 0.29))
    assert "not better than either" in text
    assert "A simpler method does at least as well." in text


def test_text_when_the_second_score_disagrees():
    text = describe_comparison(comparison(0.45, 0.40, 0.29, balanced=(0.50, 0.55, 0.3333)))
    assert "better than both" in text
    assert "The forest gets 0.500. Logistic regression gets more: 0.550." in text


@pytest.mark.parametrize(
    ("matrix", "expected", "not_expected"),
    [
        (
            [[60, 30, 10], [300, 500, 200], [600, 900, 7400]],
            ["60 of the 100", "60%", "only 6.2%"],
            ["fairly well", "cannot"],
        ),
        (
            [[80, 10, 10], [5, 900, 95], [5, 100, 8800]],
            ["80 of the 100", "80%", "89%", "fairly well"],
            ["only", "cannot"],
        ),
        ([[0, 40, 60], [0, 500, 500], [0, 900, 8000]], ["never", "none of the 100"], ["0%", "cannot"]),
        ([[0, 40, 60], [9, 500, 491], [0, 900, 8000]], ["0 of the 100", "0%"], ["fairly well", "cannot"]),
    ],
    ids=["poor", "good", "never answers fatal", "always wrong on fatal"],
)
def test_text_on_fatal_collisions(matrix, expected, not_expected):
    recorded = [code for code, row in enumerate(matrix, 1) for _ in range(sum(row))]
    answers = [code for row in matrix for code, count in enumerate(row, 1) for _ in range(count)]
    text = describe_fatal(score_model("random_forest", "Forest", Answers(answers), None, np.array(recorded)))
    assert [part for part in expected if part not in text] == []
    assert [part for part in not_expected if part in text] == []


def test_text_when_one_fixed_answer_is_right_more_often():
    def scores(matrix):
        return SimpleNamespace(confusion_matrix=matrix)

    always_slight = scores([[0, 0, 5], [0, 0, 20], [0, 0, 75]])
    behind = SimpleNamespace(random_forest=scores([[3, 1, 1], [5, 10, 5], [10, 20, 45]]), majority_class=always_slight)
    text = describe_share_right(behind)
    assert "right for 58% of the collisions" in text and "was right more often (75%)" in text
    assert "that is useless here, because it finds no fatal or serious collision" in text
    ahead = SimpleNamespace(random_forest=scores([[3, 1, 1], [5, 10, 5], [2, 3, 70]]), majority_class=always_slight)
    text = describe_share_right(ahead)
    assert "right for 83% of the collisions" in text and "more often" not in text


@pytest.mark.parametrize(
    ("with_blanks", "expected"),
    [
        (0.47, "goes up from 0.450 to 0.470"), (0.43, "goes down from 0.450 to 0.430"),
        (0.4548, "goes up a little, from 0.450 to 0.455"), (0.4452, "goes down a little, from 0.450 to 0.445"),
        (0.4502, "stays at 0.450"),
    ],
)
def test_text_on_blank_details(with_blanks, expected):
    text = describe_blanks(0.45, with_blanks, 0.873, 0.751)
    assert expected in text
    assert "87% of the collisions with a blank detail were slight, against 75% of the others" in text
    assert "So a blank is a clue" in text


def test_text_when_blanks_say_nothing_about_severity():
    assert "So a blank is a clue" not in describe_blanks(0.45, 0.45, 0.756, 0.751)


def test_the_finding_on_blanks_is_a_limitation(results):
    assert results.classifier.blanks_kept.plain in results.classifier.limitations


def recording(first: float, last: float, if_injury_based: float, if_not: float) -> dict:
    return {
        "injury_based_share_per_year": {"2021": first, "2024": 0.5875, "2025": last},
        "serious_share_per_year": {
            "all": {"2021": 0.2105, "2024": 0.2335, "2025": 0.2481},
            "injury_based": {"2021": if_injury_based, "2025": if_injury_based + 0.02},
            "other": {"2021": if_not, "2025": if_not + 0.02},
        },
    }


def test_a_change_in_how_severity_is_recorded_is_named(cleaned):
    quality = cleaned.quality | recording(0.4963, 0.8653, if_injury_based=0.25, if_not=0.18)
    text = describe_recording(quality)
    assert "for 50% of the collisions in 2021 and for 87% in 2025" in text
    assert "Such records are called serious more often." in text
    [note] = [note for note in quality_notes(quality) if text in note]
    assert "In between, the second way was used for 59% in 2024." in note
    assert note.count("50%") == note.count("87%") == 1
    assert "In each year 25% to 27% of these records were serious, against 18% to 20% of the others." in note
    assert "from 21% in 2021 to 25% in 2025" in note
    assert "does not have to mean that collisions became worse" in note


def test_the_years_between_are_named_and_no_year_twice(cleaned):
    quality = cleaned.quality | recording(0.4963, 0.8653, if_injury_based=0.25, if_not=0.18)
    quality["injury_based_share_per_year"] = {"2021": 0.4963, "2022": 0.5258, "2024": 0.5875, "2025": 0.8653}
    [note] = [note for note in quality_notes(quality) if "injuries" in note]
    assert "In between, the second way was used for 53% in 2022 and 59% in 2024." in note
    quality["injury_based_share_per_year"] = {"2021": 0.4963, "2025": 0.8653}
    [note] = [note for note in quality_notes(quality) if "injuries" in note]
    assert "In between" not in note


def test_records_that_are_not_called_serious_more_often_are_not_blamed(cleaned):
    text = describe_recording(cleaned.quality | recording(0.4963, 0.8653, if_injury_based=0.18, if_not=0.18))
    assert "87%" in text and "more often" not in text


@pytest.mark.parametrize("quality", [recording(0.50, 0.52, 0.25, 0.18), {"injury_based_share_per_year": {}}])
def test_nothing_is_said_when_the_recording_did_not_change(cleaned, quality):
    assert describe_recording(cleaned.quality | quality) == ""
    assert not [note for note in quality_notes(cleaned.quality | quality) if "severity" in note]


def test_the_change_in_recording_is_a_limitation(results, cleaned):
    change = describe_recording(cleaned.quality)
    [limitation] = [text for text in results.classifier.limitations if change in text]
    assert "The models learned from 2021 to 2023" in limitation


def test_the_2025_holdout_is_named_in_every_place(results):
    assert TEMPORAL_HOLDOUT_NOTE == "The forest settings were chosen on 2024. 2025 was held out for the final evaluation."
    assert TEMPORAL_HOLDOUT_NOTE in results.classifier.limitations
    assert "2025 was held out for the final evaluation" in (REPO_ROOT / "data" / "README.md").read_text(encoding="utf-8")
    assert "2025 test year is not used to choose its settings" in " ".join(train_classifier.__doc__.split())


def test_text_on_importance():
    def entry(label, mean, spread):
        return SimpleNamespace(label=label, mean=mean, spread=spread)

    clear = [entry("Speed limit", 0.05, 0.001), entry("Hour of the day", 0.02, 0.001), entry("Month", 0.0001, 0.002)]
    text = describe_importance(clear)
    assert "speed limit" in text and "hour of the day" in text and "0.050" in text and "month" not in text
    assert "No single detail" in describe_importance([entry("Month", 0.0001, 0.002), entry("Weather", -0.01, 0.001)])


def test_an_uneven_share_of_missing_values_is_named(cleaned):
    junction = {"2021": 0.0204, "2022": 0.0171, "2023": 0.023, "2024": 0.0694, "2025": 0.0801}
    crossing = {"2021": 0.026, "2022": 0.029, "2023": 0.07, "2024": 0.04, "2025": 0.067}
    steady = dict.fromkeys(junction, 0.07)
    quality = cleaned.quality | {
        "missing_share_per_year": {"junction_detail": junction, "pedestrian_crossing": crossing, "road_type": steady}
    }
    assert [note for note in quality_notes(quality) if "missing" in note] == [
        "Type of junction is missing more often in some years than in others: 2.0% in 2021, 1.7% in 2022, "
        "2.3% in 2023, 6.9% in 2024 and 8.0% in 2025.",
        "Pedestrian crossing nearby is missing more often in some years than in others: 2.6% in 2021, 2.9% in 2022, "
        "7.0% in 2023, 4.0% in 2024 and 6.7% in 2025.",
    ]


def test_the_share_of_collisions_with_a_blank_is_named(cleaned):
    quality = cleaned.quality | {"any_missing_share_per_year": {"2021": 0.0712, "2024": 0.12, "2025": 0.157}}
    expected = "Collisions with at least one blank detail: 7.1% in 2021, 12% in 2024 and 16% in 2025."
    assert expected in quality_notes(quality)


def all_texts(value) -> Iterator[str]:
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict | list):
        for part in value.values() if isinstance(value, dict) else value:
            yield from all_texts(part)


def assert_words_are_fine(results: MlResults) -> None:
    assert results.study_label == "UK road-collision study. Not about harassment or personal safety."
    # Two sentences are fixed word for word, and the schema checks them.
    fixed = (results.study_label, UNUSUAL_MEANING)
    text = " ".join(part for part in all_texts(results.model_dump()) if part not in fixed)
    assert find(BANNED_PHRASES, text) == []
    assert not [word for word in ("danger", "predict", "Peshawar", "nan%") if word in text]
    assert "what the police recorded after a collision" in results.classifier.plain_summary


# The results file


def test_the_result_survives_being_saved(results):
    assert MlResults.model_validate_json(results.model_dump_json()) == results
    assert results.generated_on == TODAY
    assert_words_are_fine(results)


def test_the_summary_uses_the_numbers_of_the_result(results):
    classifier = results.classifier
    assert classifier.plain_summary.startswith(describe_verdict(classifier.models))
    assert "collisions in Great Britain" in classifier.plain_summary and "UK" not in classifier.plain_summary
    assert describe_comparison(classifier.models) in classifier.plain_summary
    assert describe_share_right(classifier.models) in classifier.plain_summary
    assert describe_fatal(classifier.models.random_forest) in classifier.plain_summary


def test_run_downloads_cleans_trains_and_writes_the_file(cleaned, tmp_path, monkeypatch):
    steps = []
    monkeypatch.setattr(evaluate, "download", lambda raw_dir: steps.append(("download", raw_dir)))
    monkeypatch.setattr(evaluate, "load_clean", lambda raw_dir: steps.append(("clean", raw_dir)) or cleaned)
    monkeypatch.setattr(evaluate, "GRID", SMALL_GRID)
    monkeypatch.setattr(evaluate, "save_casualty_summary", lambda data_dir: steps.append(("casualties", data_dir)))
    evaluate.run(tmp_path / "data", tmp_path / "models")
    raw_dir = tmp_path / "data" / "raw"
    assert steps == [("download", raw_dir), ("clean", raw_dir), ("casualties", tmp_path / "data")]
    saved = MlResults.model_validate_json((tmp_path / "data" / RESULTS_FILE).read_bytes())
    assert saved.dataset.collisions == len(cleaned.frame)
    assert sorted(file.name for file in (tmp_path / "data" / "processed").iterdir()) == [
        "collision_explorer.parquet", "ml_results.json"
    ]
    assert sorted(file.name for file in (tmp_path / "models").iterdir()) == [
        "isolation_forest.joblib", "leeds_kmeans.joblib", "severity_classifier.joblib"
    ]


def test_make_ml_runs_the_study():
    makefile = (REPO_ROOT / "Makefile").read_text()
    assert "\nml:\n" in makefile and "-m backend.ml.evaluate" in makefile


def test_the_committed_results_are_valid():
    file = REPO_ROOT / "data" / RESULTS_FILE
    committed = MlResults.model_validate_json(file.read_bytes())
    assert_words_are_fine(committed)
    assert len(committed.classifier.tuning.candidates) == len(GRID)
    assert committed.dataset.collisions == sum(committed.data_quality.rows_kept.values())
    # Anyone may read this file, so it must not name a folder on the computer that made it.
    assert str(Path.home()) not in file.read_text()


# Endpoint


@pytest.fixture
def results_file(settings, tmp_path) -> Path:
    settings.data_dir = tmp_path / "data"
    file = settings.data_dir / RESULTS_FILE
    file.parent.mkdir(parents=True)
    return file


def test_the_endpoint_serves_the_file(results_file, results, client):
    results_file.write_text(results.model_dump_json())
    response = client.get("/api/models/metrics")
    assert response.status_code == 200
    assert response.json() == json.loads(results.model_dump_json())
    assert response.json()["study_label"] == STUDY_LABEL


@pytest.mark.parametrize(
    "content",
    [None, b"", b"{", b"\xff\xfe", b"[]", b"{}", b'{"study_label": "Something else"}'],
    ids=["no file", "empty", "cut short", "not text", "a list", "no fields", "another file"],
)
def test_a_missing_or_broken_file_gives_a_clear_message(results_file, client, caplog, content):
    if content is not None:
        results_file.write_bytes(content)
    response = client.get("/api/models/metrics")
    assert response.status_code == 503
    assert response.json() == {
        "detail": {
            "code": "results_missing",
            "message": "We cannot show the results of the UK road-collision study right now. "
            "The rest of SheRoute works as usual.",
        }
    }
    # The person who runs the app sees what to do.
    assert "make ml" in caplog.text


@pytest.mark.parametrize(
    "change",
    [
        lambda file: file["classifier"]["models"]["random_forest"].update(macro_f1=None),
        lambda file: file["classifier"]["models"]["random_forest"].update(macro_f1=float("nan")),
        lambda file: file["classifier"]["models"].pop("majority_class"),
        lambda file: file.update(study_label="Road study"),
        lambda file: file.update(made_by="someone"),
    ],
    ids=["no score", "a score that is not a number", "no baseline", "another label", "a field that is not known"],
)
def test_a_file_with_one_wrong_value_is_not_served(results_file, results, client, change):
    file = json.loads(results.model_dump_json())
    change(file)
    results_file.write_text(json.dumps(file))
    assert client.get("/api/models/metrics").status_code == 503


def test_a_file_that_cannot_be_opened_gives_the_same_answer(results_file, client):
    results_file.mkdir()
    assert client.get("/api/models/metrics").json()["detail"]["code"] == "results_missing"


def test_the_endpoint_does_not_load_the_study_or_its_libraries(results_file, results):
    results_file.write_text(results.model_dump_json())
    program = """
import sys
from pathlib import Path
from types import SimpleNamespace
from fastapi import FastAPI
from fastapi.testclient import TestClient
from backend.api import models

app = FastAPI()
app.state.settings = SimpleNamespace(data_dir=Path(sys.argv[1]))
app.include_router(models.router)
assert TestClient(app).get("/api/models/metrics").status_code == 200
print(sorted({"sklearn", "pandas", "scipy", "joblib", "backend.ml"} & set(sys.modules)))
"""
    folder = results_file.parents[1]
    done = subprocess.run([sys.executable, "-c", program, folder], cwd=REPO_ROOT, capture_output=True, text=True)
    assert (done.returncode, done.stdout, done.stderr) == (0, "[]\n", "")


# The study stays apart from everything about Peshawar


def imported_modules(source: str, package: str) -> set[str]:
    """Every module that the source names in an import, also inside a function. `package` is where the file lives."""
    found = set()
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Import):
            found |= {alias.name for alias in node.names}
        elif isinstance(node, ast.ImportFrom):
            parents = package.split(".")[: len(package.split(".")) - node.level + 1] if node.level else []
            base = ".".join([*parents, *filter(None, [node.module])])
            found |= {base, *(f"{base}.{alias.name}" for alias in node.names)}
        elif isinstance(node, ast.Call) and node.args and isinstance(node.args[0], ast.Constant):
            # import_module("...") and __import__("...")
            name = node.func.attr if isinstance(node.func, ast.Attribute) else getattr(node.func, "id", "")
            if name in ("import_module", "__import__"):
                found.add(str(node.args[0].value))
    return found


def uses_the_study(source: str, package: str) -> bool:
    return any(f"{name}.".startswith("backend.ml.") for name in imported_modules(source, package))


def test_the_app_imports_nothing_from_the_study():
    backend = REPO_ROOT / "backend"
    files = [
        file for file in sorted(backend.rglob("*.py")) if file.relative_to(backend).parts[0] not in ("ml", "tests")
    ]
    names = {file.relative_to(backend).as_posix() for file in files}
    # The models endpoint is on the list too: it needs only the schema.
    assert {"main.py", "services/rate_limit.py", "geo/area.py", "api/errors.py", "api/models.py"} <= names
    guilty = [
        file.relative_to(backend).as_posix()
        for file in files
        if uses_the_study(file.read_text(encoding="utf-8"), ".".join(file.relative_to(REPO_ROOT).parent.parts))
    ]
    assert guilty == []


@pytest.mark.parametrize(
    "source",
    [
        "import backend.ml", "import backend.ml.clean as c", "from backend.ml import clean", "from backend import ml",
        "from backend.ml.clean import FEATURES", "from ..ml import clean", "from .. import ml",
        "def f():\n    from backend.ml import clean", "import importlib\nimportlib.import_module('backend.ml.clean')",
        "__import__('backend.ml')",
    ],
)
def test_the_import_check_finds_every_form(source):
    assert uses_the_study(source, "backend.services")


@pytest.mark.parametrize(
    "source",
    [
        "# import backend.ml", "'backend.ml.clean'", "import backend.mlx", "from backend.schemas.ml import MlResults",
        "from backend.schemas import ml", "from . import ml", "import json",
    ],
)
def test_the_import_check_ignores_everything_else(source):
    assert not uses_the_study(source, "backend.services")
