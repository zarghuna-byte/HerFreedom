"""The signed-in user's trips. She has at most one open trip, so most endpoints need no id."""

from datetime import datetime

from fastapi import APIRouter, Request
from sqlalchemy.orm import Session

from backend.api.deps import CurrentUser, Database, Now
from backend.api.errors import BY_STATUS, ApiError
from backend.database.trips import Trip
from backend.database.users import User
from backend.geo.area import in_leeds
from backend.schemas.trips import AlertService, CheckIn, CurrentTripOut, ShareStart, TripOut, TripStart, TripWithLinkOut
from backend.services import notification_service, trip_service

router = APIRouter(prefix="/api/trips", tags=["trips"])
# The same for everyone. The pages treat all that begins with /api/trips as personal, so it stands apart.
public_router = APIRouter(prefix="/api", tags=["trips"])


def check_arrival(arrival: datetime, now: datetime) -> None:
    if not now < arrival <= now + trip_service.LONGEST_TRIP:
        raise ApiError(
            422, "invalid_input", "Please choose an arrival time that is still to come and at most 24 hours from now."
        )


def trip_to_change(db: Session, user: User, now: datetime) -> Trip:
    trip = trip_service.find_trip_to_change(db, user.id, now)
    if trip is None:
        raise ApiError(404, "not_found", "You have no open trip.")
    return trip


def share_url(request: Request, token: str) -> str:
    """A link on one of our own addresses. The Host header is not used, because anyone can make it up."""
    allowed = request.app.state.settings.allowed_origins
    origin = request.headers.get("origin")
    return f"{origin if origin in allowed else allowed[0]}/t/{token}"


@router.post("/start", status_code=201)
def start(body: TripStart, request: Request, user: CurrentUser, db: Database, now: Now) -> TripWithLinkOut:
    check_arrival(body.expected_arrival, now)
    if not in_leeds(body.destination):
        raise ApiError(422, "outside_area", "SheRoute only covers Leeds. Please choose a destination in the city.")
    if body.share_location and not body.share_enabled:
        raise ApiError(
            422,
            "invalid_input",
            "Your location is only shown on the trip's link. Please turn on trip sharing, or turn off location sharing.",
        )
    if body.notify_contact and body.contact_id is None:
        raise ApiError(
            422, "invalid_input", "Please choose a contact for the overdue alert, or turn the overdue alert off."
        )
    try:
        trip = trip_service.start_trip(db, user.id, body, now)
    except trip_service.ContactNotFound:
        raise ApiError(404, "not_found", "We could not find this contact. Please choose another one.") from None
    except trip_service.TripActive:
        raise ApiError(
            409, "trip_active", "You already have an open trip. Please end it before you start a new one."
        ) from None
    url = share_url(request, trip_service.share(trip, body.share_location, now)) if body.share_enabled else None
    started = TripWithLinkOut(**dict(trip_service.current_trip_out(trip, now)), share_url=url)
    db.commit()
    return started


@router.post("/checkin")
def check_in(body: CheckIn, user: CurrentUser, db: Database, now: Now) -> CurrentTripOut:
    trip = trip_to_change(db, user, now)
    if body.location and not trip.share_location:
        raise ApiError(
            422,
            "location_sharing_off",
            "Location sharing is off for this trip, so nothing was saved. You can check in without your location.",
        )
    if body.expected_arrival:
        check_arrival(body.expected_arrival, now)
    trip_service.check_in(trip, now, body.location, body.expected_arrival)
    checked_in = trip_service.current_trip_out(trip, now)
    db.commit()
    return checked_in


@router.post("/complete")
def complete(user: CurrentUser, db: Database, now: Now) -> TripOut:
    trip = trip_to_change(db, user, now)
    trip_service.end_trip(trip, now, completed=True)
    completed = trip_service.trip_out(trip, now)
    db.commit()
    return completed


@router.post("/share")
def share(body: ShareStart, request: Request, user: CurrentUser, db: Database, now: Now) -> TripWithLinkOut:
    """Makes a link for a trip that has none: it started without one, or its sharing was stopped."""
    trip = trip_to_change(db, user, now)
    if trip.share_enabled:
        raise ApiError(
            409,
            "invalid_input",
            "This trip already has a link. To get a new one, stop sharing first. The old link then stops working.",
        )
    url = share_url(request, trip_service.share(trip, body.share_location, now))
    shared = TripWithLinkOut(**dict(trip_service.current_trip_out(trip, now)), share_url=url)
    db.commit()
    return shared


@router.post("/stop-sharing")
def stop_sharing(user: CurrentUser, db: Database, now: Now) -> CurrentTripOut:
    trip = trip_to_change(db, user, now)
    trip_service.stop_sharing(trip)
    unshared = trip_service.current_trip_out(trip, now)
    db.commit()
    return unshared


@router.post("/cancel")
def cancel(user: CurrentUser, db: Database, now: Now) -> TripOut:
    """Ends the trip without an arrival. The link stops at once, and no alert follows."""
    trip = trip_to_change(db, user, now)
    trip_service.end_trip(trip, now, completed=False)
    cancelled = trip_service.trip_out(trip, now)
    db.commit()
    return cancelled


@public_router.get("/alert-service")
def alert_service() -> AlertService:
    return notification_service.describe()


@router.get("/current")
def current(user: CurrentUser, db: Database, now: Now) -> CurrentTripOut | None:
    trip = trip_service.current_trip(db, user.id, now)
    return trip_service.current_trip_out(trip, now) if trip else None


@router.get("")
def history(user: CurrentUser, db: Database, now: Now) -> list[TripOut]:
    return [trip_service.trip_out(trip, now) for trip in trip_service.trip_history(db, user.id)]


@router.delete("/{trip_id}", status_code=204)
def delete_trip(trip_id: str, user: CurrentUser, db: Database) -> None:
    if not trip_service.delete_trip(db, user.id, trip_id):
        raise ApiError(404, *BY_STATUS[404])
    db.commit()
