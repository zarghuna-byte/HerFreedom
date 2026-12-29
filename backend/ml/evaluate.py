"""Scores the severity models on 2025, writes the plain texts and saves the results of the study.

UK road-collision study. Not about harassment or personal safety.

Every text about a result is made from the numbers of the run, so it stays true when the study runs again.
Run it with: make ml
"""

from collections.abc import Sequence
from datetime import date
from pathlib import Path
from typing import Any, Protocol

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.metrics import balanced_accuracy_score, confusion_matrix, precision_recall_fscore_support

from backend.config import REPO_ROOT
from backend.ml.casualty_analysis import save_casualty_summary
from backend.ml.clean import TARGET, load_clean
from backend.ml.download import download
from backend.ml.labels import (
    FEATURE_LABELS,
    HOUR_LABELS,
    LIGHT_LABELS,
    MONTH_LABELS,
    SEVERITY_LABELS,
    WEATHER_LABELS,
)
from backend.ml.train_anomaly import CONTAMINATION, SEEDS, TREES, find_unusual
from backend.ml.train_classifier import (
    CORES,
    FIXED_SETTINGS,
    GRID,
    SEED,
    SEVERITIES,
    TEST_YEAR,
    TRAIN_YEARS,
    TUNE_YEAR,
    TrainedModels,
    YearSets,
    macro_f1,
    split_by_year,
    train_models,
)
from backend.ml.train_hotspots import FIT_YEARS, LEEDS, PLACE, find_groups, fit_groups
from backend.schemas.common import Evidence, evidence_level
from backend.schemas.ml import (
    RESULTS_FILE,
    STUDY_LABEL,
    BlanksKept,
    Category,
    Classifier,
    ClassScore,
    DataQuality,
    Dataset,
    Feature,
    FeatureImportance,
    Importance,
    MlResults,
    ModelComparison,
    ModelScores,
    Pattern,
    PatternCount,
    Patterns,
    Tuning,
    YearSet,
)

MODELS_DIR = REPO_ROOT / "models"
DECIMALS = 4  # in the saved file, so that tiny differences between computers do not show

IMPORTANCE_SAMPLE = 20_000
IMPORTANCE_REPEATS = 10
SMALL_GAP = 0.02  # a smaller lead is called small
SMALL_CHANGE = 0.01  # a smaller change is called "a little"
CLUE_GAP = 0.02  # blanks are called a clue when the share of slight collisions differs by more than this
MISSING_JUMP = 0.03  # a gap between years in the missing share that the data quality notes name
RECORDING_JUMP = 0.1  # the same for the way severity is recorded
RELIABLE_F1 = 0.5

# This is about the history of the study, not about its numbers. Correct it if a model, feature or setting changes.
TEMPORAL_HOLDOUT_NOTE = "The forest settings were chosen on 2024. 2025 was held out for the final evaluation."
BASELINE_NAMES = {
    "logistic_regression": "logistic regression",
    "majority_class": "always answering the most common severity",
}


class Model(Protocol):
    def predict(self, inputs: Any) -> np.ndarray: ...


class InputEncoder(Protocol):
    inputs: dict[str, tuple[str, ...]]

    def transform(self, frame: pd.DataFrame) -> Any: ...


