"""Puts route options in order by what the user said matters to her, and shows how.

There is no safety score. For each thing that she chose, an option gets the gap to the best option of this
comparison. The gaps, times her weights, give the order. Every number is in the reply, so that she can check it.
What is not known is left out for every option, so it never helps or harms one of them.
"""

from collections.abc import Callable
from typing import NamedTuple

from backend.schemas.routes import Priorities, RankedOption, Ranking, RankingFactor

FACTORS = ("time", "collisions", "infrastructure", "community")
LABELS = {
    "time": "Travel time",
    "collisions": "Past road collisions",
    "infrastructure": "Mapped infrastructure",
    "community": "Verified community reports",
}
WEIGHT_WORDS = {0: "not used", 1: "matters a little", 2: "matters", 3: "matters most"}

# Smaller differences than these can be chance or rounding, so they count as equal.
LEAST_TIME = 0.03
LEAST_COLLISIONS = 3
LEAST_SHARE = 0.05
# Added below the line, so that 2 records against 1 do not count as "twice as many".
STEADY_COLLISIONS = 10
STEADY_REPORTS = 3
# With fewer verified reports in the whole area, a difference says more about who reports than about a street.
LEAST_VERIFIED_REPORTS = 30
CLOSE_CALL = 0.03

METHOD = (
    "For each thing you gave a weight, every route gets the gap between it and the route that leads on it: 0 leads, and "
    "1 is the most that counts. The gap times your weight, divided by the sum of the weights, gives its points. The "
    "route with the fewest points comes first. Points only put these routes in order. They are not a safety score."
)


class Facts(NamedTuple):
    """What is known about one option. None means not known."""

    seconds: float
    collisions: int | None
    fatal_or_serious: int | None
    infrastructure: float  # the share of the length, 0 to 1, where the map documents it
    verified_reports: int


def over_best(values: list[float], steady: float, least: float) -> list[float]:
    """The gap to the lowest value, as a share of it."""
    best = min(values)
    return [0.0 if value - best < least else min(1.0, (value - best) / (best + steady)) for value in values]


def time_gaps(facts: list[Facts]) -> list[float]:
    best = min(fact.seconds for fact in facts)
    return over_best([fact.seconds for fact in facts], 0, LEAST_TIME * best)


def collision_gaps(facts: list[Facts]) -> list[float]:
    """Half from all records, and half from the fatal and serious ones."""
    everything = over_best([fact.collisions or 0 for fact in facts], STEADY_COLLISIONS, LEAST_COLLISIONS)
    severe = over_best([fact.fatal_or_serious or 0 for fact in facts], STEADY_COLLISIONS, LEAST_COLLISIONS)
    return [(one + other) / 2 for one, other in zip(everything, severe)]


def infrastructure_gaps(facts: list[Facts]) -> list[float]:
    best = max(fact.infrastructure for fact in facts)
    return [0.0 if best - fact.infrastructure < LEAST_SHARE else best - fact.infrastructure for fact in facts]


def report_gaps(facts: list[Facts]) -> list[float]:
    return over_best([fact.verified_reports for fact in facts], STEADY_REPORTS, 1)


GAPS: dict[str, Callable[[list[Facts]], list[float]]] = {
    "time": time_gaps, "collisions": collision_gaps, "infrastructure": infrastructure_gaps, "community": report_gaps,
}


def counted(number: int, one: str, many: str) -> str:
    return f"{number} {one if number == 1 else many}"


def in_words(factor: str, fact: Facts, mode: str) -> str:
    if factor == "time":
        return f"about {max(1, round(fact.seconds / 60))} min"
    if factor == "collisions":
        return (
            "not known" if fact.collisions is None
            else f"{counted(fact.collisions, 'record', 'records')} within 50 m, {fact.fatal_or_serious} fatal or serious"
        )
    if factor == "infrastructure":
        what = "has a mapped walkway" if mode == "walk" else "is near a mapped hospital, clinic, police station or stop"
        return f"{fact.infrastructure:.0%} {what}"
    return f"{counted(fact.verified_reports, 'verified report', 'verified reports')} in the areas it crosses"


def why_not_used(factor: str, facts: list[Facts], verified_in_area: int) -> str | None:
    """Why this factor cannot be compared, or None when it can."""
    if factor == "collisions" and any(fact.collisions is None for fact in facts):
        return "The historical collision records are not available on this server."
    if factor == "infrastructure" and not any(fact.infrastructure for fact in facts):
        return "The map documents nothing here on any of these routes. That does not mean that there is nothing."
    if factor == "community" and verified_in_area < LEAST_VERIFIED_REPORTS:
        return (
            f"There are {verified_in_area} verified reports in Leeds. Below {LEAST_VERIFIED_REPORTS}, a difference says "
            "more about who reports than about a street, so reports are shown but do not count here."
        )
    return None


