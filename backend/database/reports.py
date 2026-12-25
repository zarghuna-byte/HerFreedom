"""Community reports. Nothing here may say who sent a report, exactly where, or at what time."""

from datetime import date
from typing import Literal
from uuid import uuid4

from sqlalchemy import String
from sqlalchemy.orm import Mapped, mapped_column

from backend.db import Base
from backend.schemas.common import Point

Category = Literal[
    "poor_lighting", "pedestrian_infrastructure", "street_harassment", "concerning_conditions", "broken_facility", "other"
]
TimeBand = Literal["morning", "afternoon", "evening", "night"]
Status = Literal["pending", "approved", "rejected"]
# verified: a moderator checked the report against a second source.
# unverified: it passed moderation without an independent check.
Verification = Literal["verified", "unverified"]

MAX_DESCRIPTION = 1000
MAX_SUPPORTING_TEXT = 500


class Report(Base):
    __tablename__ = "reports"
    # Without this, SQLite numbers the rows in the order they arrive.
    __table_args__ = {"sqlite_with_rowid": False}

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: uuid4().hex)  # random
    category: Mapped[Category]
    # The centre of the 250 m cell. The point itself is never stored.
    cell_lat: Mapped[float]
    cell_lon: Mapped[float]
    # Days are days in Peshawar.
    happened_on: Mapped[date]
    time_band: Mapped[TimeBand]
    submitted_on: Mapped[date]  # only for moderators and for erasing
    # Only for moderators, and erased after a while.
    description: Mapped[str | None] = mapped_column(String(MAX_DESCRIPTION))
    supporting_text: Mapped[str | None] = mapped_column(String(MAX_SUPPORTING_TEXT))
    text_removed: Mapped[bool] = mapped_column(default=False)
    status: Mapped[Status] = mapped_column(default="pending")
    verification: Mapped[Verification | None]
    moderated_on: Mapped[date | None]  # the first decision

    @property
    def cell(self) -> Point:
        return Point(lat=self.cell_lat, lon=self.cell_lon)