def run(data_dir: Path = REPO_ROOT / "data", models_dir: Path = MODELS_DIR) -> None:
    """The whole study: get the files, clean them, train, score and save."""
    raw_dir = data_dir / "raw"
    download(raw_dir=raw_dir)
    frame, quality = load_clean(raw_dir)
    results, models = build_results(frame, quality, date.today(), GRID)

    models_dir.mkdir(parents=True, exist_ok=True)
    save_artifact(models._asdict(), models_dir / "severity_classifier.joblib")
    # Persist the fitted unsupervised estimators and their inputs too. The API loads these files;
    # it never fits a model while serving a page.
    anomaly = IsolationForest(
        n_estimators=TREES, contamination=CONTAMINATION, random_state=SEEDS[0], n_jobs=1
    ).fit(models.encoder.transform(frame))
    save_artifact({"encoder": models.encoder, "model": anomaly}, models_dir / "isolation_forest.joblib")
    leeds_fit = frame[
        frame["local_authority_ons_district"].eq(LEEDS) & frame["collision_year"].isin(FIT_YEARS)
    ]
    group_model = fit_groups(leeds_fit[PLACE].to_numpy(), results.hotspots.choice.chosen, SEEDS[0])
    save_artifact(group_model, models_dir / "leeds_kmeans.joblib")

    # Small, read-only explorer table. It contains historical records and model-derived labels,
    # never personal fields, and supports map/year/anomaly filtering without loading raw CSVs.
    explored = frame[[
        "collision_index", "collision_year", "latitude", "longitude", "local_authority_ons_district",
        "collision_severity", "hour", "month", "speed_limit", "light_conditions", "weather_conditions",
        "road_surface_conditions", "urban_or_rural_area", "number_of_vehicles",
    ]].copy()
    explored["is_anomaly"] = anomaly.predict(models.encoder.transform(frame)) == -1
    explored["hotspot_cluster"] = pd.Series(pd.NA, index=explored.index, dtype="Int16")
    leeds_indices = leeds_fit.index
    cluster_summary = leeds_fit.assign(_cluster=group_model.labels_).groupby("_cluster").agg(
        collisions=("collision_index", "size"), latitude=("latitude", "mean"), longitude=("longitude", "mean")
    )
    order = sorted(
        cluster_summary.index,
        key=lambda label: (
            -int(cluster_summary.loc[label, "collisions"]),
            float(cluster_summary.loc[label, "latitude"]),
            float(cluster_summary.loc[label, "longitude"]),
        ),
    )
    ranked = {int(label): number for number, label in enumerate(order, 1)}
    explored.loc[leeds_indices, "hotspot_cluster"] = [ranked[int(label)] for label in group_model.labels_]
    explorer_file = data_dir / "processed" / "collision_explorer.parquet"
    explorer_file.parent.mkdir(parents=True, exist_ok=True)
    explorer_part = explorer_file.with_name(explorer_file.name + ".part")
    explored.to_parquet(explorer_part, index=False, compression="zstd")
    explorer_part.replace(explorer_file)
    save_casualty_summary(data_dir)
    file = data_dir / RESULTS_FILE
    file.parent.mkdir(parents=True, exist_ok=True)
    # Written under another name first, so the app never reads half a file.
    part = file.with_name(file.name + ".part")
    part.write_text(results.model_dump_json(indent=2) + "\n", encoding="utf-8")
    part.replace(file)
    print(results.classifier.plain_summary)


def save_artifact(value: Any, file: Path) -> None:
    """Replace model artifacts atomically, so a running app never loads a partial joblib file."""
    part = file.with_name(file.name + ".part")
    try:
        joblib.dump(value, part, compress=3)
        part.replace(file)
    finally:
        part.unlink(missing_ok=True)


def build_results(
    frame: pd.DataFrame,
    quality: dict[str, Any],
    generated_on: date,
    grid: Sequence[dict[str, Any]] = GRID,
    cores: int = CORES,
) -> tuple[MlResults, TrainedModels]:
    sets = split_by_year(frame)
    models = train_models(sets.train, sets.tune, grid, cores)
    results = MlResults(
        study_label=STUDY_LABEL,
        generated_on=generated_on,
        dataset=describe_dataset(frame, quality),
        data_quality=DataQuality(**quality, notes=quality_notes(quality)),
        patterns=count_patterns(frame, quality),
        classifier=evaluate_models(sets, models, describe_recording(quality)),
        hotspots=find_groups(frame),
        anomalies=find_unusual(frame, models.encoder, models.encoder_with_blanks),
    )
    return results, models


# Scores


