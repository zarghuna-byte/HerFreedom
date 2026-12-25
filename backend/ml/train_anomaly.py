"""Looks for unusual collision records with an Isolation Forest, and shows which conditions are common among them.

UK road-collision study. Not about Peshawar and not about harassment.

This part describes the records and tests nothing on later ones, so it reads every year. It never reads the severity.
The main result fills blanks with the most common value first, so that a blank does not make a record unusual.
"""

from collections.abc import Sequence
from itertools import combinations

import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest

from backend.ml.labels import FEATURE_LABELS, MANY_VEHICLES, VALUE_LABELS
from backend.ml.train_classifier import SEED, Encoder
from backend.schemas.ml import UNUSUAL_MEANING, Anomalies, Condition, CountShare, MissingDetails, RepeatCheck

CONTAMINATION = 0.01
TREES = 300
SEEDS = tuple(range(SEED, SEED + 5))
# Both must hold in every start before a condition is listed.
MIN_FLAGGED = 100
MIN_TIMES = 2

DECIMALS = 4

# "Other" and "unknown" answers. They do not say what the road was like, so they are never listed as a condition.
UNCLEAR_CODES = {"light_conditions": 7, "weather_conditions": 8, "junction_detail": 19}


def find_unusual(frame: pd.DataFrame, encoder: Encoder, encoder_with_blanks: Encoder) -> Anomalies:
    keys = list(encoder.inputs)
    inputs = encoder.transform(frame)
    starts = [flag_records(inputs, seed) for seed in SEEDS]
    flagged = starts[0]
    found = [
        {(entry.key, entry.code): entry for entry in compare_conditions(frame, start, keys)} for start in starts
    ]
    conditions, too_rare, unsteady = [], [], []
    for name, entry in found[0].items():
        is_common_enough = all(name in entries for entries in found)
        if is_common_enough and all(entries[name].flagged >= MIN_FLAGGED for entries in found):
            conditions.append(entry)
            continue
        if is_common_enough:
            too_rare.append(entry)
        if entry.flagged >= MIN_FLAGGED:
            unsteady.append(entry)
    overlap = [(one & other).sum() / one.sum() for one, other in combinations(starts, 2)]
    repeat_check = RepeatCheck(
        seeds=list(SEEDS),
        mean_overlap=round(float(np.mean(overlap)), DECIMALS),
        plain=f"The method uses chance, so it was repeated with {len(SEEDS)} different starts. On average, two starts "
        f"had {np.mean(overlap):.0%} of their unusual records in common. Only conditions that stand out in every start "
        "are listed.",
    )

    has_blank = frame[keys].isna().any(axis=1).to_numpy()
    blank = count_share(has_blank, flagged)
    unclear = count_share(has_unclear_answer(frame, keys), flagged)
    blanks_kept = count_share(has_blank, flag_records(encoder_with_blanks.transform(frame), SEED))
    years = sorted(int(year) for year in frame["collision_year"].unique())
    return Anomalies(
        meaning=UNUSUAL_MEANING,
        method="Isolation Forest on the same details that the severity models read. It uses every year, because it "
        "describes the records and is not tested on later ones.",
        years=years,
        records=len(frame),
        flagged=int(flagged.sum()),
        contamination=CONTAMINATION,
        conditions=conditions,
        minimum_flagged=MIN_FLAGGED,
        minimum_times=MIN_TIMES,
        repeat_check=repeat_check,
        missing=MissingDetails(
            blank=blank, unclear=unclear, blanks_kept=blanks_kept, plain=describe_missing(blank, unclear, blanks_kept)
        ),
        plain_summary=" ".join([
            "An Isolation Forest is a method that looks for records that differ from most others. It read "
            f"{len(frame):,} collision records from {years[0]} to {years[-1]} and marked {flagged.sum():,} of them as "
            f"unusual. That is about {CONTAMINATION:.0%}, and this share is a setting, not a finding.",
            describe_conditions(conditions),
            "Blank details are filled in first, so a blank does not make a record unusual.",
        ]),
        limitations=list(filter(None, [
            "A record is often unusual because several details come together. One condition alone is usually not "
            "enough.",
            "A condition on this list is more common among the unusual records than among all records. That does not "
            "show why a collision happened or how badly anyone was hurt. The method did not read the severity.",
            "The files hold only collisions that the police recorded and in which someone was hurt. A condition that "
            "is rare in these records is not always rare on the roads.",
            describe_common(conditions),
            describe_limits(too_rare, unsteady),
            # This is about the history of the study. Correct it if a setting changes.
            "Several settings were tried on these same records. The number of trees, the way blanks are treated and "
            f"the two limits for the list (at least {MIN_FLAGGED} unusual records, and at least {MIN_TIMES} times as "
            "common) were chosen after seeing those results.",
        ])),
    )


def flag_records(inputs: np.ndarray, seed: int) -> np.ndarray:
    """True for the records that are easiest to tell apart from the others."""
    # One core. Several cores add up the trees in a changing order, and that can tip a record at the limit.
    forest = IsolationForest(n_estimators=TREES, contamination=CONTAMINATION, random_state=seed, n_jobs=1)
    return forest.fit_predict(inputs) == -1


