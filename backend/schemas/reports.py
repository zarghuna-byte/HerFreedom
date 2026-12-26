"""What the report and moderation endpoints take and return."""

import datetime as dt
import re
from typing import Annotated, Literal, Self

from pydantic import BaseModel, BeforeValidator, ConfigDict, StringConstraints, model_validator

from backend.database.reports import (
    MAX_DESCRIPTION,
    MAX_SUPPORTING_TEXT,
    Category,
    Status,
    TimeBand,
    Verification,
)
from backend.schemas.common import CONTROL, Point, whole_characters


def readable(value: object) -> object:
    """Replaces what no page can show. A copied text can bring such marks, and she would not know what is wrong."""
    text = whole_characters(value)
    return re.sub(rf"(?![\n\r\t])[{CONTROL}]", " ", text) if isinstance(text, str) else text


class NewReport(BaseModel):
    """A report as it arrives. Its exact point and time are never stored."""

    category: Category
    point: Point
    happened_on: dt.date
    # The local time in Peshawar, or only the part of the day. Exactly one of the two.
    time: dt.time | None = None
    time_band: TimeBand | None = None
    description: Annotated[
        str, StringConstraints(strip_whitespace=True, max_length=MAX_DESCRIPTION), BeforeValidator(readable)
    ] | None = None
    supporting_text: Annotated[
        str, StringConstraints(strip_whitespace=True, max_length=MAX_SUPPORTING_TEXT), BeforeValidator(readable)
    ] | None = None
    # A trap for bots. The form hides this field, so a person leaves it empty.
    extra_notes: str = ""

    @model_validator(mode="after")
    def one_local_time(self) -> Self:
        if (self.time is None) == (self.time_band is None):
            raise ValueError("Give a time or a time band.")
        if self.time is not None and self.time.tzinfo is not None:
            raise ValueError("Give the local time, without an offset.")
        return self


class ReportReceived(BaseModel):
    message: str


class PublicReport(BaseModel):
    """All that the public may know about a report."""

    id: str
    category: Category
    cell: Point
    month: str  # YYYY-MM
    time_band: TimeBand
    verification: Verification


class SameCell(BaseModel):
    """Other sensitive reports of one cell that are alike in all of this."""

    submitted_on: dt.date | None
    category: Category
    month: str  # YYYY-MM
    time_band: TimeBand
    status: Status
    count: int


class ModeratorReport(BaseModel):
    """A report as moderators see it.

    When its texts are erased, `submitted_on` and `moderated_on` become empty and `happened_on`
    becomes the first of the month.
    """

    model_config = ConfigDict(from_attributes=True)

    id: str
    category: Category
    cell: Point
    happened_on: dt.date
    time_band: TimeBand
    description: str | None
    supporting_text: str | None
    text_removed: bool  # there was a text, and it has been erased
    submitted_on: dt.date | None
    over_limit: bool
    status: Status
    verification: Verification | None
    moderated_on: dt.date | None
    public_from: dt.date | None
    # Three sensitive reports open a cell to the public. This shows whether some may be planted.
    same_cell: list[SameCell] = []


class ReportQueue(BaseModel):
    total: int  # all reports with this status, not only this page
    reports: list[ModeratorReport]


class Decision(BaseModel):
    action: Literal["approve_unverified", "approve_verified", "reject"]
    # Corrects the category. A decided report that becomes sensitive then has a new id in the reply.
    category: Category | None = None