def evaluate_models(sets: YearSets, models: TrainedModels, recording_change: str) -> Classifier:
    """The only place that scores a model on the test year. The models are final by now."""
    inputs, recorded = models.encoder.transform(sets.test), sets.test[TARGET].to_numpy()
    comparison = ModelComparison(
        random_forest=score_model("random_forest", "Random forest", models.random_forest, inputs, recorded),
        logistic_regression=score_model(
            "logistic_regression", "Logistic regression", models.logistic_regression, inputs, recorded
        ),
        majority_class=score_model(
            "majority_class", "Always the most common severity", models.majority_class, inputs, recorded
        ),
    )
    blanks_kept = score_model(
        "random_forest_blanks_kept", "Random forest, blanks kept as a category", models.forest_with_blanks,
        models.encoder_with_blanks.transform(sets.test), recorded,
    )
    sample = sets.test.sample(min(IMPORTANCE_SAMPLE, len(sets.test)), random_state=SEED)
    has_blank = sets.train[[*models.encoder.numbers, *models.encoder.categories]].isna().any(axis=1)
    is_slight = sets.train[TARGET] == 3
    about_blanks = describe_blanks(
        comparison.random_forest.macro_f1, blanks_kept.macro_f1,
        slight_if_blank=is_slight[has_blank].mean(), slight_if_not=is_slight[~has_blank].mean(),
    )
    about_recording = (
        f"{recording_change} The models learned from {TRAIN_YEARS[0]} to {TRAIN_YEARS[-1]}, so this can also affect "
        f"their scores for {TEST_YEAR}."
    )
    return Classifier(
        question="Which severity did the police record for a collision: fatal, serious or slight?",
        classes=[Category(code=code, label=label) for code, label in SEVERITY_LABELS.items()],
        features=[Feature(key=key, label=FEATURE_LABELS[key]) for key in models.encoder.inputs],
        year_sets=[
            YearSet(use="train", years=list(TRAIN_YEARS), collisions=len(sets.train)),
            YearSet(use="tune", years=[TUNE_YEAR], collisions=len(sets.tune)),
            YearSet(use="test", years=[TEST_YEAR], collisions=len(sets.test)),
        ],
        tuning=Tuning(year=TUNE_YEAR, candidates=models.tuning, chosen=models.chosen, fixed=FIXED_SETTINGS),
        models=comparison,
        importance=measure_importance(models.encoder, models.random_forest, sample, IMPORTANCE_REPEATS),
        blanks_kept=BlanksKept(scores=blanks_kept, plain=about_blanks),
        plain_summary=" ".join([
            describe_verdict(comparison),
            f"Three methods were tested on {len(sets.test):,} collisions in Great Britain in {TEST_YEAR} that they had "
            "not seen before. Each one had to say which severity the police recorded: fatal, serious or slight.",
            describe_comparison(comparison),
            describe_share_right(comparison),
            describe_fatal(comparison.random_forest),
            "Severity is what the police recorded after a collision. "
            "These results say nothing about how risky a place or a person is.",
        ]),
        limitations=[
            "Severity is what the police recorded after a collision, and so are the details that the models read. "
            "The results describe records. They cannot tell anyone what will happen on a road.",
            "The files hold only collisions that the police recorded and in which someone was hurt.",
            "The models read a short list of details about each collision. They do not know how fast anyone was "
            "going, who wore a seat belt or how old people were, and these matter for how badly someone is hurt.",
            f"A blank detail is filled with the most common value from {TRAIN_YEARS[0]} to {TRAIN_YEARS[-1]}. "
            "That hides some real differences.",
            about_blanks,
            *([about_recording] if recording_change else []),
            TEMPORAL_HOLDOUT_NOTE,
        ],
    )


def score_model(key: str, label: str, model: Model, inputs: Any, recorded: np.ndarray) -> ModelScores:
    answers = model.predict(inputs)
    precision, recall, f1, support = precision_recall_fscore_support(
        recorded, answers, labels=SEVERITIES, average=None, zero_division=0
    )
    return ModelScores(
        key=key,
        label=label,
        macro_f1=round(macro_f1(recorded, answers), DECIMALS),
        balanced_accuracy=round(float(balanced_accuracy_score(recorded, answers)), DECIMALS),
        per_class=[
            ClassScore(
                code=code,
                label=SEVERITY_LABELS[code],
                precision=round(float(precision[row]), DECIMALS),
                recall=round(float(recall[row]), DECIMALS),
                f1=round(float(f1[row]), DECIMALS),
                support=int(support[row]),
            )
            for row, code in enumerate(SEVERITIES)
        ],
        confusion_matrix=confusion_matrix(recorded, answers, labels=SEVERITIES).tolist(),
    )


