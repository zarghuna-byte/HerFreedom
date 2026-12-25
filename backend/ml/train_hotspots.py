"""Sorts the collisions of one city into groups with K-Means, and checks how much the groups say.

UK road-collision study. Not about Peshawar and not about harassment.

The groups come from 2021 to 2024. 2025 is used only in `check_nearby`, after every choice is made.
"""

from collections.abc import Sequence
from itertools import combinations

import numpy as np
import pandas as pd
from sklearn.cluster import KMeans
from sklearn.metrics import adjusted_rand_score, silhouette_score

from backend.ml.clean import TARGET
from backend.ml.train_classifier import SEED, TEST_YEAR, TRAIN_YEARS, TUNE_YEAR
from backend.schemas.ml import (
    CollisionGroup,
    GroupChoice,
    GroupCountScore,
    Hotspots,
    NearbyCheck,
    RandomPoints,
    SeverityCount,
    Stability,
)

LEEDS = "E08000035"  # local_authority_ons_district
FIT_YEARS = (*TRAIN_YEARS, TUNE_YEAR)
CHECK_YEAR = TEST_YEAR
# Metres on the British National Grid, so a distance needs no conversion.
PLACE = ["location_easting_osgr", "location_northing_osgr"]

GROUP_COUNTS = range(4, 21)
STARTS = 100  # K-Means keeps the best of this many random starts
SEEDS = tuple(range(SEED, SEED + 5))
NEAR_M = 500
DRAWS = 100

DECIMALS = 4
CLOSE_SCORE = 0.01  # another number of groups does almost as well when its score is this close
CLEAR_SILHOUETTE = 0.5  # below this, the groups run into each other
CLEAR_DRAWS = 5  # a clear winner wins all but this many of the draws


def find_groups(frame: pd.DataFrame) -> Hotspots:
    leeds = frame[frame["local_authority_ons_district"] == LEEDS]
    rows = leeds[leeds["collision_year"].isin(FIT_YEARS)]
    places = rows[PLACE].to_numpy()

    scores = {
        count: round(float(silhouette_score(places, fit_groups(places, count, SEED).labels_)), DECIMALS)
        for count in GROUP_COUNTS
    }
    chosen = max(scores, key=scores.__getitem__)  # the first of equal scores, so the one with fewer groups
    models = [fit_groups(places, chosen, seed) for seed in SEEDS]

    groups = describe_groups(rows, models[0].labels_)
    later = leeds.loc[leeds["collision_year"] == CHECK_YEAR, PLACE].to_numpy()
    nearby = check_nearby(places, later, models[0].cluster_centers_)
    radii = [group.radius_m / 1000 for group in groups]
    severe = [group.severity[0].share for group in groups]
    return Hotspots(
        method="K-Means on the easting and northing of each collision, in metres",
        area="Leeds, England",
        area_code=LEEDS,
        years=list(FIT_YEARS),
        collisions=len(rows),
        choice=GroupChoice(
            scores=[GroupCountScore(groups=count, silhouette=score) for count, score in scores.items()],
            chosen=chosen,
            at_edge=_at_edge(chosen),
            collisions_scored=len(places),
            plain=describe_choice(scores, chosen, len(places)),
        ),
        stability=compare_starts([model.labels_ for model in models]),
        nearby_check=nearby,
        groups=groups,
        radius_note="The half of a group's collisions that are nearest to the centre are within this distance. "
        "The centre and the distance are rounded to about 100 metres.",
        # Checked in the raw files (`collision_injury_based`). Leeds: 2% before April 2021, 89% in April, then nearly
        # all. Great Britain: 50% in 2021, 59% in 2024 and 87% in 2025. A chi-square test over the 13 groups gives
        # p = 0.04, so a real difference between them is hardly shown.
        severity_note="Fatal and serious are counted together, because a small number could point to one collision. "
        "Since April 2021, police in Leeds have entered the injuries so that the severity follows from them. Many "
        "other forces changed later. This way calls more collisions serious, so do not compare these shares with the "
        f"whole country. Also do not use them to rank parts of Leeds. They go from {min(severe):.1%} to "
        f"{max(severe):.1%}, but the smallest group has only {min(group.collisions for group in groups):,} collisions, "
        "and chance alone can move such a share by several points.",
        plain_summary=" ".join([
            f"K-Means is a method that sorts points on a map into groups. It sorted {len(rows):,} collisions in Leeds "
            f"from {FIT_YEARS[0]} to {FIT_YEARS[-1]} into {chosen} groups. Each centre is the middle of a large area "
            "of collisions, not a spot. To take in half of a group, a circle around its centre has to reach "
            f"{min(radii):.1f} to {max(radii):.1f} km.",
            nearby.plain,
            "K-Means always finds groups, even when the collisions have no real groups. A road with more traffic has "
            "more collisions, so a large group does not mean a high risk.",
        ]),
        limitations=[
            "The files do not say how many people used each road, so the groups show where collisions were recorded. "
            "They do not show how risky a place is.",
            "K-Means looks only at straight distances on a map. It does not know about roads, rivers or borders.",
            "The files hold only collisions that the police recorded and in which someone was hurt.",
            # This is about the history of the study. Correct it if a setting changes.
            "The groups were made more than once. First trials on 2021 to 2024 led to more random starts, 100 in place "
            "of 10. No setting was changed after the first look at 2025.",
        ],
    )


def fit_groups(places: np.ndarray, count: int, seed: int) -> KMeans:
    return KMeans(count, n_init=STARTS, random_state=seed).fit(places)


