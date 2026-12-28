from base64 import urlsafe_b64decode
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from threading import Barrier

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError

from backend.database.trips import Contact, DemoNotification, Trip
from backend.database.users import User
from backend.schemas.common import Point
from backend.schemas.trips import TripStart
from backend.services import auth_service, housekeeping, trip_service
from backend.tests.test_auth import count, delete_account, register

BAZAAR = {"lat": 53.8086, "lon": -1.4715}
ON_THE_WAY = {"lat": 53.8011, "lon": -1.5098}
FURTHER_ON = {"lat": 53.8052, "lon": -1.4887}
LONDON = {"lat": 51.5, "lon": -0.1}
NO_MESSAGE = "Demo: no message was sent."
ORIGIN = "http://localhost:8010"

MINUTE = timedelta(minutes=1)
HOUR = timedelta(hours=1)
DAY = timedelta(days=1)


@pytest.fixture
def her(client, clock):
    """The browser of a signed-in user."""
    register(client)
    return client


@pytest.fixture
def stranger(app, her):
    """The browser of another signed-in user."""
    other = TestClient(app)
    register(other, email="b@example.org")
    return other


@pytest.fixture
def guest(app, her):
    """Someone without an account, such as the person who got the link."""
    return TestClient(app)


@pytest.fixture
def start(her, clock):
    """Start a trip that should arrive in one hour."""

    def start_trip(browser=her, **more):
        details = {
            "destination_name": "Khyber Bazaar",
            "destination": BAZAAR,
            "expected_arrival": (clock.now + HOUR).isoformat(),
        }
        return browser.post("/api/trips/start", json=details | more)

    return start_trip


@pytest.fixture
def keep_house(app, clock):
    return lambda: housekeeping.run_jobs(app.state.session_factory, clock.now)


def check_in(browser, **body):
    return browser.post("/api/trips/checkin", json=body)


def current(browser):
    response = browser.get("/api/trips/current")
    assert response.status_code == 200
    return response.json()


def history(browser):
    response = browser.get("/api/trips")
    assert response.status_code == 200
    return response.json()


def add_contact(browser, name="Sana", phone="07700 900123"):
    response = browser.post("/api/contacts", json={"name": name, "phone": phone})
    assert response.status_code == 201
    return response.json()


def token_of(response) -> str:
    return response.json()["share_url"].rpartition("/")[2]


def open_link(browser, token):
    return browser.get(f"/api/shared-trips/{token}")


def assert_error(response, status, code):
    assert (response.status_code, response.json()["detail"]["code"]) == (status, code)
    assert response.json()["detail"]["message"]


def saved_trip(db) -> Trip:
    db.rollback()  # see what the app has saved since the last look
    return db.scalars(select(Trip)).one()


def assert_nothing_shared(db):
    trip = saved_trip(db)
    assert trip.share_token_hash is None
    assert trip.share_location is False
    assert trip.shared_since is None
    assert (trip.last_point_at, trip.last_point_lat, trip.last_point_lon) == (None,) * 3
    assert trip.last_checkin_at is None or trip.ended_at is None


# Start


def test_start_returns_the_trip(her, start):
    response = start()
    assert response.status_code == 201
    trip = response.json()
    assert trip.pop("share_url") is None
    assert trip == current(her)
    assert trip | {"id": ""} == {
        "id": "",
        "destination_name": "Khyber Bazaar",
        "destination": BAZAAR,
        "expected_arrival": "2026-01-15T08:00:00Z",
        "status": "active",
        "share_enabled": False,
        "share_location": False,
        "notify_contact": False,
        "contact_id": None,
        "demo_notification": None,
        "shared_since": None,
        "last_checkin_at": None,
        "last_location": None,
    }


def test_there_is_no_current_trip_before_the_start(her):
    assert current(her) is None
    assert history(her) == []


def test_a_trip_past_midnight(her, start, clock):
    clock.now = datetime(2026, 1, 15, 23, 50, tzinfo=UTC)  # 23:50 in Leeds
    response = start(expected_arrival="2026-01-16T00:20:00+00:00")
    assert response.status_code == 201
    assert response.json()["expected_arrival"] == "2026-01-16T00:20:00Z"
    clock.now = datetime(2026, 1, 16, 0, 19, 59, tzinfo=UTC)
    assert current(her)["status"] == "active"
    clock.now = datetime(2026, 1, 16, 0, 20, tzinfo=UTC)
    assert current(her)["status"] == "overdue"