def measure_importance(encoder: InputEncoder, model: Model, sample: pd.DataFrame, repeats: int) -> Importance:
    """How much macro-F1 falls when one original feature is shuffled between the collisions.

    The shuffle comes before the one-hot encoding, so all columns of one feature move together.
    """
    recorded = sample[TARGET].to_numpy()

    def score(rows: pd.DataFrame) -> float:
        return macro_f1(recorded, model.predict(encoder.transform(rows)))

    before = score(sample)
    features = []
    for number, (key, columns) in enumerate(encoder.inputs.items()):
        random = np.random.default_rng([SEED, number])
        shuffled, original = sample.copy(), sample[list(columns)].to_numpy()
        falls = []
        for _ in range(repeats):
            shuffled[list(columns)] = random.permutation(original)  # moves whole rows
            falls.append(before - score(shuffled))
        mean, spread = round(float(np.mean(falls)), DECIMALS), round(float(np.std(falls)), DECIMALS)
        features.append(FeatureImportance(key=key, label=FEATURE_LABELS[key], mean=mean, spread=spread))
    features.sort(key=lambda feature: -feature.mean)
    return Importance(
        year=TEST_YEAR,
        sample_size=len(sample),
        repeats=repeats,
        score_before=round(before, DECIMALS),
        features=features,
        plain=describe_importance(features),
    )


# Patterns


def count_patterns(frame: pd.DataFrame, quality: dict[str, Any]) -> Patterns:
    def pattern(title: str, column: str, labels: dict[int, str]) -> Pattern:
        found = {int(code): int(count) for code, count in frame[column].value_counts().items()}
        codes = [*labels, *sorted(found.keys() - labels.keys())]
        counts = [
            PatternCount(
                code=code, label=labels.get(code, f"Code {code}, not in the data guide"), count=found.get(code, 0)
            )
            for code in codes
        ]
        known, no_value = sum(found.values()), int(frame[column].isna().sum())
        top = max(counts, key=lambda entry: entry.count)
        share = _percent(top.count / known)
        plain = f"Most often recorded: {top.label}, in {top.count:,} of {known:,} collisions ({share})."
        if no_value:
            plain += f" {no_value:,} records have no value."
        return Pattern(title=title, counts=counts, no_value=no_value, plain=plain)

    severity = pattern("Severity", TARGET, SEVERITY_LABELS)
    if change := describe_recording(quality):
        severity.plain += f" {change} These counts add the years together, so they mix both ways."
    return Patterns(
        years=sorted(int(year) for year in frame["collision_year"].unique()),
        hour=pattern("Hour of the day", "hour", HOUR_LABELS),
        month=pattern("Month", "month", MONTH_LABELS),
        light=pattern("Light", "light_conditions", LIGHT_LABELS),
        weather=pattern("Weather", "weather_conditions", WEATHER_LABELS),
        severity=severity,
        note="These are plain counts of recorded collisions. The files do not say how many people were travelling, "
        "so a high count does not mean a high risk.",
    )


# Texts


def describe_dataset(frame: pd.DataFrame, quality: dict[str, Any]) -> Dataset:
    shares = {FEATURE_LABELS[name]: share for name, share in quality["missing_share"].items()}
    filled = round(1 - sum(shares.values()) / len(shares), DECIMALS)
    worst = max(shares, key=shares.__getitem__)
    years = sorted(int(year) for year in frame["collision_year"].unique())
    return Dataset(
        name="STATS19 road safety open data",
        publisher="Department for Transport",
        url="https://www.gov.uk/government/statistical-data-sets/road-safety-open-data",
        licence="Open Government Licence v3.0",
        licence_url="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
        attribution="Contains public sector information licensed under the Open Government Licence v3.0.",
        area="Great Britain",
        years=years,
        collisions=len(frame),
        evidence=Evidence(
            source="STATS19, Department for Transport",
            collected_on=None,
            coverage=filled,
            level=evidence_level(filled),
            note=f"Collisions from {years[0]} to {years[-1]}. {_percent(filled)} of the details used here are filled "
            f"in. The one that is missing most often is {_lower(worst)} ({_percent(shares[worst])}).",
        ),
    )


