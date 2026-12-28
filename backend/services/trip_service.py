"""Trips from start to arrival, their share links and simulated alerts, and the user's contacts.

Nothing here commits. The endpoint or the housekeeping loop does that once, at the end.
"""

import re
import secrets
from collections.abc import Iterable, Sequence
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from typing import Any
from unicodedata import decimal

from sqlalchemy import delete, false, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.database.trips import Contact, DemoNotification, Trip
from backend.database.users import User
from backend.db import get_now
from backend.schemas.common import Point
from backend.schemas.trips import (
    ContactOut,
    CurrentTripOut,
    SharedTripOut,
    TripExport,
    TripOut,
    TripStart,
    TripStatus,
)
from backend.services import notification_service
from backend.services.auth_service import AccountChanged, register_erase, register_export
from backend.services.housekeeping import register_job

LONGEST_TRIP = timedelta(hours=24)
# Both count from the expected arrival.
ALERT_AFTER = timedelta(minutes=15)
CLOSES_AFTER = timedelta(hours=12)
KEPT_AFTER_THE_END = timedelta(days=30)


class TripActive(Exception):
    """The user already has an open trip."""


class ContactNotFound(Exception):
    """The user has no contact with this id."""


# Status and time


def status_of(trip: Trip, now: datetime) -> TripStatus:
    """The one place that decides a trip's status. The clock can change it when nothing is saved."""
    if trip.completed:
        return "completed"
    if trip.ended_at or now >= trip.expected_arrival + CLOSES_AFTER:
        return "closed"
    return "overdue" if now >= trip.expected_arrival else "active"


def is_open(trip: Trip, now: datetime) -> bool:
    return status_of(trip, now) in ("active", "overdue")


def hold_other_changes(db: Session) -> None:
    """Make other requests that change something wait until this one is saved.

    SQLite lets one connection write at a time, and a write that matches no row counts too. So
    what is read after this stays true until the commit.
    """
    db.execute(update(Trip).where(false()).values(completed=Trip.completed))


def begin_change(db: Session, user_id: str) -> None:
    """Call this before reading what a user's request will change."""
    hold_other_changes(db)
    if db.scalar(select(User.id).where(User.id == user_id)) is None:
        raise AccountChanged  # deleted while this request waited


# The user's trips


def current_trip(db: Session, user_id: str, now: datetime) -> Trip | None:
    trip = db.scalar(select(Trip).where(Trip.user_id == user_id, Trip.ended_at.is_(None)))
    return trip if trip and is_open(trip, now) else None


def find_trip_to_change(db: Session, user_id: str, now: datetime) -> Trip | None:
    """The open trip, safe from other requests until the commit."""
    begin_change(db, user_id)
    return current_trip(db, user_id, now)


def trip_history(db: Session, user_id: str) -> Sequence[Trip]:
    return db.scalars(select(Trip).where(Trip.user_id == user_id).order_by(Trip.started_at.desc())).all()


def start_trip(db: Session, user_id: str, details: TripStart, now: datetime) -> Trip:
    """Starts without a link. Call `share` to make one."""
    begin_change(db, user_id)
    if details.contact_id is not None and find_contact(db, user_id, details.contact_id) is None:
        raise ContactNotFound
    close_forgotten_trips(db.scalars(select(Trip).where(Trip.user_id == user_id, Trip.ended_at.is_(None))), now)
    db.flush()
    trip = Trip(
        user_id=user_id,
        destination_name=details.destination_name,
        destination_lat=details.destination.lat,
        destination_lon=details.destination.lon,
        started_at=now,
        expected_arrival=details.expected_arrival.astimezone(UTC),
        notify_contact=details.notify_contact,
        contact_id=details.contact_id,
        share_location=False,
    )
    db.add(trip)
    try:
        db.flush()
    except IntegrityError as error:
        # The only unique value that can be there already is the user's one open trip.
        if error.orig.sqlite_errorname != "SQLITE_CONSTRAINT_UNIQUE":
            raise
        raise TripActive from None
    return trip


def check_in(trip: Trip, now: datetime, location: Point | None, expected_arrival: datetime | None) -> None:
    trip.last_checkin_at = now
    if location:
        trip.last_point_lat, trip.last_point_lon, trip.last_point_at = location.lat, location.lon, now
    if expected_arrival:
        trip.expected_arrival = expected_arrival.astimezone(UTC)


def end_trip(trip: Trip, ended_at: datetime, completed: bool) -> None:
    trip.ended_at = ended_at
    trip.completed = completed
    trip.last_checkin_at = None
    stop_sharing(trip)


def close_forgotten_trips(trips: Iterable[Trip], now: datetime) -> None:
    for trip in trips:
        if status_of(trip, now) == "closed":
            end_trip(trip, trip.expected_arrival + CLOSES_AFTER, completed=False)


def delete_trip(db: Session, user_id: str, trip_id: str) -> bool:
    return db.execute(delete(Trip).where(Trip.id == trip_id, Trip.user_id == user_id)).rowcount == 1


# The share link


def hash_token(token: str) -> str:
    return sha256(token.encode()).hexdigest()


def share(trip: Trip, share_location: bool, now: datetime) -> str:
    """Makes a new link and returns its token, which is not stored."""
    token = secrets.token_urlsafe(32)
    trip.share_token_hash = hash_token(token)
    trip.share_location = share_location
    trip.shared_since = now
    return token


def stop_sharing(trip: Trip) -> None:
    trip.share_token_hash = None
    trip.share_location = False
    trip.shared_since = None
    trip.last_point_at = trip.last_point_lat = trip.last_point_lon = None