BAD_ARRIVALS = [
    "2026-01-15T06:59:00Z",  # past
    "2026-01-15T07:00:00Z",  # now
    "2026-01-15T11:59:00+05:00",  # past, although the clock on the wall looks later
    "2026-01-15T08:00:00",  # no offset
    "2026-01-16",
    "2026-01-16T07:00:01Z",  # more than 24 hours
    "0001-01-01T00:00:00+14:00",
    "9999-12-31T23:59:59-12:00",
    None,
]


@pytest.mark.parametrize("arrival", BAD_ARRIVALS)
def test_start_refuses_a_wrong_arrival_time(start, db, arrival):
    assert_error(start(expected_arrival=arrival), 422, "invalid_input")
    assert count(db, Trip) == 0


def test_a_trip_may_take_24_hours(start, clock):
    assert start(expected_arrival=(clock.now + DAY).isoformat()).status_code == 201


def test_a_destination_outside_leeds_is_refused(start, db):
    assert_error(start(destination=LONDON), 422, "outside_area")
    assert count(db, Trip) == 0


@pytest.mark.parametrize("name", ["", "   ", "x" * 121])
def test_the_destination_needs_a_name(start, name):
    assert_error(start(destination_name=name), 422, "invalid_input")


def test_only_one_trip_at_a_time(her, start, clock):
    start()
    assert_error(start(), 409, "trip_active")
    clock.now += HOUR + 12 * HOUR - timedelta(seconds=1)
    assert current(her)["status"] == "overdue"
    assert_error(start(), 409, "trip_active")
    clock.now += timedelta(seconds=1)  # closed now, although no housekeeping ran
    assert start().status_code == 201
    assert [trip["status"] for trip in history(her)] == ["active", "closed"]


def test_a_new_trip_can_start_after_the_arrival(her, start):
    start()
    her.post("/api/trips/complete")
    assert start().status_code == 201


def test_two_people_can_travel_at_the_same_time(start, stranger):
    assert start().status_code == start(stranger).status_code == 201


@pytest.mark.parametrize("path", ["trips", "trips/current", "contacts"])
def test_trips_and_contacts_do_not_stay_on_a_shared_device(her, start, path):
    start()
    response = her.get(f"/api/{path}")
    assert response.status_code == 200
    assert response.headers.get_list("Cache-Control") == ["no-store"]


# At the same moment


def test_many_starts_at_the_same_moment_make_one_trip(app, her, start, db):
    together = Barrier(6)

    def press_start(_):
        browser = TestClient(app, cookies=her.cookies)
        together.wait()
        return start(browser).status_code

    with ThreadPoolExecutor(6) as pool:
        assert sorted(pool.map(press_start, range(6))) == [201] + [409] * 5
    assert count(db, Trip) == 1


def test_the_database_itself_allows_one_open_trip(start, db):
    start()
    first = saved_trip(db)
    copy = {column.name: getattr(first, column.name) for column in Trip.__table__.columns} | {"id": "another"}
    db.add(Trip(**copy))
    with pytest.raises(IntegrityError):
        db.flush()


@pytest.mark.parametrize("end", ["complete", "stop-sharing"])
def test_a_check_in_at_the_same_moment_leaves_no_point_behind(app, her, start, db, clock, end):
    start(share_enabled=True, share_location=True)
    user_id = saved_trip(db).user_id
    db.rollback()
    with app.state.session_factory() as slow_request, ThreadPoolExecutor(1) as pool:
        trip = trip_service.find_trip_to_change(slow_request, user_id, clock.now)
        ending = pool.submit(her.post, f"/api/trips/{end}")
        with pytest.raises(TimeoutError):
            ending.result(timeout=0.3)  # it waits for the check-in
        trip_service.check_in(trip, clock.now, Point(**ON_THE_WAY), None)
        slow_request.commit()
        assert ending.result(timeout=5).status_code == 200
    assert_nothing_shared(db)


@pytest.fixture
def request_during(app, db):
    """Send a request while another one has changed something and not saved it yet."""

    def send(change, request):
        with app.state.session_factory() as slow_request, ThreadPoolExecutor(1) as pool:
            change(slow_request)
            waiting = pool.submit(request)
            with pytest.raises(TimeoutError):
                waiting.result(timeout=0.3)
            slow_request.commit()
            return waiting.result(timeout=5)

    return send


def test_a_position_that_waited_for_the_stop_is_refused(her, start, db, clock, request_during):
    start(share_enabled=True, share_location=True)
    user_id = saved_trip(db).user_id
    db.rollback()

    def stop_sharing(slow_request):
        trip_service.stop_sharing(trip_service.find_trip_to_change(slow_request, user_id, clock.now))

    response = request_during(stop_sharing, lambda: check_in(her, location=ON_THE_WAY))
    assert_error(response, 422, "location_sharing_off")
    assert_nothing_shared(db)