def quality_notes(quality: dict[str, Any]) -> list[str]:
    """What a reader should know about the data before looking at a result."""
    read, no_place, invalid_coordinates, repeated = (
        sum(quality[key].values())
        for key in ("rows_read", "rows_without_coordinates_removed", "rows_invalid_coordinates_removed", "duplicates_removed")
    )
    notes = [
        f"{no_place + invalid_coordinates + repeated:,} of {read:,} records were left out: {no_place:,} had no "
        f"coordinates, {invalid_coordinates:,} had coordinates outside the Great Britain checks, and {repeated:,} "
        "appeared twice."
    ]
    if change := describe_recording(quality):
        serious = quality["serious_share_per_year"]
        injury_based, other = (
            f"{_percent(min(shares.values()))} to {_percent(max(shares.values()))}"
            for shares in (serious["injury_based"], serious["other"])
        )
        first, last = min(serious["all"]), max(serious["all"])
        between = dict(sorted(quality["injury_based_share_per_year"].items())[1:-1])  # `change` has the other two
        if between:
            change += f" In between, the second way was used for {_list_years(between)}."
        notes.append(
            f"{change} In each year {injury_based} of these records were serious, against {other} of the others. "
            f"The share of all collisions that were serious went from {_percent(serious['all'][first])} in {first} to "
            f"{_percent(serious['all'][last])} in {last}. That does not have to mean that collisions became worse."
        )
    notes.append(f"Collisions with at least one blank detail: {_list_years(quality['any_missing_share_per_year'])}.")
    shares_by_label = {FEATURE_LABELS[name]: shares for name, shares in quality["missing_share_per_year"].items()}
    for label, shares in shares_by_label.items():
        if max(shares.values()) - min(shares.values()) > MISSING_JUMP:
            notes.append(f"{label} is missing more often in some years than in others: {_list_years(shares)}.")
    for name, reason in quality["dropped_features"].items():
        notes.append(f"{FEATURE_LABELS[name]} is not used. {reason}")
    return notes


def describe_recording(quality: dict[str, Any]) -> str:
    """How the way of recording severity changed. Empty when it did not change much."""
    shares, serious = quality["injury_based_share_per_year"], quality["serious_share_per_year"]
    if not shares:
        return ""
    first, last = min(shares), max(shares)
    if abs(shares[last] - shares[first]) < RECORDING_JUMP:
        return ""
    text = (
        "The way the police record severity changed. They can choose a severity, or enter the injuries so that the "
        f"severity follows from them. The second way was used for {_percent(shares[first])} of the collisions in "
        f"{first} and for {_percent(shares[last])} in {last}."
    )
    if all(serious["injury_based"].get(year, 1) > share for year, share in serious["other"].items()):
        text += " Such records are called serious more often."
    return text


def describe_verdict(models: ModelComparison) -> str:
    if models.random_forest.macro_f1 < RELIABLE_F1:
        return "The main model in this study is weak. It cannot reliably tell which severity the police recorded."
    return "This model tells the three severities apart fairly well."


def describe_comparison(models: ModelComparison) -> str:
    """Compares the forest with both baselines on the scores as shown: three decimals. A tie is not better."""
    forest = models.random_forest
    baselines = {name: getattr(models, key) for key, name in BASELINE_NAMES.items()}
    scores = {name: f"{name} ({baseline.macro_f1:.3f})" for name, baseline in baselines.items()}
    beaten = [name for name, baseline in baselines.items() if _is_better(forest.macro_f1, baseline.macro_f1)]
    not_beaten = [name for name in baselines if name not in beaten]

    text = (
        "The main score, macro-F1, goes from 0 to 1. It is high only when a method finds most collisions of each "
        "severity and is usually right when it names one. "
        f"The main model, a random forest, scores {forest.macro_f1:.3f}. "
    )
    if not not_beaten:
        closest = max(baselines, key=lambda name: baselines[name].macro_f1)
        text += f"That is better than both simple methods: {_join(list(scores.values()))}."
        if forest.macro_f1 - baselines[closest].macro_f1 < SMALL_GAP:
            text += f" The gap to {closest} is small."
    elif beaten:
        text += f"That is better than {scores[beaten[0]]}, but not better than {scores[not_beaten[0]]}."
        text += " A simpler method does at least as well."
    else:
        text += f"That is not better than either simple method: {_join(list(scores.values()))}."
        text += " A simpler method does at least as well."

    text += (
        " A second score, balanced accuracy, is the share of collisions that a method finds, averaged over the three "
        f"severities. Always giving one answer scores {1 / len(SEVERITIES):.3f}. "
        f"The forest gets {forest.balanced_accuracy:.3f}."
    )
    for name, baseline in baselines.items():
        if _is_better(baseline.balanced_accuracy, forest.balanced_accuracy):
            text += f" {name[0].upper()}{name[1:]} gets more: {baseline.balanced_accuracy:.3f}."
    return text


