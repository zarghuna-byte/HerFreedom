"""The last routes that a signed-in user compared, kept only while she has route history on."""

from datetime import datetime
from typing import Literal

from sqlalchemy import ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from backend.db import Base, UTCDateTime
from backend.geo.store import Mode
from backend.schemas.common import Point

Preference = Literal["shortest", "lower_exposure", "infrastructure", "balanced"]

MAX_PLACE_NAME = 120


class RecentRoute(Base):
    __tablename__ = "recent_routes"

    id: Mapped[int] = mapped_column(primary_key=True)  # grows with time, so it also gives the order
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    origin_lat: Mapped[float]
    origin_lon: Mapped[float]
    destination_lat: Mapped[float]
    destination_lon: Mapped[float]
    origin_name: Mapped[str | None] = mapped_column(String(MAX_PLACE_NAME))
    destination_name: Mapped[str | None] = mapped_column(String(MAX_PLACE_NAME))
    mode: Mapped[Mode]
    preference: Mapped[Preference]
    option_count: Mapped[int]
    compared_at: Mapped[datetime] = mapped_column(UTCDateTime)

    @property
    def origin(self) -> Point:
        return Point(lat=self.origin_lat, lon=self.origin_lon)

    @property
    def destination(self) -> Point:
        return Point(lat=self.destination_lat, lon=self.destination_lon)