CHANGES = {
    "start": lambda her, start: start(),
    "check in": lambda her, start: check_in(her),
    "add a contact": lambda her, start: her.post("/api/contacts", json={"name": "Sana"}),
}


@pytest.mark.parametrize("change", CHANGES.values(), ids=CHANGES)
def test_a_change_that_waited_while_the_account_was_deleted(her, start, db, request_during, change):
    user_id = db.scalar(select(User.id))
    db.rollback()
    response = request_during(lambda slow: auth_service.erase_account(slow, user_id), lambda: change(her, start))
    assert_error(response, 401, "sign_in_required")
    assert count(db, Trip) == count(db, Contact) == 0


def test_only_an_open_trip_is_reported_as_one(db, clock, monkeypatch):
    monkeypatch.setattr(trip_service, "begin_change", lambda db, user_id: None)
    details = TripStart(destination_name="Khyber Bazaar", destination=BAZAAR, expected_arrival=clock.now + HOUR)
    with pytest.raises(IntegrityError):
        trip_service.start_trip(db, "nobody", details, clock.now)


def test_a_change_to_a_contact_that_waited_while_it_was_deleted(her, db, request_during):
    contact = add_contact(her)
    response = request_during(
        lambda slow: trip_service.delete_contact(slow, slow.get(Contact, contact["id"])),
        lambda: her.put(f"/api/contacts/{contact['id']}", json={"name": "Sana K"}),
    )
    assert_error(response, 404, "not_found")
    assert count(db, Contact) == 0


# Check in


def test_check_in_needs_a_trip(her, start):
    assert_error(check_in(her), 404, "not_found")
    start()
    assert her.post("/api/trips/complete").status_code == 200
    assert_error(check_in(her), 404, "not_found")


def test_check_in_without_a_location(her, start, clock):
    start()
    clock.now += 10 * MINUTE
    response = check_in(her)
    assert response.status_code == 200
    assert response.json() == current(her)
    assert response.json()["last_checkin_at"] == "2026-01-15T07:10:00Z"
    assert response.json()["last_location"] is None


def test_a_location_is_refused_when_location_sharing_is_off(her, start, db, clock):
    start(share_enabled=True)
    later = (clock.now + 2 * HOUR).isoformat()
    assert_error(check_in(her, location=ON_THE_WAY, expected_arrival=later), 422, "location_sharing_off")
    trip = saved_trip(db)
    assert (trip.last_point_lat, trip.last_checkin_at) == (None, None)
    assert trip.expected_arrival == clock.now + HOUR


def test_only_the_last_point_is_kept(her, start, db, clock):
    start(share_enabled=True, share_location=True)
    check_in(her, location=ON_THE_WAY)
    clock.now += 10 * MINUTE
    trip = check_in(her, location=FURTHER_ON).json()
    assert trip["last_location"] == FURTHER_ON | {"at": "2026-01-15T07:10:00Z"}
    everything = str([db.execute(text(f"select * from {table}")).all() for table in ("trips", "demo_notifications")])
    assert str(FURTHER_ON["lat"]) in everything
    assert str(ON_THE_WAY["lat"]) not in everything


def test_an_older_point_keeps_its_own_time(her, start, clock):
    # Otherwise the shared page would say that she is still where she was ten minutes ago.
    start(share_enabled=True, share_location=True)
    check_in(her, location=ON_THE_WAY)
    clock.now += 10 * MINUTE
    trip = check_in(her).json()
    assert trip["last_checkin_at"] == "2026-01-15T07:10:00Z"
    assert trip["last_location"] == ON_THE_WAY | {"at": "2026-01-15T07:00:00Z"}


@pytest.mark.parametrize("change", [{"lat": 91}, {"lon": -181}, {"lat": None}, {"lat": "here"}])
def test_check_in_refuses_a_point_that_is_not_on_earth(her, start, change):
    start(share_enabled=True, share_location=True)
    assert_error(check_in(her, location=ON_THE_WAY | change), 422, "invalid_input")


def test_check_in_refuses_a_point_that_is_not_a_number(her, start):
    start(share_enabled=True, share_location=True)
    for number in ("NaN", "Infinity"):
        body = f'{{"location": {{"lat": {number}, "lon": -1.55}}}}'
        response = her.post("/api/trips/checkin", content=body, headers={"Content-Type": "application/json"})
        assert_error(response, 422, "invalid_input")


def test_check_in_can_move_the_arrival_time(her, start, clock):
    start()
    clock.now += HOUR + 5 * MINUTE
    assert current(her)["status"] == "overdue"
    trip = check_in(her, expected_arrival="2026-01-15T13:20:00+05:00").json()
    assert (trip["status"], trip["expected_arrival"]) == ("active", "2026-01-15T08:20:00Z")
    clock.now += 15 * MINUTE
    assert current(her)["status"] == "overdue"