def compare_starts(answers: Sequence[np.ndarray]) -> Stability:
    """How well the groups of every pair of random starts agree."""
    agreement = [adjusted_rand_score(one, other) for one, other in combinations(answers, 2)]
    mean = round(float(np.mean(agreement)), DECIMALS)
    return Stability(
        seeds=list(SEEDS),
        mean_adjusted_rand=mean,
        lowest_adjusted_rand=round(float(min(agreement)), DECIMALS),
        plain=describe_stability(mean, len(answers)),
    )


def describe_groups(rows: pd.DataFrame, labels: np.ndarray) -> list[CollisionGroup]:
    """The groups with their size, the most collisions first. The centre is the mean place of a group."""
    found = []
    for label in np.unique(labels):
        group = rows[labels == label]
        away = np.linalg.norm(group[PLACE] - group[PLACE].mean(), axis=1)
        slight = int((group[TARGET] == 3).sum())
        found.append({
            "latitude": round(float(group["latitude"].mean()), 3),
            "longitude": round(float(group["longitude"].mean()), 3),
            "radius_m": int(round(float(np.median(away)), -2)),
            "collisions": len(group),
            "severity": [
                SeverityCount(label=name, count=count, share=round(count / len(group), DECIMALS))
                for name, count in (("Fatal or serious", len(group) - slight), ("Slight", slight))
            ],
        })
    found.sort(key=lambda group: (-group["collisions"], group["latitude"], group["longitude"]))
    return [CollisionGroup(number=number, **group) for number, group in enumerate(found, 1)]


# The check on 2025


def check_nearby(earlier: np.ndarray, later: np.ndarray, centres: np.ndarray) -> NearbyCheck:
    share, shares = share_near(later, centres, NEAR_M), random_shares(earlier, later, len(centres))
    as_good = int((shares >= share).sum())
    return NearbyCheck(
        year=CHECK_YEAR,
        collisions=len(later),
        distance_m=NEAR_M,
        share=round(share, DECIMALS),
        random_points=RandomPoints(
            draws=len(shares),
            points=len(centres),
            mean_share=round(float(shares.mean()), DECIMALS),
            spread=round(float(shares.std()), DECIMALS),
            lowest_share=round(float(shares.min()), DECIMALS),
            highest_share=round(float(shares.max()), DECIMALS),
            draws_at_least_as_good=as_good,
        ),
        plain=describe_nearby(share, float(shares.mean()), len(centres), len(later), as_good),
    )


def share_near(places: np.ndarray, centres: np.ndarray, distance: float) -> float:
    """The share of the places with a centre no further away than `distance`."""
    nearest = np.linalg.norm(places[:, None] - centres[None], axis=2).min(axis=1)
    return float((nearest <= distance).mean())


def random_shares(earlier: np.ndarray, later: np.ndarray, count: int) -> np.ndarray:
    """The same share for every draw, with `count` different earlier collisions in place of the centres."""
    random = np.random.default_rng(SEED)
    return np.array([
        share_near(later, earlier[random.choice(len(earlier), count, replace=False)], NEAR_M) for _ in range(DRAWS)
    ])


# Texts


def describe_choice(scores: dict[int, float], chosen: int, collisions: int) -> str:
    best = scores[chosen]
    text = (
        f"Every number of groups from {min(scores)} to {max(scores)} was tried on all {collisions:,} collisions. "
        f"{chosen} groups had the best silhouette score: {best:.2f}. A score near 1 means that the groups are clearly "
        "apart, and a score near 0 means that they touch."
    )
    if best < CLEAR_SILHOUETTE:
        text += " So these groups run into each other, and the borders between them are not real lines."
    others = [str(count) for count, score in scores.items() if count != chosen and best - score <= CLOSE_SCORE]
    if others:
        text += (
            f" Other numbers do almost as well ({', '.join(others)}), so {chosen} is a choice and not a fact about "
            "the city."
        )
    if _at_edge(chosen):
        text += " The best number is at the edge of the range that was tried, so a number outside it could do better."
    return text


def describe_stability(mean: float, starts: int) -> str:
    result = "almost the same" if mean >= 0.9 else "mostly the same" if mean >= 0.7 else "different"
    return (
        f"K-Means starts from random points. With {starts} different starts the groups were {result}: they agree with "
        f"a score of {mean:.2f}, where 1 means the same groups and 0 means no more than luck."
    )


def describe_nearby(share: float, random_mean: float, count: int, collisions: int, as_good: int) -> str:
    """Says plainly who wins: the centres, or earlier collisions picked at random."""
    text = (
        f"{share:.1%} of the {collisions:,} collisions in {CHECK_YEAR} were within {NEAR_M} m of a centre. To compare, "
        f"{count} earlier collisions were picked at random in place of the centres, {DRAWS} times. On average "
        f"{random_mean:.1%} were within {NEAR_M} m of those, and {as_good} of the {DRAWS} random picks did at least as "
        "well as the centres. "
    )
    gap = round(share, 3) - round(random_mean, 3)  # as shown
    if not gap:
        return text + "So the centres did as well as the average random pick."
    text += f"So the centres did {'better' if gap > 0 else 'worse'} than the average random pick"
    is_clear = as_good <= CLEAR_DRAWS if gap > 0 else as_good >= DRAWS - CLEAR_DRAWS
    text += "." if is_clear else ", but not by a clear margin."
    if gap < 0:
        # Checked for Leeds with 13 groups: 13 random picks land in about 7 or 8 of them, mostly in the large ones. With
        # one random collision from every group in place of the centres, the share is as low as with the centres.
        text += (
            " K-Means puts one centre in every part of the city, also in the quiet parts. Collisions picked at random "
            "come mostly from the busy parts."
        )
    return text


def _at_edge(chosen: int) -> bool:
    return chosen in (GROUP_COUNTS[0], GROUP_COUNTS[-1])