def compare_conditions(frame: pd.DataFrame, flagged: np.ndarray, keys: Sequence[str]) -> list[Condition]:
    """The conditions that are over-represented among the flagged records, the strongest first.

    A blank is no condition, and neither is an "other" or "unknown" answer. MIN_FLAGGED is not checked here.
    """
    found = []
    for key in keys:
        values = frame[key].clip(upper=MANY_VEHICLES) if key == "number_of_vehicles" else frame[key]
        counts = values.value_counts()
        for code, count in values[flagged].value_counts().items():
            times = (count / flagged.sum()) / (counts[code] / len(frame))
            if times < MIN_TIMES or code == UNCLEAR_CODES.get(key):
                continue
            found.append((times, Condition(
                **count_share((values == code).to_numpy(), flagged).model_dump(),
                key=key,
                code=int(code),
                detail=FEATURE_LABELS[key],
                value=VALUE_LABELS[key].get(int(code), f"Code {int(code)}, not in the data guide"),
                times=round(times, 1),
            )))
    found.sort(key=lambda entry: (-entry[0], entry[1].key, entry[1].code))
    return [condition for _, condition in found]


def has_unclear_answer(frame: pd.DataFrame, keys: Sequence[str]) -> np.ndarray:
    return np.any([frame[key] == code for key, code in UNCLEAR_CODES.items() if key in keys], axis=0)


def count_share(has_it: np.ndarray, flagged: np.ndarray) -> CountShare:
    among_flagged, among_all = int((has_it & flagged).sum()), int(has_it.sum())
    return CountShare(
        flagged=among_flagged,
        flagged_share=round(among_flagged / int(flagged.sum()), DECIMALS),
        all_records=among_all,
        all_share=round(among_all / len(flagged), DECIMALS),
    )


# Texts


def describe_conditions(conditions: Sequence[Condition]) -> str:
    """Names up to three conditions, with both shares."""
    if not conditions:
        return "No condition stands out clearly among the unusual records."
    named = "; ".join(
        f"{_name(entry)} ({entry.flagged_share:.1%} of the unusual records, {entry.all_share:.1%} of all)"
        for entry in conditions[:3]
    )
    return (
        f"The method uses chance, so it was repeated with {len(SEEDS)} different starts. A condition is listed only "
        f"when, in every one of them, at least {MIN_FLAGGED} unusual records have it and it is at least {MIN_TIMES} "
        f"times as common among the unusual records as among all records. These conditions stand out most. {named}."
    )


def describe_common(conditions: Sequence[Condition]) -> str | None:
    """Says that a listed condition does not have to be rare, with the most common one as the example."""
    if not conditions:
        return None
    entry = max(conditions, key=lambda entry: entry.all_share)
    return (
        f"A condition on this list can be common by itself. For example, {entry.all_share:.1%} of all records have "
        f"this one: {_name(entry)}."
    )


def describe_limits(too_rare: Sequence[Condition], unsteady: Sequence[Condition]) -> str:
    """Says which conditions can be missing from the list.

    `too_rare` are common enough in every start, but have fewer than MIN_FLAGGED records in at least one.
    `unsteady` pass both limits in the first start, but not in every start. A condition can be in both.
    """
    text = (
        f"A condition is listed only when it passes two limits in each of the {len(SEEDS)} starts: at least "
        f"{MIN_FLAGGED} unusual records have it, and it is at least {MIN_TIMES} times as common among them as among "
        "all records. So very rare conditions can be missing."
    )
    if too_rare:
        is_one = len(too_rare) == 1
        text += (
            f" {len(too_rare)} condition{' is' if is_one else 's are'} common enough among the unusual records, but "
            f"too few records have {'it' if is_one else 'them'} in at least one start."
        )
    # The numbers are those of the first start, so an example has to have too few records there.
    examples = [f"{_name(entry)} ({_numbers(entry)})" for entry in too_rare if entry.flagged < MIN_FLAGGED]
    if examples:
        text += f" For example: {' and '.join(examples[:2])}."
    text += " A common condition can be missing too, when it misses a limit in even one start."
    if unsteady:
        entry = max(unsteady, key=lambda entry: entry.all_share)
        text += f" {_name(entry)} passes both limits in the first start ({_numbers(entry)}), but not in every start."
    return text


def _numbers(entry: Condition) -> str:
    return f"{entry.times} times as common, {entry.flagged:,} unusual records"


def _name(entry: Condition) -> str:
    return entry.detail if entry.value == "Yes" else f"{entry.detail}: {entry.value}"


def describe_missing(blank: CountShare, unclear: CountShare, blanks_kept: CountShare) -> str:
    return (
        f"{blank.flagged_share:.1%} of the unusual records have a blank detail, against {blank.all_share:.1%} of all "
        "records. A blank shows how the form was filled in, not what the road was like, so blanks are filled with the "
        "most common value first and cannot make a record unusual. If they could, "
        f"{blanks_kept.flagged_share:.1%} of the unusual records would have one. "
        f'{unclear.flagged_share:.1%} of the unusual records have an answer such as "other" or "unknown", against '
        f"{unclear.all_share:.1%} of all. Such an answer can make a record unusual, but it is not listed as a "
        "condition, because it does not say what the road was like."
    )