def test_check_in_alone_does_not_move_the_arrival_time(her, start, clock):
    start()
    clock.now += HOUR
    assert check_in(her).json()["status"] == "overdue"


@pytest.mark.parametrize("arrival", BAD_ARRIVALS[:-1])
def test_check_in_refuses_a_wrong_arrival_time(her, start, db, clock, arrival):
    start()
    assert_error(check_in(her, expected_arrival=arrival), 422, "invalid_input")
    assert saved_trip(db).expected_arrival == clock.now + HOUR
    assert saved_trip(db).last_checkin_at is None


# Complete and close


def test_complete(her, start, clock, keep_house):
    trip_id = start().json()["id"]
    response = her.post("/api/trips/complete")
    assert response.status_code == 200
    assert (response.json()["id"], response.json()["status"]) == (trip_id, "completed")
    assert current(her) is None
    assert_error(her.post("/api/trips/complete"), 404, "not_found")
    clock.now += 2 * DAY
    keep_house()
    assert [trip["status"] for trip in history(her)] == ["completed"]


def test_a_forgotten_trip_closes_after_12_hours(her, start, db, clock, keep_house):
    start(share_enabled=True, share_location=True)
    check_in(her, location=ON_THE_WAY)
    clock.now += HOUR + 12 * HOUR - timedelta(seconds=1)
    keep_house()
    assert current(her)["status"] == "overdue"
    clock.now += timedelta(seconds=1)

    def assert_closed():
        assert current(her) is None
        [trip] = history(her)
        assert (trip["status"], trip["share_enabled"], trip["share_location"]) == ("closed", False, False)
        for path in ("checkin", "complete", "share", "stop-sharing"):
            assert_error(her.post(f"/api/trips/{path}", json={}), 404, "not_found")

    assert_closed()  # before housekeeping
    keep_house()
    assert_closed()
    assert_nothing_shared(db)


# The link


def test_the_link_is_random_and_stored_hashed(her, start, db):
    response = start(share_enabled=True)
    token = token_of(response)
    assert len(urlsafe_b64decode(token + "=")) == 32
    assert saved_trip(db).share_token_hash == sha256(token.encode()).hexdigest()
    for later in (her.get("/api/trips/current"), her.get("/api/trips"), check_in(her)):
        assert token not in later.text
        assert "share_url" not in later.text


@pytest.mark.parametrize(
    "headers, base",
    [
        ({"Origin": "http://127.0.0.1:5183"}, "http://127.0.0.1:5183"),
        ({"Host": "evil.example", "X-Forwarded-Host": "evil.example"}, ORIGIN),
    ],
)
def test_the_link_starts_with_one_of_our_own_addresses(her, start, headers, base):
    her.headers.update(headers)
    response = start(share_enabled=True)
    assert response.json()["share_url"] == f"{base}/t/{token_of(response)}"


def test_the_shared_page_shows_the_trip_and_no_person(her, start, guest, clock):
    contact = add_contact(her)
    started = start(share_enabled=True, share_location=True, notify_contact=True, contact_id=contact["id"])
    link = token_of(started)
    clock.now += 10 * MINUTE
    check_in(her, location=ON_THE_WAY)
    response = open_link(guest, link)
    assert response.status_code == 200
    assert response.json() == {
        "destination_name": "Khyber Bazaar",
        "destination": BAZAAR,
        "expected_arrival": "2026-01-15T08:00:00Z",
        "status": "active",
        "last_location": ON_THE_WAY | {"at": "2026-01-15T07:10:00Z"},
    }
    for private in ("Amina", "amina", "Sana", "2345678", contact["id"], started.json()["id"]):
        assert private not in response.text
    clock.now += HOUR
    assert open_link(guest, link).json()["status"] == "overdue"


def test_the_shared_page_has_no_check_in_when_location_is_off(her, start, guest, clock):
    link = token_of(start(share_enabled=True))
    clock.now += 10 * MINUTE
    check_in(her)
    response = open_link(guest, link)
    assert set(response.json()) == {"destination_name", "destination", "expected_arrival", "status", "last_location"}
    assert response.json()["last_location"] is None
    assert "07:10" not in response.text


def test_location_sharing_needs_a_link(start, db):
    assert_error(start(share_location=True), 422, "invalid_input")
    assert count(db, Trip) == 0


def close_by_clock(her, clock):
    clock.now += 13 * HOUR


ENDINGS = {
    "stop": lambda her, clock: her.post("/api/trips/stop-sharing"),
    "completion": lambda her, clock: her.post("/api/trips/complete"),
    "closing": close_by_clock,
}


