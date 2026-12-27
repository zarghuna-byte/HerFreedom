"""The saved results of the UK road-collision study.

`make ml` writes them and the API reads them, so this file must import nothing from the study itself.
"""

from datetime import date
from pathlib import Path
from typing import Annotated, Literal, get_args

from pydantic import BaseModel, ConfigDict, Field

from backend.schemas.common import Evidence

StudyLabel = Literal["UK road-collision study. Not about Peshawar and not about harassment."]
[STUDY_LABEL] = get_args(StudyLabel)
# Inside the data folder.
RESULTS_FILE = Path("processed") / "ml_results.json"

UnusualMeaning = Literal["Unusual means rare in the records. It does not mean dangerous."]
[UNUSUAL_MEANING] = get_args(UnusualMeaning)

PerYear = dict[str, int]  # {"2021": 101070, ...}
# A smaller number for one part of a city could point to a single collision.
CountInArea = Annotated[int, Field(ge=10)]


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
    rows_invalid_coordinates_removed: PerYear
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


class GroupCountScore(StudyModel):
    groups: int
    silhouette: float  # from -1 to 1


class GroupChoice(StudyModel):
    """How many groups K-Means should make. The best silhouette wins, and a tie goes to fewer groups."""

    scores: list[GroupCountScore]
    chosen: int
    at_edge: bool  # the best number is the lowest or the highest that was tried
    collisions_scored: int
    plain: str


class Stability(StudyModel):
    """The same groups from other random starts, compared in pairs. 1 means equal, 0 means no more than luck."""

    seeds: list[int]  # the groups shown come from the first one
    mean_adjusted_rand: float
    lowest_adjusted_rand: float
    plain: str


class RandomPoints(StudyModel):
    """The baseline of the check: earlier collisions picked at random stand in for the centres."""

    draws: int
    points: int  # in each draw, as many as there are groups
    mean_share: float
    spread: float  # standard deviation over the draws
    lowest_share: float
    highest_share: float
    draws_at_least_as_good: int  # draws with the same share as the centres, or a higher one


class NearbyCheck(StudyModel):
    """How many collisions of a later year were close to a centre. No other part of the section uses that year."""

    year: int
    collisions: int
    distance_m: int
    share: float
    random_points: RandomPoints
    plain: str


class SeverityCount(StudyModel):
    label: str
    count: CountInArea
    share: float


class CollisionGroup(StudyModel):
    number: int  # 1 is the group with the most collisions
    latitude: float  # of the centre
    longitude: float
    radius_m: int  # `radius_note` says how it was computed
    collisions: CountInArea
    severity: list[SeverityCount]


class Hotspots(StudyModel):
    """Groups of collisions in one city. A centre is the middle of a large area, not a spot."""

    method: str
    area: str
    area_code: str
    years: list[int]
    collisions: int
    choice: GroupChoice
    stability: Stability
    nearby_check: NearbyCheck
    groups: list[CollisionGroup]
    radius_note: str
    severity_note: str
    plain_summary: str
    limitations: list[str]


class CountShare(StudyModel):
    """How common something is among the unusual records and among all records."""

    flagged: int
    flagged_share: float
    all_records: int
    all_share: float


class Condition(CountShare):
    key: str
    code: int  # in the files. For the number of vehicles, 4 means 4 or more.
    detail: str
    value: str
    times: float  # flagged_share divided by all_share


class RepeatCheck(StudyModel):
    seeds: list[int]  # the results shown come from the first one
    mean_overlap: float  # share of the unusual records that two starts have in common
    plain: str


class MissingDetails(StudyModel):
    """What the form does not say. It is reported apart, because it is not a condition on the road."""

    blank: CountShare  # records with at least one blank detail
    unclear: CountShare  # records with at least one "other" or "unknown" answer
    blanks_kept: CountShare  # a side check: `blank` when a blank may make a record unusual
    plain: str


class Anomalies(StudyModel):
    meaning: UnusualMeaning  # shown wherever these results are shown
    method: str
    years: list[int]
    records: int
    flagged: int
    contamination: float  # the share of records to flag. It is a setting.
    conditions: list[Condition]  # the condition that stands out most comes first
    minimum_flagged: int  # a condition with fewer flagged records is not listed
    minimum_times: float
    repeat_check: RepeatCheck
    missing: MissingDetails
    plain_summary: str
    limitations: list[str]


class MlResults(StudyModel):
    study_label: StudyLabel  # shown wherever a result is shown
    generated_on: date
    dataset: Dataset
    data_quality: DataQuality
    patterns: Patterns
    classifier: Classifier
    hotspots: Hotspots
    anomalies: Anomalies


class CollisionRecord(StudyModel):
    """A public STATS19 row for map exploration. It contains no personal information."""

    collision_index: str
    collision_year: int
    latitude: float
    longitude: float
    local_authority_ons_district: str | None
    collision_severity: int
    hour: float | None
    month: float | None
    speed_limit: float | None
    light_conditions: float | None
    weather_conditions: float | None
    road_surface_conditions: float | None
    urban_or_rural_area: float | None
    number_of_vehicles: float | None
    is_anomaly: bool
    hotspot_cluster: int | None


class CollisionExplorer(StudyModel):
    total: int
    years: list[int]
    year: int | None
    anomalies_only: bool
    cluster: int | None
    records: list[CollisionRecord]
    note: str


class SeverityPredictionRequest(StudyModel):
    """Contextual details available before an outcome is known."""

    features: dict[str, int | float | None]


class SeverityPrediction(StudyModel):
    predicted_code: int
    predicted_label: str
    probabilities: dict[str, float]
    note: str
