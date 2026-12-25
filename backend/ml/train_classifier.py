"""Trains the severity models of the UK road-collision study.

UK road-collision study. Not about Peshawar and not about harassment.

The models learn from 2021 to 2023, and 2024 chooses the settings of the forest. Only `split_by_year`
touches 2025 in this file. `backend/ml/evaluate.py` scores the finished models on it.

The study was run more than once. After the first 2025 scores, only the wording and the data-quality counts were
changed, not a setting, a feature or a model.
"""

from collections.abc import Sequence
from itertools import product
from typing import Any, NamedTuple

import numpy as np
import pandas as pd
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import f1_score
from sklearn.preprocessing import OneHotEncoder

from backend.ml.clean import DRIFT_CHECK_YEAR, FEATURES, FINAL_TEST_YEAR, KNOWN_CODE_YEARS, TARGET

TRAIN_YEARS = KNOWN_CODE_YEARS
TUNE_YEAR = DRIFT_CHECK_YEAR
TEST_YEAR = FINAL_TEST_YEAR

SEVERITIES = (1, 2, 3)  # fatal, serious, slight
SEED = 42
CORES = 4

# Smaller forests come first, because a tie goes to the first one.
GRID: tuple[dict[str, Any], ...] = tuple(
    {"max_depth": depth, "n_estimators": trees, "max_features": share}
    for depth, trees, share in product((8, 16, None), (100, 300), ("sqrt", 0.3))
)
FIXED_SETTINGS = {"class_weight": "balanced_subsample", "min_samples_leaf": 20, "random_state": SEED}

HOUR = ("hour_sin", "hour_cos")
# These stay numbers. Every other feature is a category and becomes one column per value.
NUMBERS = (*HOUR, "number_of_vehicles")


class YearSets(NamedTuple):
    train: pd.DataFrame
    tune: pd.DataFrame
    test: pd.DataFrame


class TrainedModels(NamedTuple):
    encoder: "Encoder"
    random_forest: RandomForestClassifier
    logistic_regression: LogisticRegression
    majority_class: DummyClassifier
    tuning: list[dict[str, Any]]  # every entry of the grid with its macro-F1 on 2024
    chosen: dict[str, Any]
    encoder_with_blanks: "Encoder"
    forest_with_blanks: RandomForestClassifier


def split_by_year(frame: pd.DataFrame) -> YearSets:
    years = frame["collision_year"]
    return YearSets(frame[years.isin(TRAIN_YEARS)], frame[years == TUNE_YEAR], frame[years == TEST_YEAR])


class Encoder:
    """Turns cleaned rows into the table of numbers that every model reads.

    A missing value becomes the most common value of the training years, so that a blank is not a clue.
    With `keep_blanks`, a missing value is a category of its own.
    """

    def __init__(self, train_frame: pd.DataFrame, keep_blanks: bool):
        used = [name for name in FEATURES if name in train_frame]
        # Each original feature and the columns that hold it. The hour is one feature in two columns.
        self.inputs = {"hour": HOUR} | {name: (name,) for name in used if name not in HOUR}
        self.numbers = [name for name in used if name in NUMBERS]
        self.categories = [name for name in used if name not in NUMBERS]

        self.most_common: dict[str, float] = {}
        for columns in self.inputs.values():
            counts = train_frame.groupby(list(columns)).size()  # leaves out rows with a missing value
            self.most_common |= dict(zip(columns, np.atleast_1d(counts.idxmax()), strict=True))
        self.blank_numbers = [name for name in self.numbers if keep_blanks and train_frame[name].isna().any()]
        self.keep_blanks = keep_blanks
        self.one_hot = OneHotEncoder(handle_unknown="ignore", sparse_output=False, dtype=np.float32)
        self.one_hot.fit(self._category_values(train_frame))

    def transform(self, frame: pd.DataFrame) -> np.ndarray:
        numbers = frame[self.numbers].fillna(self.most_common)
        blanks = frame[self.blank_numbers].isna()
        return np.hstack([numbers, blanks, self.one_hot.transform(self._category_values(frame))], dtype=np.float32)

    def _category_values(self, frame: pd.DataFrame) -> pd.DataFrame:
        values = frame[self.categories]
        return values if self.keep_blanks else values.fillna(self.most_common)


def encoder(train_frame: pd.DataFrame, keep_blanks: bool = False) -> Encoder:
    """An encoder that has learned from these rows. It takes rows from the training years only."""
    if not train_frame["collision_year"].isin(TRAIN_YEARS).all():
        raise ValueError(f"The encoder may only learn from {TRAIN_YEARS[0]}-{TRAIN_YEARS[-1]}.")
    return Encoder(train_frame, keep_blanks)


def train_models(
    train: pd.DataFrame, tune: pd.DataFrame, grid: Sequence[dict[str, Any]] = GRID, cores: int = CORES
) -> TrainedModels:
    """Train every model on `train`. `tune` only decides which entry of the grid the forest keeps."""
    severity = train[TARGET].to_numpy()
    main = encoder(train)
    inputs, tune_inputs = main.transform(train), main.transform(tune)

    best, chosen, tuning = None, {}, []
    for settings in grid:
        forest = _fit_forest(settings, inputs, severity, cores)
        score = round(macro_f1(tune[TARGET], forest.predict(tune_inputs)), 4)
        if best is None or score > max(entry["macro_f1"] for entry in tuning):
            best, chosen = forest, settings
        tuning.append({**settings, "macro_f1": score})

    with_blanks = encoder(train, keep_blanks=True)
    return TrainedModels(
        encoder=main,
        random_forest=best,
        logistic_regression=LogisticRegression(class_weight="balanced", max_iter=2000).fit(inputs, severity),
        majority_class=DummyClassifier(strategy="most_frequent").fit(inputs, severity),
        tuning=tuning,
        chosen=chosen,
        encoder_with_blanks=with_blanks,
        forest_with_blanks=_fit_forest(chosen, with_blanks.transform(train), severity, cores),
    )


def _fit_forest(
    settings: dict[str, Any], inputs: np.ndarray, severity: np.ndarray, cores: int
) -> RandomForestClassifier:
    forest = RandomForestClassifier(**settings, **FIXED_SETTINGS, n_jobs=cores).fit(inputs, severity)
    # Several cores add up the trees in a changing order, and that can tip a close answer.
    # On one core the answers are the same in every run.
    return forest.set_params(n_jobs=1)


def macro_f1(recorded: Sequence[int], answers: Sequence[int]) -> float:
    """The average F1 of fatal, serious and slight. Each counts the same, however rare it is."""
    return float(f1_score(recorded, answers, labels=SEVERITIES, average="macro", zero_division=0))