@pytest.mark.parametrize("end", ENDINGS.values(), ids=ENDINGS)
def test_the_link_and_the_point_end_with_the_trip(her, start, guest, db, clock, keep_house, end):
    link = token_of(start(share_enabled=True, share_location=True))
    check_in(her, location=ON_THE_WAY)
    assert open_link(guest, link).status_code == 200
    end(her, clock)
    ended = open_link(guest, link)
    assert_error(ended, 404, "not_found")
    keep_house()
    assert_nothing_shared(db)
    assert str(ON_THE_WAY["lat"]) not in her.get("/api/trips").text
    # Nobody can tell from the reply whether there ever was a trip.
    for other in ("A" * 43, "1", "%00", "%ff", "a/b", "", "x" * 5000):
        unknown = open_link(guest, other)
        assert unknown.status_code == 404
        assert unknown.json() == ended.json()
        assert unknown.headers == ended.headers


def test_deleting_the_trip_ends_the_link(her, start, guest):
    started = start(share_enabled=True)
    assert her.delete(f"/api/trips/{started.json()['id']}").status_code == 204
    assert open_link(guest, token_of(started)).status_code == 404
    assert current(her) is None


def test_stop_sharing_keeps_the_trip_going(her, start, clock):
    start(share_enabled=True, share_location=True)
    check_in(her, location=ON_THE_WAY)
    clock.now += 10 * MINUTE
    response = her.post("/api/trips/stop-sharing")
    assert response.status_code == 200
    trip = response.json()
    assert trip == current(her)
    assert trip["status"] == "active"
    assert (trip["share_enabled"], trip["share_location"]) == (False, False)
    # Only the place was for others. She still sees when she checked in.
    assert (trip["last_checkin_at"], trip["last_location"]) == ("2026-01-15T07:00:00Z", None)
    assert_error(check_in(her, location=ON_THE_WAY), 422, "location_sharing_off")
    assert her.post("/api/trips/stop-sharing").status_code == 200


def test_sharing_again_makes_a_new_link(her, start, guest):
    old = token_of(start(share_enabled=True, share_location=True))
    assert_error(her.post("/api/trips/share", json={}), 409, "invalid_input")
    assert open_link(guest, old).status_code == 200
    her.post("/api/trips/stop-sharing")

    response = her.post("/api/trips/share", json={})
    assert response.status_code == 200
    assert (response.json()["share_enabled"], response.json()["share_location"]) == (True, False)
    new = token_of(response)
    assert open_link(guest, new).status_code == 200
    assert open_link(guest, old).status_code == 404


def test_she_can_see_that_her_link_was_replaced(her, start, clock):
    start(share_enabled=True, share_location=True)
    before = current(her)
    assert before["shared_since"] == "2026-01-15T07:00:00Z"
    clock.now += 10 * MINUTE
    assert current(her) == before
    # Someone else picks up her phone.
    assert her.post("/api/trips/stop-sharing").json()["shared_since"] is None
    made = her.post("/api/trips/share", json={"share_location": True}).json()
    assert made["shared_since"] == "2026-01-15T07:10:00Z"
    clock.now += 10 * MINUTE
    assert current(her) == before | {"shared_since": "2026-01-15T07:10:00Z"}


def test_a_link_never_shows_a_point_from_before_it_was_made(her, start, guest, clock):
    start(share_enabled=True, share_location=True)
    clock.now += 10 * MINUTE
    her.post("/api/trips/stop-sharing")
    link = token_of(her.post("/api/trips/share", json={"share_location": True}))
    # A check-in for the old link that was sent first and arrives late.
    clock.now -= MINUTE
    assert check_in(her, location=ON_THE_WAY).status_code == 200
    assert open_link(guest, link).json()["last_location"] is None
    clock.now += MINUTE
    check_in(her, location=FURTHER_ON)
    assert open_link(guest, link).json()["last_location"] == FURTHER_ON | {"at": "2026-01-15T07:10:00Z"}


def test_sharing_can_begin_on_the_way(her, start, guest):
    start()
    response = her.post("/api/trips/share", json={"share_location": True})
    check_in(her, location=ON_THE_WAY)
    assert open_link(guest, token_of(response)).json()["last_location"]["lat"] == ON_THE_WAY["lat"]


def test_the_shared_page_is_never_kept_or_listed(start, guest):
    link = token_of(start(share_enabled=True))
    for response in (open_link(guest, link), open_link(guest, "unknown")):
        assert response.headers["Cache-Control"] == "no-store"
        assert response.headers["X-Robots-Tag"] == "noindex"


