"""Looks for unusual collision records with an Isolation Forest, and shows which conditions are common among them.

UK road-collision study. Not about Peshawar and not about harassment.

This part describes the records and tests nothing on later ones, so it reads every year. It never reads the severity.
The main result fills blanks with the most common value first, so that a blank does not make a record unusual.
"""

from collections.abc import Mapping, Sequence
from itertools import combinations

import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest

from backend.ml.clean import FLAGS
from backend.ml.train_classifier import SEED, Encoder
from backend.schemas.ml import UNUSUAL_MEANING, Anomalies, Condition, CountShare, MissingDetails, RepeatCheck

CONTAMINATION = 0.01
TREES = 300
SEEDS = tuple(range(SEED, SEED + 5))
# Both must hold in every start before a condition is listed.
MIN_FLAGGED = 100
MIN_TIMES = 2

DECIMALS = 4
MANY_VEHICLES = 4  # this many vehicles or more count as one condition

# The official labels in the data guide. See data/README.md. backend/ml/evaluate.py has those of the patterns.
LABELS: dict[str, dict[int, str]] = {
    "number_of_vehicles": {1: "1", 2: "2", 3: "3", MANY_VEHICLES: f"{MANY_VEHICLES} or more"},
    "day_of_week": {
        1: "Sunday", 2: "Monday", 3: "Tuesday", 4: "Wednesday", 5: "Thursday", 6: "Friday", 7: "Saturday",
    },
    "speed_limit": {limit: f"{limit} mph" for limit in range(20, 71, 10)},
    "first_road_class": {1: "Motorway", 2: "A(M)", 3: "A", 4: "B", 5: "C", 6: "Unclassified"},
    "road_type": {
        1: "Roundabout",
        2: "One way street",
        3: "Dual carriageway",
        6: "Single carriageway",
        7: "Slip road",
        12: "One way street/Slip road",
    },
    "junction_detail": {
        0: "Not at junction or within 20 metres",
        13: "T or staggered junction",
        16: "Crossroads",
        17: "Junction with more than four arms (not roundabout)",
        18: "Using private drive or entrance",
        19: "Other junction",
    },
    "pedestrian_crossing": {
        0: "No physical crossing facility within 50m",
        11: "Human crossing control by school crossing patrol",
        12: "Human crossing control by other authorised person",
        13: "Zebra crossing",
        14: "Pedestrian light crossing (pelican or puffin or toucan or similar)",
        15: "Pedestrian phase at traffic signal",
        16: "Footbridge or subway",
        17: "Central refuge - no other controls",
    },
    "road_surface_conditions": {
        1: "Dry",
        2: "Wet or damp",
        3: "Snow",
        4: "Frost or ice",
        5: "Flood over 3cm. deep",
        6: "Oil or diesel",
        7: "Mud",
    },
    "urban_or_rural_area": {1: "Urban", 2: "Rural"},
    **dict.fromkeys(FLAGS, {0: "No", 1: "Yes"}),
}
# "Other" and "unknown" answers. They do not say what the road was like, so they are never listed as a condition.
UNCLEAR_CODES = {"light_conditions": 7, "weather_conditions": 8, "junction_detail": 19}


def find_unusual(
    frame: pd.DataFrame,
    encoder: Encoder,
    encoder_with_blanks: Encoder,
    feature_labels: Mapping[str, str],
    value_labels: Mapping[str, Mapping[int, str]],
) -> Anomalies:
    """`value_labels` holds the labels of the features that LABELS leaves out."""
    keys = list(encoder.inputs)
    inputs = encoder.transform(frame)
    starts = [flag_records(inputs, seed) for seed in SEEDS]
    flagged = starts[0]
    listed = [compare_conditions(frame, start, keys, feature_labels, value_labels) for start in starts]
    in_every_start = set.intersection(*({(entry.key, entry.code) for entry in entries} for entries in listed))
    conditions = [entry for entry in listed[0] if (entry.key, entry.code) in in_every_start]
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
        limitations=[
            "A record is often unusual because several details come together. One condition alone is usually not "
            "enough.",
            "A condition on this list is more common among the unusual records than among all records. That does not "
            "show why a collision happened or how badly anyone was hurt. The method did not read the severity.",
            "The files hold only collisions that the police recorded and in which someone was hurt. A condition that "
            "is rare in these records is not always rare on the roads.",
            # This is about the history of the study. Correct it if a setting changes.
            "Several settings were tried on these same records. The number of trees, the way blanks are treated and "
            "the two limits for the list of conditions were chosen after seeing those results.",
        ],
    )


def flag_records(inputs: np.ndarray, seed: int) -> np.ndarray:
    """True for the records that are easiest to tell apart from the others."""
    # One core. Several cores add up the trees in a changing order, and that can tip a record at the limit.
    forest = IsolationForest(n_estimators=TREES, contamination=CONTAMINATION, random_state=seed, n_jobs=1)
    return forest.fit_predict(inputs) == -1


def compare_conditions(
    frame: pd.DataFrame,
    flagged: np.ndarray,
    keys: Sequence[str],
    feature_labels: Mapping[str, str],
    value_labels: Mapping[str, Mapping[int, str]],
) -> list[Condition]:
    """The conditions that are over-represented among the flagged records, the strongest first.

    A blank is no condition, and neither is an "other" or "unknown" answer.
    """
    labels = LABELS | dict(value_labels)
    found = []
    for key in keys:
        values = frame[key].clip(upper=MANY_VEHICLES) if key == "number_of_vehicles" else frame[key]
        counts = values.value_counts()
        for code, count in values[flagged].value_counts().items():
            times = (count / flagged.sum()) / (counts[code] / len(frame))
            if count < MIN_FLAGGED or times < MIN_TIMES or code == UNCLEAR_CODES.get(key):
                continue
            found.append((times, Condition(
                **count_share((values == code).to_numpy(), flagged).model_dump(),
                key=key,
                code=int(code),
                detail=feature_labels[key],
                value=labels[key].get(int(code), f"Code {int(code)}, not in the data guide"),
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
    named = []
    for entry in conditions[:3]:
        name = entry.detail if entry.value == "Yes" else f"{entry.detail}: {entry.value}"
        named.append(f"{name} ({entry.flagged_share:.1%} of the unusual records, {entry.all_share:.1%} of all)")
    return f"These conditions stand out most among the unusual records. {'; '.join(named)}."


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