def find_shared_trip(db: Session, token: str, now: datetime) -> Trip | None:
    trip = db.scalar(select(Trip).where(Trip.share_token_hash == hash_token(token)))
    return trip if trip and is_open(trip, now) else None


# What the replies show


def trip_out(trip: Trip, now: datetime) -> TripOut:
    # A link stops when the trip closes, also when housekeeping has not removed it yet.
    link_works = trip.share_enabled and is_open(trip, now)
    return TripOut(
        id=trip.id,
        destination_name=trip.destination_name,
        destination=trip.destination,
        expected_arrival=trip.expected_arrival,
        status=status_of(trip, now),
        share_enabled=link_works,
        share_location=link_works and trip.share_location,
        notify_contact=trip.notify_contact,
        contact_id=trip.contact_id,
        demo_notification=trip.demo_notification,
    )


def current_trip_out(trip: Trip, now: datetime) -> CurrentTripOut:
    still_open = is_open(trip, now)
    return CurrentTripOut(
        **dict(trip_out(trip, now)),
        shared_since=trip.shared_since if still_open else None,
        last_checkin_at=trip.last_checkin_at if still_open else None,
        last_location=trip.last_location if still_open else None,
    )


def trip_export(trip: Trip, now: datetime) -> TripExport:
    closed_at = None if is_open(trip, now) else trip.expected_arrival + CLOSES_AFTER
    return TripExport(
        **dict(current_trip_out(trip, now)), started_at=trip.started_at, ended_at=trip.ended_at or closed_at
    )


def shared_trip_out(trip: Trip, now: datetime) -> SharedTripOut:
    # A check-in that was sent before this link was made can still arrive after it. It is not for this link.
    location = trip.last_location
    if location and location.at < trip.shared_since:
        location = None
    return SharedTripOut(
        destination_name=trip.destination_name,
        destination=trip.destination,
        expected_arrival=trip.expected_arrival,
        status=status_of(trip, now),
        last_location=location,
    )


# Every minute


def process_trips(db: Session, now: datetime) -> list[DemoNotification]:
    """Records alerts for overdue trips, closes forgotten trips and deletes old ones. Returns the new alerts."""
    hold_other_changes(db)
    open_trips = db.scalars(select(Trip).where(Trip.ended_at.is_(None))).all()
    alerts = []
    for trip in open_trips:
        wants_alert = trip.notify_contact and trip.demo_notification is None
        if wants_alert and status_of(trip, now) == "overdue" and now >= trip.expected_arrival + ALERT_AFTER:
            trip.demo_notification = notification_service.new_alert(db, trip, now)
            alerts.append(trip.demo_notification)
    close_forgotten_trips(open_trips, now)
    db.flush()
    db.execute(delete(Trip).where(Trip.ended_at <= now - KEPT_AFTER_THE_END))
    return alerts


register_job(process_trips)
register_job(notification_service.deliver_alerts)  # after the one above, so that a new alert goes out at once


# Contacts

# What people put between digits, and the invisible marks that phones copy along with a number.
BETWEEN_DIGITS = re.compile(r"[\s().\-\u2010-\u2015\u200e\u200f\u202a-\u202e]")
# A UK number has 10 digits after the country code, or 9 for a few old area codes. Then any other country.
E164 = re.compile(r"\+(44[1-9][0-9]{8,9}|(?!0|44)[0-9]{8,15})")


def to_e164(typed: str) -> str | None:
    """07700 900123 becomes +447700900123. None when this cannot be a phone number."""
    # "+44 (0)113 ..." is a common way to write a UK number. The zero is not dialled after the country code.
    typed = re.sub(r"^(\s*(?:\+|00)44)\s*\(0\)", r"\1", typed)
    number = "".join(str(decimal(sign, sign)) for sign in BETWEEN_DIGITS.sub("", typed))  # Urdu digits too
    if number.startswith("00"):
        number = "+" + number[2:]
    elif number.startswith("0"):
        number = "+44" + number[1:]
    return number if E164.fullmatch(number) else None


def list_contacts(db: Session, user_id: str) -> Sequence[Contact]:
    return db.scalars(select(Contact).where(Contact.user_id == user_id).order_by(Contact.name, Contact.id)).all()


def find_contact(db: Session, user_id: str, contact_id: str) -> Contact | None:
    return db.scalar(select(Contact).where(Contact.id == contact_id, Contact.user_id == user_id))


def delete_contact(db: Session, contact: Contact) -> None:
    """An open trip goes on without its simulated alert. The database empties its `contact_id`."""
    db.execute(update(Trip).where(Trip.contact_id == contact.id, Trip.ended_at.is_(None)).values(notify_contact=False))
    db.execute(delete(Contact).where(Contact.id == contact.id))


# Account export and erase


def export_trips(db: Session, user_id: str) -> list[dict[str, Any]]:
    now = get_now()
    return [trip_export(trip, now).model_dump(mode="json") for trip in trip_history(db, user_id)]


def export_contacts(db: Session, user_id: str) -> list[dict[str, Any]]:
    return [ContactOut.model_validate(contact).model_dump() for contact in list_contacts(db, user_id)]


def erase_trips_and_contacts(db: Session, user_id: str) -> None:
    db.execute(delete(Trip).where(Trip.user_id == user_id))  # its alert goes with it
    db.execute(delete(Contact).where(Contact.user_id == user_id))


register_export("trips", export_trips)
register_export("contacts", export_contacts)
register_erase(erase_trips_and_contacts)