def test_guessing_links_is_limited_for_one_address(app, her, start, guest):
    link = token_of(start(share_enabled=True))
    replies = [open_link(guest, f"guess-{n}") for n in range(61)]
    assert [reply.status_code for reply in replies] == [404] * 60 + [429]
    assert_error(replies[-1], 429, "rate_limited")
    assert replies[-1].headers["Cache-Control"] == "no-store"
    assert replies[-1].headers["X-Robots-Tag"] == "noindex"
    # Someone on the same Wi-Fi must not lock out the person she trusts.
    assert open_link(guest, link).status_code == 200
    elsewhere = TestClient(app, client=("198.51.100.7", 50000))
    assert open_link(elsewhere, "guess").status_code == 404
    assert "198.51.100.7" not in str(app.state.shared_trip_limiter._hits)


def test_opening_a_working_link_does_not_count(app, start, guest):
    link = token_of(start(share_enabled=True))
    assert {open_link(guest, link).status_code for _ in range(61)} == {200}
    assert app.state.shared_trip_limiter._hits == {}


# The simulated alert


@pytest.fixture
def start_with_alert(her, start):
    def start_trip(**more):
        return start(notify_contact=True, contact_id=add_contact(her)["id"], **more)

    return start_trip


def test_the_alert_is_recorded_15_minutes_after_the_arrival_time(her, start_with_alert, db, clock, keep_house):
    assert start_with_alert().json()["notify_contact"] is True
    clock.now += HOUR + 15 * MINUTE - timedelta(seconds=1)
    keep_house()
    assert current(her)["demo_notification"] is None
    clock.now += timedelta(seconds=1)
    keep_house()
    notice = {"message": NO_MESSAGE, "recorded_at": "2026-01-15T08:15:00Z", "status": "not_sent"}
    assert current(her)["demo_notification"] == notice
    clock.now += MINUTE
    keep_house()
    assert count(db, DemoNotification) == 1
    assert current(her)["demo_notification"] == notice
    her.post("/api/trips/complete")
    assert history(her)[0]["demo_notification"] == notice


def test_process_trips_returns_the_new_alerts_once(start_with_alert, db, clock):
    start_with_alert()
    clock.now += HOUR + 15 * MINUTE
    [alert] = trip_service.process_trips(db, clock.now)
    assert alert.message == NO_MESSAGE
    assert trip_service.process_trips(db, clock.now) == []


def test_no_alert_unless_she_asked_for_it(her, start, db, clock, keep_house):
    start(contact_id=add_contact(her)["id"])
    clock.now += HOUR + 20 * MINUTE
    keep_house()
    assert count(db, DemoNotification) == 0


def test_no_alert_for_a_trip_that_has_ended(her, start_with_alert, db, clock, keep_house):
    start_with_alert()
    her.post("/api/trips/complete")
    clock.now += HOUR + 20 * MINUTE
    keep_house()
    start_with_alert()
    clock.now += 13 * HOUR
    keep_house()
    assert count(db, DemoNotification) == 0


def test_a_later_arrival_time_brings_no_second_alert(her, start_with_alert, db, clock, keep_house):
    start_with_alert()
    clock.now += HOUR + 15 * MINUTE
    keep_house()
    trip = check_in(her, expected_arrival=(clock.now + HOUR).isoformat()).json()
    assert trip["status"] == "active"
    assert trip["demo_notification"]["message"] == NO_MESSAGE
    clock.now += HOUR + 15 * MINUTE
    keep_house()
    assert current(her)["status"] == "overdue"
    assert count(db, DemoNotification) == 1


def test_a_later_arrival_time_moves_the_alert(her, start_with_alert, db, clock, keep_house):
    start_with_alert()
    clock.now += HOUR + 10 * MINUTE
    check_in(her, expected_arrival=(clock.now + HOUR).isoformat())
    clock.now += HOUR + 14 * MINUTE
    keep_house()
    assert count(db, DemoNotification) == 0
    clock.now += MINUTE
    keep_house()
    assert count(db, DemoNotification) == 1


def test_a_contact_id_that_is_not_real_text_is_refused(her, start):
    body = '{"contact_id": "\\ud800", "destination_name": "Khyber Bazaar", "expected_arrival": "2026-01-15T08:00:00Z",'
    body += ' "destination": {"lat": 53.8086, "lon": -1.4715}}'
    response = her.post("/api/trips/start", content=body, headers={"Content-Type": "application/json"})
    assert_error(response, 422, "invalid_input")


def test_the_alert_needs_a_contact(start, db):
    response = start(notify_contact=True)
    assert_error(response, 422, "invalid_input")
    assert "contact" in response.json()["detail"]["message"]
    assert count(db, Trip) == 0