# When it is the best alone, when it is not the best, and when it shares the first place.
REASONS = {
    "time": ("is the quickest", "takes longer", "is among the quickest"),
    "collisions": (
        "has the fewest past collision records near it", "has more past collision records near it",
        "is among those with the fewest past collision records",
    ),
    "infrastructure": (
        "has the most mapped infrastructure", "has less mapped infrastructure",
        "is among those with the most mapped infrastructure",
    ),
    "community": (
        "crosses areas with the fewest verified reports", "crosses areas with more verified reports",
        "is among those with the fewest verified reports",
    ),
}


def listed(parts: list[str]) -> str:
    return " and ".join(filter(None, [", ".join(parts[:-1]), parts[-1]]))


def rank(facts: dict[str, Facts], priorities: Priorities, mode: str, verified_in_area: int) -> Ranking:
    """The options in order, with the numbers behind it."""
    ids, everything = list(facts), list(facts.values())
    weights = priorities.model_dump()
    missing = {factor: why_not_used(factor, everything, verified_in_area) for factor in FACTORS}
    used = [factor for factor in FACTORS if weights[factor] and missing[factor] is None]
    # Without anything that can be compared, the quickest route comes first, and the summary says so.
    counting = used or ["time"]
    sum_of_weights = sum(weights[factor] for factor in used) or 1
    gaps = {factor: dict(zip(ids, GAPS[factor](everything))) for factor in FACTORS}

    options = []
    for id, fact in facts.items():
        factors = [
            RankingFactor(
                key=factor,
                label=LABELS[factor],
                weight=weights[factor],
                counts=factor in counting,
                value=in_words(factor, fact, mode),
                gap=round(gaps[factor][id], 3),
                points=round(gaps[factor][id] * (weights[factor] or 1) / sum_of_weights, 3) if factor in counting else 0,
                is_best=missing[factor] is None and gaps[factor][id] == 0,
                note=missing[factor],
            )
            for factor in FACTORS
        ]
        options.append(RankedOption(
            id=id, rank=0, points=round(sum(factor.points for factor in factors), 3), factors=factors, reason="",
        ))
    options.sort(key=lambda option: (option.points, facts[option.id].seconds))
    for place, option in enumerate(options, 1):
        option.rank = place
        option.reason = reason(option, options, counting)
    return Ranking(
        options=options,
        summary=summary(options, used, weights),
        method=METHOD,
        is_close=len(options) > 1 and options[1].points - options[0].points < CLOSE_CALL,
    )


def reason(option: RankedOption, options: list[RankedOption], counting: list[str]) -> str:
    by_key = {factor.key: factor for factor in option.factors}
    if len(options) == 1:
        return "This is the only route that we found, so there is nothing to compare it with."
    # What is equal for all of them explains nothing.
    telling = [key for key in counting if any(f.gap for one in options for f in one.factors if f.key == key)]
    if not telling:
        return "On what you chose, this route is about equal to the others."
    alone = {key: sum(f.gap == 0 for one in options for f in one.factors if f.key == key) == 1 for key in telling}
    good = [REASONS[key][0 if alone[key] else 2] for key in telling if by_key[key].gap == 0]
    bad = [REASONS[key][1] for key in sorted(telling, key=lambda key: -by_key[key].points) if by_key[key].gap]
    if good and bad:
        return f"It {listed(good)}, but {listed(bad)}."
    return f"It {listed(good or bad)}."


def summary(options: list[RankedOption], used: list[str], weights: dict[str, int]) -> str:
    first = options[0]
    if not used:
        return f"Nothing that you gave a weight can be compared here, so option {first.id} is first because it is the quickest."
    chosen = listed([f"{LABELS[key].lower()} ({WEIGHT_WORDS[weights[key]]})" for key in used])
    if len(options) == 1:
        return f"We found one route. You asked for {chosen}."
    if options[1].points - first.points < CLOSE_CALL:
        return (
            f"You asked for {chosen}. Option {first.id} comes first, but it is a close call with option "
            f"{options[1].id}. Choose the one that you know or like better."
        )
    return f"You asked for {chosen}. On that, option {first.id} comes first."
