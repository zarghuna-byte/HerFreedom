"""The email that goes to a trusted contact when a trip is overdue. Nothing is sent unless an SMTP server is set up.

What the app shows about an alert is only ever what happened: "sent" means that the mail server accepted the email.
It does not mean that somebody has read it.
"""

import logging
import smtplib
import ssl
from collections.abc import Callable
from datetime import datetime
from email.message import EmailMessage
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.config import Settings
from backend.database.trips import DEMO_MESSAGE, Contact, DemoNotification, Trip
from backend.database.users import User
from backend.schemas.trips import AlertService

logger = logging.getLogger(__name__)

SMTP_TIMEOUT_S = 15
MOST_ATTEMPTS = 3  # one a minute
NO_ADDRESS = "No email was sent: this contact has no email address."
NO_CONTACT = "No email was sent: the contact was deleted."
WAITING = "The email to your contact is on its way."
SENT = "The mail server accepted the email to your contact."
FAILED = "The email to your contact could not be sent."
TRIP_ENDED = "No email was sent: the trip ended first."

_settings: Settings | None = None


def configure(settings: Settings) -> None:
    global _settings
    _settings = settings


def is_configured() -> bool:
    return bool(_settings and _settings.smtp_host and _settings.smtp_from)


def describe() -> AlertService:
    if is_configured():
        return AlertService(
            email_configured=True,
            plain=(
                "If you are 15 minutes late, SheRoute sends one email to your contact. It needs the internet and a "
                "mail server, so it can arrive late or not at all. It is not an emergency service."
            ),
        )
    return AlertService(
        email_configured=False,
        plain="Email is not set up on this server, so SheRoute contacts nobody. It only records that you are late.",
    )


def new_alert(db: Session, trip: Trip, now: datetime) -> DemoNotification:
    """The record of an overdue trip. `deliver_alerts` sends it after this is saved."""
    if not is_configured():
        return DemoNotification(recorded_at=now, message=DEMO_MESSAGE, status="not_sent")
    contact = db.get(Contact, trip.contact_id) if trip.contact_id else None
    if contact is None or not contact.email:
        return DemoNotification(recorded_at=now, message=NO_ADDRESS if contact else NO_CONTACT, status="not_sent")
    return DemoNotification(recorded_at=now, message=WAITING, status="pending")


def overdue_email(sender: str, to: str, name: str, trip: Trip) -> EmailMessage:
    """It holds what the contact needs, and never a position."""
    arrival = trip.expected_arrival.astimezone(ZoneInfo("Europe/London"))
    email = EmailMessage()
    email["Subject"] = f"SheRoute: {name} has not checked in yet"
    email["From"], email["To"] = sender, to
    email.set_content(
        f"{name} chose you as a trusted contact for a trip in SheRoute.\n\n"
        f"Destination: {trip.destination_name}\n"
        f"Expected arrival: {arrival:%H:%M on %d %B %Y} (UK time)\n\n"
        "That time has passed and the trip is still open. This can have a simple reason, such as a delay or an empty "
        "battery. SheRoute does not know what happened.\n\n"
        f"Please try to reach {name} yourself. If you think that someone is in immediate danger, call 999.\n\n"
        "This is an automatic email. SheRoute is not an emergency service and nobody reads replies."
    )
    return email


def send(email: EmailMessage) -> None:
    settings = _settings
    assert settings is not None
    secure = ssl.create_default_context()
    connect: Callable[..., smtplib.SMTP] = smtplib.SMTP
    extra = {}
    if settings.smtp_security == "tls":
        connect, extra = smtplib.SMTP_SSL, {"context": secure}
    with connect(settings.smtp_host, settings.smtp_port, timeout=SMTP_TIMEOUT_S, **extra) as server:
        if settings.smtp_security == "starttls":
            server.starttls(context=secure)
        if settings.smtp_username:
            server.login(settings.smtp_username, settings.smtp_password)
        server.send_message(email)


def deliver_alerts(db: Session, now: datetime) -> None:
    """Sends the emails that wait. A mail server can be slow, so the database is not held while it answers."""
    waiting = db.scalars(select(DemoNotification.trip_id).where(DemoNotification.status == "pending")).all()
    for trip_id in waiting:
        alert, trip = db.get(DemoNotification, trip_id), db.get(Trip, trip_id)
        if alert is None or trip is None:
            continue
        contact = db.get(Contact, trip.contact_id) if trip.contact_id else None
        user = db.get(User, trip.user_id)
        if trip.ended_at is not None:
            outcome = ("not_sent", TRIP_ENDED)
        elif contact is None or not contact.email or user is None:
            outcome = ("not_sent", NO_ADDRESS if contact else NO_CONTACT)
        elif not is_configured():
            outcome = ("not_sent", DEMO_MESSAGE)
        else:
            email = overdue_email(_settings.smtp_from, contact.email, user.display_name, trip)
            attempts = alert.attempts + 1
            db.rollback()  # gives the database back while the mail server answers
            try:
                send(email)
                outcome = ("sent", SENT)
            except (OSError, smtplib.SMTPException, ValueError) as error:
                # Never the message of the error, because it can hold the address.
                logger.error("An overdue email was not sent (%s).", type(error).__name__)
                outcome = ("failed", FAILED) if attempts >= MOST_ATTEMPTS else ("pending", WAITING)
            alert = db.get(DemoNotification, trip_id)
            if alert is None:  # she deleted the trip meanwhile
                continue
            alert.attempts = attempts
        alert.status, alert.message = outcome
        db.flush()