def test_a_contact_deleted_on_the_way(her, start_with_alert, db, clock, keep_house):
    contact_id = start_with_alert().json()["contact_id"]
    assert her.delete(f"/api/contacts/{contact_id}").status_code == 204
    trip = current(her)
    assert (trip["status"], trip["contact_id"], trip["notify_contact"]) == ("active", None, False)
    clock.now += HOUR + 15 * MINUTE
    keep_house()
    assert current(her)["status"] == "overdue"
    assert count(db, DemoNotification) == 0


# History


def test_the_history_has_no_check_in_points(her, start):
    start(share_enabled=True, share_location=True)
    check_in(her, location=ON_THE_WAY)
    [trip] = history(her)
    assert set(trip) == {
        "id", "destination_name", "destination", "expected_arrival", "status",
        "share_enabled", "share_location", "notify_contact", "contact_id", "demo_notification",
    }
    assert (trip["share_enabled"], trip["share_location"]) == (True, True)
    assert str(ON_THE_WAY["lat"]) not in str(trip)


def test_the_history_starts_with_the_newest_trip(her, start, clock):
    for name, hours in (("First", 20), ("Second", 1), ("Third", 5)):
        start(destination_name=name, expected_arrival=(clock.now + hours * HOUR).isoformat())
        her.post("/api/trips/complete")
        clock.now += MINUTE
    assert [trip["destination_name"] for trip in history(her)] == ["Third", "Second", "First"]


def test_a_trip_of_someone_else_is_not_found(her, stranger, start, db):
    trip_id = start().json()["id"]
    assert_error(stranger.delete(f"/api/trips/{trip_id}"), 404, "not_found")
    assert stranger.delete(f"/api/trips/{trip_id}").json() == stranger.delete("/api/trips/unknown").json()
    for path in ("checkin", "complete", "share", "stop-sharing"):
        assert_error(stranger.post(f"/api/trips/{path}", json={}), 404, "not_found")
    assert current(stranger) is None
    assert history(stranger) == []
    assert current(her)["id"] == trip_id


@pytest.mark.parametrize("completed", [True, False])
def test_finished_trips_are_deleted_after_30_days(her, start_with_alert, db, clock, keep_house, completed):
    start_with_alert()
    if completed:
        her.post("/api/trips/complete")
        ended_at = clock.now
    else:
        ended_at = clock.now + 13 * HOUR
        clock.now += HOUR + 15 * MINUTE
    keep_house()
    clock.now = ended_at + 30 * DAY - timedelta(seconds=1)
    keep_house()
    assert count(db, Trip) == 1
    clock.now += timedelta(seconds=1)
    keep_house()
    assert count(db, Trip) == count(db, DemoNotification) == 0
    assert count(db, Contact) == 1


def test_an_old_trip_is_deleted_also_when_the_app_was_off(start, db, clock, keep_house):
    assert start().status_code == 201
    clock.now += 60 * DAY
    keep_house()
    assert count(db, Trip) == 0


# Contacts


def test_contacts(her):
    sana = add_contact(her)
    assert sana | {"id": ""} == {"id": "", "name": "Sana", "phone": "+447700900123", "email": None}
    amna = add_contact(her, name="  Amna ", phone=None)
    assert (amna["name"], amna["phone"]) == ("Amna", None)
    assert her.get("/api/contacts").json() == [amna, sana]

    changed = her.put(f"/api/contacts/{sana['id']}", json={"name": "Sana K", "phone": "+44 7700 900124", "email": " Sana@Example.org "})
    assert changed.status_code == 200
    assert changed.json() == {"id": sana["id"], "name": "Sana K", "phone": "+447700900124", "email": "sana@example.org"}
    assert her.delete(f"/api/contacts/{amna['id']}").status_code == 204
    assert her.get("/api/contacts").json() == [changed.json()]


@pytest.mark.parametrize(
    "typed, stored",
    [
        ("07700 900123", "+447700900123"),
        ("07700-900123", "+447700900123"),
        ("(0113) 496 0000", "+441134960000"),
        ("+92 301 2345678", "+923012345678"),
        ("0092 301 2345678", "+923012345678"),
        ("۰۷۷۰۰ ۹۰۰۱۲۳", "+447700900123"),
        ("\u202a+92\u00a0301\u20112345678\u202c", "+923012345678"),  # pasted from a phone's contact list
        ("+1 (202) 555-0123", "+12025550123"),
        ("", None),
        ("  ", None),
        (None, None),
    ],
)
def test_phone_numbers_are_stored_in_one_form(her, typed, stored):
    assert add_contact(her, phone=typed)["phone"] == stored


