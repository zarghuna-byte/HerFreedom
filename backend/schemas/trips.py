"""What the trip and contact endpoints take and return."""

from datetime import datetime
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints

from backend.schemas.accounts import Email
from backend.schemas.common import Point

TripStatus = Literal["active", "overdue", "completed", "closed"]


# Contacts


class ContactIn(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    phone: str | None = None  # as she types it
    email: Email | None = None


class ContactOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    phone: str | None  # E.164
    email: str | None = None


# Trips: what the user sends


class CheckInPoint(Point):
    """Any point on earth. She may be just outside the area that SheRoute covers."""

    lat: float = Field(ge=-90, le=90, allow_inf_nan=False)
    lon: float = Field(ge=-180, le=180, allow_inf_nan=False)


class TripStart(BaseModel):
    destination_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    destination: Point
    expected_arrival: AwareDatetime
    share_enabled: bool = False
    share_location: bool = False
    notify_contact: bool = False
    contact_id: Annotated[str, StringConstraints(max_length=32)] | None = None


class CheckIn(BaseModel):
    location: CheckInPoint | None = None
    expected_arrival: AwareDatetime | None = None


class ShareStart(BaseModel):
    share_location: bool = False


# Trips: what she gets back


class LastLocation(Point):
    at: datetime


class DemoNotificationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    message: str
    recorded_at: datetime
    status: Literal["not_sent", "pending", "sent", "failed"] = "not_sent"


class AlertService(BaseModel):
    """Whether this server can really send an overdue email."""

    email_configured: bool
    plain: str


class TripOut(BaseModel):
    """A trip in the history. It never holds a check-in point."""

    id: str
    destination_name: str
    destination: Point
    expected_arrival: datetime
    status: TripStatus
    share_enabled: bool  # there is a link, and it works
    share_location: bool
    notify_contact: bool
    contact_id: str | None
    demo_notification: DemoNotificationOut | None


class CurrentTripOut(TripOut):
    # When the present link was made. It changes when someone else with her phone replaces the link.
    shared_since: datetime | None
    last_checkin_at: datetime | None
    last_location: LastLocation | None


class TripWithLinkOut(CurrentTripOut):
    share_url: str | None  # shown once, because only its hash is stored


class SharedTripOut(BaseModel):
    """What everyone with the link can see. Never add anything that names the user or her contact."""

    destination_name: str
    destination: Point
    expected_arrival: datetime
    status: TripStatus
    last_location: LastLocation | None


class TripExport(CurrentTripOut):
    """Everything stored about a trip, except the hash of its link."""

    started_at: datetime
    ended_at: datetime | None