def describe_share_right(models: ModelComparison) -> str:
    """How often the forest is right. One fixed answer can be right more often, so the text says so when it is."""

    def share_right(scores: ModelScores) -> float:
        return float(np.trace(scores.confusion_matrix) / np.sum(scores.confusion_matrix))

    forest, majority = share_right(models.random_forest), share_right(models.majority_class)
    text = f"The forest was right for {_percent(forest)} of the collisions."
    if majority > forest:
        rows = zip(SEVERITY_LABELS.values(), models.majority_class.confusion_matrix, strict=True)
        never_found = " or ".join(label.lower() for row, (label, counts) in enumerate(rows) if not counts[row])
        text += (
            f" Always answering the most common severity was right more often ({_percent(majority)}), but that is "
            f"useless here, because it finds no {never_found} collision."
        )
    return text


def describe_fatal(forest: ModelScores) -> str:
    fatal, row = forest.per_class[0], forest.confusion_matrix[0]
    found, answered = row[0], sum(line[0] for line in forest.confusion_matrix)
    if not fatal.support:
        return "No collision in the test year was fatal, so nothing can be said about finding fatal ones."
    if not answered:
        text = f'The forest never answered "fatal", so it found none of the {fatal.support:,} fatal collisions.'
    else:
        right = found / answered
        text = (
            f"The forest found {found:,} of the {fatal.support:,} fatal collisions "
            f'({_percent(found / fatal.support)}). It answered "fatal" for {answered:,} collisions, and '
            f"{'only ' if right < RELIABLE_F1 else ''}{_percent(right)} of those were fatal."
        )
    return text if fatal.f1 < RELIABLE_F1 else f"{text} So it finds fatal collisions fairly well."


def describe_importance(features: Sequence[FeatureImportance]) -> str:
    """Names up to three features whose effect is clearly larger than its own spread."""
    clear = [feature for feature in features if feature.mean > 2 * feature.spread and feature.mean > 0][:3]
    note = (
        "This shows what the model used. It does not show what causes a severe injury. Details that go together, "
        "such as the hour and the light, can each look less important than they are."
    )
    if not clear:
        return f"No single detail made a clear difference to the score. {note}"
    names = _join([_lower(feature.label) for feature in clear])
    return (
        f"The forest relied most on these details: {names}. When the values for {_lower(clear[0].label)} are mixed up "
        f"between collisions, the score falls by {clear[0].mean:.3f}. {note}"
    )


def describe_blanks(main: float, with_blanks: float, slight_if_blank: float, slight_if_not: float) -> str:
    """What happens to the score when a blank may be used as a clue."""
    years = f"{TRAIN_YEARS[0]} to {TRAIN_YEARS[-1]}"
    reason = (
        f"In {years}, {slight_if_blank:.0%} of the collisions with a blank detail were slight, against "
        f"{slight_if_not:.0%} of the others."
    )
    if abs(slight_if_blank - slight_if_not) > CLUE_GAP:
        reason += (
            " So a blank is a clue about the severity, but it shows how the form was filled in, not what happened."
        )
    change = with_blanks - main
    if f"{main:.3f}" == f"{with_blanks:.3f}":
        effect = f"When the forest may use them, the score stays at {main:.3f}."
    else:
        direction = ("up" if change > 0 else "down") + (" a little," if abs(change) < SMALL_CHANGE else "")
        effect = f"When the forest may use them, the score goes {direction} from {main:.3f} to {with_blanks:.3f}."
    return f"{reason} The main result fills in the blanks first, so it cannot use them. {effect}"


def _is_better(score: float, other: float) -> bool:
    return round(score, 3) > round(other, 3)


def _percent(share: float) -> str:
    """Whole percent, with one decimal below 10% and above 99%, so that a small part never looks like 0% or 100%."""
    return f"{share:.0%}" if 0.0995 <= share <= 0.99 or share in (0, 1) else f"{share:.1%}"


def _list_years(shares: dict[str, float]) -> str:
    return _join([f"{_percent(share)} in {year}" for year, share in shares.items()])


def _join(parts: Sequence[str]) -> str:
    return " and ".join(filter(None, [", ".join(parts[:-1]), parts[-1]]))


def _lower(label: str) -> str:
    return label[0].lower() + label[1:]


if __name__ == "__main__":
    run()