@pytest.mark.parametrize(
    "typed",
    ["1122", "hello", "07700 9001", "07700 9001234", "7700900123", "07700 900123 home", "+", "+44 07700 900123",
     "+0 301 2345678", "+1234567890123456", "0770+0900123", "x" * 500, 3012345678],
)
def test_what_cannot_be_a_phone_number_is_refused(her, db, typed):
    contact = add_contact(her)
    assert_error(her.post("/api/contacts", json={"name": "Amna", "phone": typed}), 422, "invalid_input")
    assert_error(her.put(f"/api/contacts/{contact['id']}", json={"name": "Amna", "phone": typed}), 422, "invalid_input")
    assert her.get("/api/contacts").json() == [contact]


@pytest.mark.parametrize("name", ["", "  ", "x" * 81])
def test_a_contact_needs_a_name(her, name):
    assert_error(her.post("/api/contacts", json={"name": name}), 422, "invalid_input")


def test_a_contact_of_someone_else_is_not_found(her, stranger, start, db):
    contact = add_contact(her)
    path = f"/api/contacts/{contact['id']}"
    assert_error(stranger.put(path, json={"name": "Mine now"}), 404, "not_found")
    assert_error(stranger.delete(path), 404, "not_found")
    assert_error(start(stranger, contact_id=contact["id"]), 404, "not_found")
    assert stranger.get("/api/contacts").json() == []
    assert her.get("/api/contacts").json() == [contact]
    assert count(db, Trip) == 0


# Export and erase


@pytest.fixture
def export(her, clock, monkeypatch):
    monkeypatch.setattr(trip_service, "get_now", lambda: clock.now)
    return lambda: her.get("/api/account/export")


def test_the_export_has_trips_and_contacts_and_no_link(her, stranger, start, db, export):
    contact = add_contact(her)
    link = token_of(start(share_enabled=True, share_location=True, notify_contact=True, contact_id=contact["id"]))
    check_in(her, location=ON_THE_WAY)
    add_contact(stranger, name="Someone else's friend")
    response = export()
    assert response.json()["contacts"] == [contact]
    [trip] = response.json()["trips"]
    assert trip == {
        "id": current(her)["id"],
        "destination_name": "Khyber Bazaar",
        "destination": BAZAAR,
        "started_at": "2026-01-15T07:00:00Z",
        "expected_arrival": "2026-01-15T08:00:00Z",
        "ended_at": None,
        "status": "active",
        "share_enabled": True,
        "share_location": True,
        "notify_contact": True,
        "contact_id": contact["id"],
        "demo_notification": None,
        "shared_since": "2026-01-15T07:00:00Z",
        "last_checkin_at": "2026-01-15T07:00:00Z",
        "last_location": ON_THE_WAY | {"at": "2026-01-15T07:00:00Z"},
    }
    assert link not in response.text
    assert saved_trip(db).share_token_hash not in response.text


def test_the_export_knows_that_a_trip_has_closed(her, start, clock, keep_house, export):
    start(share_enabled=True, share_location=True)
    check_in(her, location=ON_THE_WAY)
    clock.now += 14 * HOUR
    before_housekeeping = export().json()["trips"]
    [trip] = before_housekeeping
    assert (trip["status"], trip["ended_at"]) == ("closed", "2026-01-15T20:00:00Z")
    assert (trip["share_enabled"], trip["share_location"], trip["shared_since"]) == (False, False, None)
    assert (trip["last_checkin_at"], trip["last_location"]) == (None, None)
    keep_house()
    assert export().json()["trips"] == before_housekeeping


def test_the_export_of_a_completed_trip(her, start, clock, export):
    start()
    clock.now += 10 * MINUTE
    her.post("/api/trips/complete")
    [trip] = export().json()["trips"]
    assert (trip["status"], trip["ended_at"]) == ("completed", "2026-01-15T07:10:00Z")


def test_deleting_the_account_removes_everything(her, stranger, start, start_with_alert, guest, db, clock, keep_house):
    link = token_of(start_with_alert(share_enabled=True, share_location=True))
    check_in(her, location=ON_THE_WAY)
    start(stranger, contact_id=add_contact(stranger)["id"])
    clock.now += HOUR + 15 * MINUTE
    keep_house()
    assert (count(db, Trip), count(db, Contact), count(db, DemoNotification)) == (2, 2, 1)
    assert delete_account(her).status_code == 204
    assert open_link(guest, link).status_code == 404
    assert count(db, DemoNotification) == 0
    stranger_id = db.scalar(select(User.id))
    assert db.scalars(select(Trip.user_id)).all() == [stranger_id]
    assert db.scalars(select(Contact.user_id)).all() == [stranger_id]
