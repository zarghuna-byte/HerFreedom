"""Trips, the contacts a user keeps, and simulated alerts."""

from datetime import datetime
from typing import Literal
from uuid import uuid4

from sqlalchemy import ForeignKey, Index, String, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.db import Base, UTCDateTime
from backend.schemas.common import Point
from backend.schemas.trips import LastLocation

DEMO_MESSAGE = "Demo: no message was sent."
# not_sent: there is no email service, or the contact has no address. pending: the next delivery run sends it.
AlertStatus = Literal["not_sent", "pending", "sent", "failed"]


class Contact(Base):
    __tablename__ = "contacts"

    # Ids are random, so that the id of something deleted never comes back for something else.
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: uuid4().hex)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    phone: Mapped[str | None] = mapped_column(String(16))  # E.164, such as +447700900123
    email: Mapped[str | None] = mapped_column(String(254))


class Trip(Base):
    __tablename__ = "trips"
    __table_args__ = (
        # The database itself refuses a second open trip, also when two requests come together.
        Index("one_open_trip_per_user", "user_id", unique=True, sqlite_where=text("ended_at IS NULL")),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: uuid4().hex)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    destination_name: Mapped[str] = mapped_column(String(120))
    destination_lat: Mapped[float]
    destination_lon: Mapped[float]
    started_at: Mapped[datetime] = mapped_column(UTCDateTime)
    expected_arrival: Mapped[datetime] = mapped_column(UTCDateTime)
    # Set when the user arrives, or a little after the trip closed by itself.
    # Ask `trip_service.status_of` for the status. It also knows what time it is.
    ended_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    completed: Mapped[bool] = mapped_column(default=False)

    notify_contact: Mapped[bool]
    contact_id: Mapped[str | None] = mapped_column(ForeignKey("contacts.id", ondelete="SET NULL"), index=True)
    demo_notification: Mapped["DemoNotification | None"] = relationship(lazy="joined")

    # SHA-256 of the token. The token itself is only in the link. Empty when there is no link.
    share_token_hash: Mapped[str | None] = mapped_column(String(64), unique=True)
    shared_since: Mapped[datetime | None] = mapped_column(UTCDateTime)  # when the present link was made
    share_location: Mapped[bool]
    # The last check-in only. An older point keeps its own time.
    last_checkin_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    last_point_lat: Mapped[float | None]
    last_point_lon: Mapped[float | None]
    last_point_at: Mapped[datetime | None] = mapped_column(UTCDateTime)

    @property
    def destination(self) -> Point:
        return Point(lat=self.destination_lat, lon=self.destination_lon)

    @property
    def share_enabled(self) -> bool:
        return self.share_token_hash is not None

    @property
    def last_location(self) -> LastLocation | None:
        if self.last_point_at is None:
            return None
        return LastLocation(lat=self.last_point_lat, lon=self.last_point_lon, at=self.last_point_at)


class DemoNotification(Base):
    """The alert of an overdue trip, and what really came of it. One trip has at most one."""

    __tablename__ = "demo_notifications"

    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id", ondelete="CASCADE"), primary_key=True)
    recorded_at: Mapped[datetime] = mapped_column(UTCDateTime)
    message: Mapped[str] = mapped_column(String(80), default=DEMO_MESSAGE)
    status: Mapped[AlertStatus] = mapped_column(String(10), default="not_sent", server_default="not_sent")
    attempts: Mapped[int] = mapped_column(default=0, server_default="0")
