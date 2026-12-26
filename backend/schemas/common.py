"""Types shared by every part of the API."""

from datetime import date
from typing import Literal

from pydantic import BaseModel

EvidenceLevel = Literal["high", "partial", "low", "none"]

CONTROL = r"\x00-\x1f\x7f-\x9f"  # line breaks, tabs and other characters that do not show


def whole_characters(value: object) -> object:
    """Replaces half an emoji. A text box with a length limit can cut one in two."""
    return value.encode("utf-16", "surrogatepass").decode("utf-16", "replace") if isinstance(value, str) else value


class Point(BaseModel):
    lat: float
    lon: float


class Evidence(BaseModel):
    """Where a result comes from and how complete its data is."""

    source: str
    collected_on: date | None
    coverage: float | None  # 0..1
    level: EvidenceLevel
    note: str


class Indicator(BaseModel):
    """One result with its meaning, its reason and its evidence."""

    key: str
    label: str
    available: bool
    value: float | None
    unit: str | None
    plain: str
    why: str
    evidence: Evidence


class UnavailablePreference(BaseModel):
    preference: str
    reason: str


def evidence_level(coverage: float | None) -> EvidenceLevel:
    # `not ... > 0` is also true for NaN, which every comparison answers with False.
    if coverage is None or not coverage > 0:
        return "none"
    if coverage >= 0.8:
        return "high"
    if coverage >= 0.4:
        return "partial"
    return "low"
