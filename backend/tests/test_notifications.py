"""Overdue emails. No test reaches a real mail server."""

import smtplib
from datetime import timedelta

import pytest
from sqlalchemy import create_engine, inspect, text

from backend.database.trips import Trip
from backend.db import add_missing_columns
from backend.services import housekeeping, notification_service
from backend.services.trip_service import to_e164
from backend.tests.test_auth import register

HOUR = timedelta(hours=1)
WORK = {"lat": 53.8086, "lon": -1.4715}


@pytest.fixture
def outbox(app, monkeypatch):
    """A mail server that is set up. It keeps what it gets."""
    sent = []
    settings = app.state.settings.model_copy(update={"smtp_host": "mail.test", "smtp_from": "sheroute@mail.test"})
    monkeypatch.setattr(notification_service, "_settings", settings)
    monkeypatch.setattr(notification_service, "send", sent.append)
    return sent


@pytest.fixture
def late(client, clock, app):
    """A trip with an alert that is 16 minutes late. Gives a function that runs the jobs and returns the alert."""

    def start(email="sana@example.org"):
        register(client)
        contact = client.post("/api/contacts", json={"name": "Sana", "phone": "07700 900123", "email": email}).json()
        started = client.post("/api/trips/start", json={
            "destination_name": "Work", "destination": WORK, "expected_arrival": (clock.now + HOUR).isoformat(),
            "notify_contact": True, "contact_id": contact["id"],
        })
        assert started.status_code == 201
        clock.now += HOUR + timedelta(minutes=16)

    def run():
        housekeeping.run_jobs(app.state.session_factory, clock.now)
        return client.get("/api/trips/current").json()["demo_notification"]

    run.start = start
    return run


def test_without_a_mail_server_nothing_is_sent_and_the_page_says_so(client, late):
    late.start()
    alert = late()
    assert (alert["status"], alert["message"]) == ("not_sent", "Demo: no message was sent.")
    service = client.get("/api/alert-service").json()
    assert service["email_configured"] is False and "contacts nobody" in service["plain"]


def test_one_email_goes_to_the_contact(late, outbox):
    late.start()
    late(), late()
    assert late()["status"] == "sent"
    [email] = outbox
    assert email["To"] == "sana@example.org" and "Work" in email.get_content() and "08:00" in email.get_content()
    assert "53.8" not in email.get_content() and "call 999" in email.get_content()


def test_a_contact_without_an_address_gets_nothing(late, outbox):
    late.start(email=None)
    alert = late()
    assert (alert["status"], outbox) == ("not_sent", []) and "no email address" in alert["message"]


def test_a_mail_server_that_fails_is_tried_three_times(late, outbox, monkeypatch, caplog):
    def broken(email):
        raise smtplib.SMTPServerDisconnected("private-words")

    monkeypatch.setattr(notification_service, "send", broken)
    late.start()
    assert [late()["status"] for _ in range(4)] == ["pending", "pending", "failed", "failed"]
    assert "private-words" not in caplog.text and "sana@example.org" not in caplog.text


def test_a_trip_that_ended_first_sends_nothing(late, outbox, client, app, clock, db):
    late.start()
    with app.state.session_factory() as session:
        from backend.services import trip_service

        trip_service.process_trips(session, clock.now)
        session.commit()
    assert client.post("/api/trips/complete").status_code == 200
    housekeeping.run_jobs(app.state.session_factory, clock.now)
    assert outbox == []


def test_cancelling_ends_the_trip_and_its_link(client, clock, db):
    register(client)
    started = client.post("/api/trips/start", json={
        "destination_name": "Work", "destination": WORK, "expected_arrival": (clock.now + HOUR).isoformat(),
        "share_enabled": True,
    }).json()
    token = started["share_url"].rsplit("/", 1)[1]
    assert client.get(f"/api/shared-trips/{token}").status_code == 200
    cancelled = client.post("/api/trips/cancel").json()
    assert (cancelled["status"], cancelled["share_enabled"]) == ("closed", False)
    assert client.get(f"/api/shared-trips/{token}").status_code == 404
    assert client.post("/api/trips/cancel").status_code == 404
    assert db.query(Trip).one().completed is False


@pytest.mark.parametrize("typed, stored", [
    ("07700 900123", "+447700900123"), ("0113 496 0000", "+441134960000"), ("+44 (0)113 496 0000", "+441134960000"),
    ("0044 7700 900123", "+447700900123"), ("+353 1 234 5678", "+35312345678"), ("0770", None), ("+0123456789", None),
])
def test_uk_numbers_get_the_uk_country_code(typed, stored):
    assert to_e164(typed) == stored


def test_an_older_database_gets_the_new_columns_and_keeps_its_rows(app, tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'old.db'}")
    from backend.db import Base

    Base.metadata.create_all(engine)
    with engine.begin() as connection:
        connection.execute(text("DROP TABLE demo_notifications"))
        connection.execute(text(
            "CREATE TABLE demo_notifications (trip_id VARCHAR(32) PRIMARY KEY, recorded_at DATETIME NOT NULL, "
            "message VARCHAR(80) NOT NULL)"
        ))
        connection.execute(text("INSERT INTO demo_notifications VALUES ('a', '2026-01-01 00:00:00', 'Demo')"))
    add_missing_columns(engine)
    add_missing_columns(engine)
    assert {"status", "attempts"} <= {one["name"] for one in inspect(engine).get_columns("demo_notifications")}
    with engine.connect() as connection:
        assert connection.execute(text("SELECT status, attempts FROM demo_notifications")).one() == ("not_sent", 0)
    engine.dispose()
