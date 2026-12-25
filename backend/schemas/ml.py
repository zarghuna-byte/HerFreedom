"""The saved results of the UK road-collision study.

`make ml` writes them and the API reads them, so this file must import nothing from the study itself.
"""

from datetime import date
from pathlib import Path
from typing import Literal, get_args

from pydantic import BaseModel, ConfigDict

from backend.schemas.common import Evidence

StudyLabel = Literal["UK road-collision study. Not about Peshawar and not about harassment."]
[STUDY_LABEL] = get_args(StudyLabel)
# Inside the data folder.
RESULTS_FILE = Path("processed") / "ml_results.json"

PerYear = dict[str, int]  # {"2021": 101070, ...}


class StudyModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Dataset(StudyModel):
    name: str
    publisher: str
    url: str
    licence: str
    licence_url: str
    attribution: str
    area: str
    years: list[int]
    collisions: int
    evidence: Evidence


class DataQuality(StudyModel):
    """The report of the cleaning step, and what stands out in it. Shares go from 0 to 1."""

    rows_read: PerYear
    duplicates_removed: PerYear
    rows_without_coordinates_removed: PerYear
    rows_kept: PerYear
    rows_without_district: PerYear
    missing_share: dict[str, float]
    missing_share_per_year: dict[str, dict[str, float]]
    any_missing_share_per_year: dict[str, float]  # collisions with at least one missing value
    # Collisions whose severity follows from the injuries that the police entered. In the others they chose it.
    injury_based_share_per_year: dict[str, float]
    serious_share_per_year: dict[Literal["all", "injury_based", "other"], dict[str, float]]
    codes_per_year: dict[str, dict[str, PerYear]]
    dropped_features: dict[str, str]
    unseen_2024_codes: dict[str, int]
    unseen_2025_codes: dict[str, int]
    unseen_vehicle_and_casualty_codes: dict[str, PerYear]
    notes: list[str]


class Category(StudyModel):
    """A number in the files and its meaning in the official data guide."""

    code: int
    label: str


class Feature(StudyModel):
    key: str
    label: str


class YearSet(StudyModel):
    use: Literal["train", "tune", "test"]
    years: list[int]
    collisions: int


class ForestSettings(StudyModel):
    max_depth: int | None  # None means no limit
    n_estimators: int
    max_features: float | Literal["sqrt"]


class TuningScore(ForestSettings):
    macro_f1: float


class Tuning(StudyModel):
    year: int
    candidates: list[TuningScore]
    chosen: ForestSettings
    fixed: dict[str, str | int]  # the same for every candidate


class ClassScore(Category):
    precision: float
    recall: float
    f1: float
    support: int  # collisions that the police recorded with this severity


class ModelScores(StudyModel):
    key: str
    label: str
    macro_f1: float
    balanced_accuracy: float
    per_class: list[ClassScore]
    # One row per recorded severity and one column per answer, both in the order of `per_class`.
    confusion_matrix: list[list[int]]


class ModelComparison(StudyModel):
    """The baselines always stand beside the forest."""

    random_forest: ModelScores
    logistic_regression: ModelScores
    majority_class: ModelScores


class FeatureImportance(Feature):
    mean: float  # how much macro-F1 falls when this feature is shuffled
    spread: float  # standard deviation over the repeats


class Importance(StudyModel):
    year: int
    sample_size: int
    repeats: int
    score_before: float  # macro-F1 on the sample before anything is shuffled
    features: list[FeatureImportance]
    plain: str


class BlanksKept(StudyModel):
    """A side check: the same forest when a missing value is its own category. Never the main result."""

    scores: ModelScores
    plain: str


class Classifier(StudyModel):
    question: str
    classes: list[Category]
    features: list[Feature]
    year_sets: list[YearSet]
    tuning: Tuning
    models: ModelComparison
    importance: Importance
    blanks_kept: BlanksKept
    plain_summary: str
    limitations: list[str]


class PatternCount(Category):
    count: int


class Pattern(StudyModel):
    title: str
    counts: list[PatternCount]
    no_value: int
    plain: str


class Patterns(StudyModel):
    years: list[int]
    hour: Pattern
    month: Pattern
    light: Pattern
    weather: Pattern
    severity: Pattern
    note: str


class MlResults(StudyModel):
    study_label: StudyLabel  # shown wherever a result is shown
    generated_on: date
    dataset: Dataset
    data_quality: DataQuality
    patterns: Patterns
    classifier: Classifier
    # Not built yet. Collision clusters and unusual records each get a typed, required section here.
    hotspots: None = None
    anomalies: None = None
