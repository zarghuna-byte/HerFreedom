"""Compares the numbers of a notebook with the saved results of the study.

UK road-collision study. Not about Peshawar and not about harassment.
"""

import json
from hashlib import sha256
from numbers import Real
from typing import Any

from pydantic import BaseModel

from backend.schemas.ml import MlResults


def compare(ours: Any, saved: Any, tolerance: float) -> tuple[int, list[str]]:
    """How many numbers were compared, and the places where the two results differ by more than the tolerance."""
    one, other = numbers_in(ours), numbers_in(saved)
    places = list(one | other)
    wrong = [
        place for place in places
        # Rounded, because 0.5001 - 0.5 is a tiny bit more than 0.0001 on a computer.
        if place not in one or place not in other or not round(abs(one[place] - other[place]), 9) <= tolerance
    ]
    return len(places), wrong


def numbers_in(result: Any, place: str = "") -> dict[str, Real]:
    """Every number in a result and where it stands, such as {"models.random_forest.macro_f1": 0.5}."""
    if isinstance(result, Real):
        return {place: result}
    if isinstance(result, BaseModel):
        result = result.model_dump()
    if isinstance(result, list | tuple):
        result = dict(enumerate(result))
    if not isinstance(result, dict):
        return {}  # a text, or no value
    found = {}
    for key, part in result.items():
        found |= numbers_in(part, f"{place}.{key}" if place else str(key))
    return found


def checksum(saved: MlResults) -> str:
    """Eight characters that change with everything in the saved results, except the date on which they were made."""
    # Sorted, because the order in the file says nothing.
    results = json.dumps(saved.model_dump(mode="json", exclude={"generated_on"}), sort_keys=True)
    return sha256(results.encode()).hexdigest()[:8]
