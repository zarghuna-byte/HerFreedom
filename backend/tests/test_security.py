import asyncio
import json
import logging
import re
import urllib.error
import urllib.request
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import pytest
from fastapi import FastAPI, Request, Response
from fastapi.responses import FileResponse
from fastapi.routing import iter_route_contexts
from fastapi.testclient import TestClient
from pydantic import BaseModel
from sqlalchemy import update

from backend.api.body_limit import MAX_BODY_BYTES
from backend.api.crash_log import crash_report
from backend.api.deps import CurrentUser, Moderator, OptionalUser, client_address
from backend.api.security_headers import SecurityHeadersMiddleware
from backend.database.users import User
from backend.main import create_app
from backend.tests.conftest import free_port, running_server, server_command

ACCOUNT = {"email": "amina@example.org", "password": "a long test password", "display_name": "Amina"}

# Every route a guest may use. All others must answer 401 to a guest.
# When you add a public route, add a line here and make sure it shows nothing personal.
PUBLIC_ROUTES = {
    ("GET", "/api/health"),
    ("HEAD", "/api/health"),
    ("POST", "/api/auth/register"),
    ("POST", "/api/auth/login"),
    ("POST", "/api/auth/logout"),
    ("GET", "/api/places/search"),
    ("POST", "/api/facilities/nearby"),  # a search: the position is in the body, not in the address
    ("GET", "/api/facilities/{facility_id}"),
    ("GET", "/api/emergency-contacts"),
    ("POST", "/api/reports"),
    ("GET", "/api/reports"),
    ("POST", "/api/routes/compare"),
    ("GET", "/api/map/incidents"),
    ("GET", "/api/map/hotspots"),
    ("GET", "/api/map/layers"),
    ("GET", "/api/map/facilities"),
    ("GET", "/api/map/collisions"),
    ("GET", "/api/support-directory"),
    ("GET", "/api/alert-service"),  # whether the server can send email, and nothing about anybody
    # Published research: totals, police records without names, and the models made from them.
    ("GET", "/api/models/metrics"), ("GET", "/api/models/hotspots"), ("GET", "/api/models/anomalies"),
    ("GET", "/api/models/casualties"), ("GET", "/api/models/explore"), ("POST", "/api/models/predict/severity"),
    ("GET", "/api/research/harassment"), ("GET", "/api/research/transport-safety"),
    ("POST", "/api/map/area-summary"),  # a POST, so that the point is not in the address
    ("GET", "/api/shared-trips/{token:path}"),  # the token in the link is the permission
    ("POST", "/api/chatbot/message"),
    ("GET", "/api/dashboard/summary"),  # her own trip and routes are added only for a signed-in user
    ("GET", "/api/insights"),
    ("GET", "/api/insights/reports.csv"),
    # Unknown API paths. They answer 404.
    *((method, "/api/{path:path}") for method in ("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")),
    # The built frontend: its files, and index.html for every page.
    ("GET", "/"),
}


# Who may use which route


def registered_routes(app: FastAPI) -> Iterator[tuple[str, str]]:
    for route in iter_route_contexts(app.routes):
        for method in route.methods or ["ANY"]:
            yield method, route.path
    # FastAPI keeps the built frontend apart from the other routes.
    for group in app.router._low_priority_routes:
        for route in group.routes:
            yield "GET", route.path


@pytest.fixture
def full_app(settings, tmp_path, monkeypatch) -> FastAPI:
    """The app with a built frontend, so that every kind of route is there."""
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<title>SheRoute</title>")
    monkeypatch.setattr("backend.main.FRONTEND_DIST", dist)
    return create_app(settings)


def test_every_route_is_public_on_purpose_or_needs_an_account(full_app):
    routes = set(registered_routes(full_app))
    assert PUBLIC_ROUTES <= routes, "The public list names a route that does not exist."
    private = routes - PUBLIC_ROUTES
    assert ("GET", "/api/auth/me") in private
    with TestClient(full_app) as guest:
        answers = {
            (method, path): guest.request(method, re.sub(r"{[^}]*}", "1", path)).status_code
            for method, path in private
        }
    assert {route: status for route, status in answers.items() if status != 401} == {}


def test_the_route_check_sees_routes_from_routers(full_app):
    # If FastAPI changes how it stores routes, the check above must not pass by seeing none.
    assert {("DELETE", "/api/account"), ("POST", "/api/auth/login"), ("GET", "/")} <= set(registered_routes(full_app))


def test_a_signed_in_user_is_refused_on_every_moderation_route(full_app):
    routes = {(method, path) for method, path in registered_routes(full_app) if path.startswith("/api/moderation")}
    assert {("GET", "/api/moderation/reports"), ("POST", "/api/moderation/reports/{report_id}")} <= routes
    with TestClient(full_app) as user:
        user.post("/api/auth/register", json=ACCOUNT)
        answers = {
            (method, path): user.request(method, re.sub(r"{[^}]*}", "1", path)).status_code for method, path in routes
        }
    assert {route: status for route, status in answers.items() if status != 403} == {}


@pytest.fixture
def probes(app, client):
    @app.get("/moderators-only")
    def moderators_only(user: Moderator):
        return user.email

    @app.get("/members-only")
    def members_only(user: CurrentUser):
        return user.email

    @app.get("/anyone")
    def anyone(user: OptionalUser):
        return user and user.email


def test_guests_users_and_moderators(client, db, probes):
    def statuses():
        return [client.get(path).status_code for path in ("/anyone", "/members-only", "/moderators-only")]

    assert statuses() == [200, 401, 401]
    assert client.get("/anyone").json() is None

    client.post("/api/auth/register", json=ACCOUNT)
    assert statuses() == [200, 200, 403]
    assert client.get("/anyone").json() == ACCOUNT["email"]
    assert client.get("/moderators-only").json()["detail"]["code"] == "not_allowed"

    db.execute(update(User).values(role="moderator"))
    db.commit()
    assert statuses() == [200, 200, 200]


@pytest.mark.parametrize("cookie", ["", "unknown", "%00", "x" * 5000])
def test_a_made_up_session_is_a_guest(client, cookie):
    assert client.get("/api/auth/me", headers={"Cookie": f"sheroute_session={cookie}"}).status_code == 401


# A page of one account, in a browser where another account is signed in

# Public routes that also show or keep something for a signed-in user.
PARTLY_PERSONAL = {("GET", "/api/dashboard/summary"), ("POST", "/api/routes/compare")}


@pytest.fixture
def two_accounts(client):
    """Amina signs in, and then Zara does in another tab. Gives the header that the page of each of them sends."""
    ids = [
        client.post("/api/auth/register", json=ACCOUNT | {"email": f"{name}@example.org"}).json()["id"]
        for name in ("amina", "zara")
    ]
    return [{"X-SheRoute-Account": account_id} for account_id in ids]


def test_no_personal_route_answers_the_page_of_another_account(app, client, db, two_accounts):
    amina, zara = two_accounts
    routes = set(registered_routes(app)) - PUBLIC_ROUTES | PARTLY_PERSONAL
    assert {("POST", "/api/trips/checkin"), ("DELETE", "/api/account"), ("GET", "/api/contacts")} <= routes

    answers = {
        (method, path): client.request(method, re.sub(r"{[^}]*}", "1", path), headers=amina) for method, path in routes
    }
    assert {route: answer.text for route, answer in answers.items() if answer.status_code != 409} == {}
    message = "Another account is signed in on this device now. To go on with your own, please sign in again."
    for answer in answers.values():
        assert answer.json() == {"detail": {"code": "account_changed", "message": message}}

    assert client.get("/api/auth/me").json()["id"] == zara["X-SheRoute-Account"]
    assert db.query(User).count() == 2


def test_the_page_of_another_account_changes_nothing(client, two_accounts):
    amina, zara = two_accounts
    here, there = {"lat": 53.802, "lon": -1.51}, {"lat": 53.81, "lon": -1.50}
    arrival = (datetime.now(UTC) + timedelta(hours=1)).isoformat()
    trip = {"destination_name": "Saddar", "destination": there, "expected_arrival": arrival}
    assert client.patch("/api/account/preferences", json={"route_history": True}, headers=zara).status_code == 200
    assert client.post("/api/trips/start", json=trip, headers=zara).status_code == 201

    before = client.get("/api/account/export", headers=zara).json()
    for method, path, body in [
        ("POST", "/api/trips/checkin", {}),
        ("POST", "/api/trips/complete", None),
        ("POST", "/api/contacts", {"name": "Sana"}),
        ("POST", "/api/routes/compare", {"origin": here, "destination": there}),
        ("PATCH", "/api/account/preferences", {"route_history": False}),
        ("DELETE", "/api/account", {"password": ACCOUNT["password"]}),
    ]:
        assert client.request(method, path, json=body, headers=amina).status_code == 409, path
    assert client.get("/api/account/export", headers=zara).json() == before


def test_the_right_account_a_request_without_one_and_a_guest_are_served_as_before(client, two_accounts, probes):
    amina, zara = two_accounts

    def statuses(headers):
        paths = ("/anyone", "/members-only", "/moderators-only")
        return [client.get(path, headers=headers).status_code for path in paths]

    assert statuses(zara) == statuses({}) == [200, 200, 403]
    assert statuses(amina) == [409, 409, 409]
    client.post("/api/auth/logout")
    assert statuses(amina) == [200, 401, 401]


def test_signing_out_on_the_page_of_another_account_signs_out_the_device(client, two_accounts):
    """She wants nobody to be signed in here when she goes. Her own session ended when the other one began."""
    amina, _ = two_accounts
    assert client.post("/api/auth/logout", headers=amina).status_code == 204
    assert client.get("/api/auth/me").status_code == 401


# Requests from other websites


@pytest.mark.parametrize("origin", ["https://evil.example", "null", "http://localhost:8010.evil.example", ""])
@pytest.mark.parametrize(
    "method, path",
    [
        ("POST", "/api/auth/register"),
        ("POST", "/api/auth/logout"),
        ("PATCH", "/api/account/preferences"),
        ("DELETE", "/api/account"),
        ("POST", "/api/account/password"),
        ("PUT", "/api/not-built-yet"),
    ],
)
def test_changes_from_a_foreign_origin_are_refused(client, method, path, origin):
    response = client.request(method, path, json=ACCOUNT, headers={"Origin": origin})
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "bad_origin"
    assert "frame-ancestors 'none'" in response.headers["Content-Security-Policy"]


def test_a_foreign_origin_cannot_end_a_session(client):
    client.post("/api/auth/register", json=ACCOUNT)
    client.post("/api/auth/logout", headers={"Origin": "https://evil.example"})
    assert client.get("/api/auth/me").status_code == 200


@pytest.mark.parametrize("headers", [{"Origin": "http://localhost:8010"}, {}])
def test_changes_from_our_own_pages_and_tools_are_allowed(client, headers):
    assert client.post("/api/auth/register", json=ACCOUNT, headers=headers).status_code == 201


def test_reading_is_not_limited_by_origin(client):
    assert client.get("/api/health", headers={"Origin": "https://evil.example"}).status_code == 200


# Requests that are too large


def send_chunks(app: FastAPI, chunks: list[bytes], to: str = "POST /api/reports", **headers: str) -> tuple[Response, int]:
    """Send a report in pieces, like a server gets it. Gives the reply and how many pieces were read."""
    method, path = to.split()
    sent = {"content-type": "application/json", **{name.replace("_", "-"): value for name, value in headers.items()}}
    scope = {
        "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "scheme": "http", "method": method,
        "path": path, "raw_path": path.encode(), "query_string": b"", "root_path": "",
        "headers": [(name.encode(), value.encode()) for name, value in sent.items()],
        "client": ("203.0.113.9", 50000), "server": ("testserver", 80),
    }
    left = list(chunks)
    reply = Response()

    async def receive():
        if not left:
            await asyncio.Event().wait()  # everything is sent, and the browser stays for the reply
        return {"type": "http.request", "body": left.pop(0), "more_body": bool(left)}

    async def send(message):
        if message["type"] == "http.response.start":
            reply.status_code, reply.raw_headers = message["status"], message["headers"]
        else:
            reply.body += message.get("body", b"")

    asyncio.run(app(scope, receive, send))
    return reply, len(chunks) - len(left)


def report_of(size: int) -> bytes:
    """A good report with spaces around it, so that it has this many bytes."""
    report = {"category": "other", "point": {"lat": 53.81, "lon": -1.50}, "happened_on": "2026-01-14", "time": "14:37"}
    return json.dumps(report).encode().ljust(size)


def assert_too_long(reply) -> None:
    assert reply.status_code == 413
    assert json.loads(reply.body) == {
        "detail": {
            "code": "invalid_input", "message": "What you sent is too long. Please make it shorter and try again.",
        }
    }
    assert "frame-ancestors 'none'" in reply.headers["Content-Security-Policy"]
    assert reply.headers["Cache-Control"] == "no-store"


KILOBYTE = b" " * 1024


@pytest.mark.parametrize("chunks, headers, most_read", [
    ([KILOBYTE] * 1000, {"content_length": str(MAX_BODY_BYTES + 1)}, 0),  # refused before anything is read
    ([KILOBYTE] * 1000, {"content_length": "9" * 5000}, 65),
    ([KILOBYTE] * 1000, {}, 65),
    ([KILOBYTE] * 1000, {"content_length": "10"}, 65),
    ([KILOBYTE] * 1000, {"content_length": "ten"}, 65),
    ([KILOBYTE] * 64 + [b"x"], {}, 65),
])
def test_a_request_that_is_too_large_is_not_read_to_its_end(app, client, clock, chunks, headers, most_read):
    reply, read = send_chunks(app, chunks, **headers)
    assert_too_long(reply)
    assert read <= most_read
    # The next person is served as always.
    assert send_chunks(app, [report_of(200)])[0].status_code == 201


def test_a_long_body_for_a_page_leaves_no_error_in_the_log(app, tmp_path):
    """A page is on its way while the body still arrives, so the size is noticed too late for a 413."""
    page = tmp_path / "page.html"
    page.write_text("<p>A page</p>" * 100_000)

    @app.get("/probe")
    def probe():
        return FileResponse(page)

    reply, _ = send_chunks(app, [KILOBYTE] * 1000, to="GET /probe")  # an error would come out here
    assert (reply.status_code, reply.body) == (200, page.read_bytes())


def test_what_is_over_the_limit_is_thrown_away_when_a_page_is_asked_for(app):
    @app.get("/probe")
    async def probe(request: Request):
        return {"read": len(await request.body())}

    reply, _ = send_chunks(app, [KILOBYTE] * 1000, to="GET /probe")
    assert json.loads(reply.body) == {"read": MAX_BODY_BYTES}


@pytest.mark.parametrize("headers", [{}, {"content_length": str(MAX_BODY_BYTES)}])
def test_a_request_of_exactly_the_largest_size_is_read(app, client, clock, headers):
    body = report_of(MAX_BODY_BYTES)
    reply, _ = send_chunks(app, [body[:1000], body[1000:]], **headers)
    assert reply.status_code == 201


@pytest.mark.parametrize("as_codes", [True, False])  # an emoji is 12 bytes when it is written as two \uXXXX codes
@pytest.mark.parametrize("letter", ["م", "🌙"])
def test_the_longest_report_in_any_script_is_small_enough(client, clock, letter, as_codes):
    report = json.loads(report_of(0)) | {"description": letter * 1000, "supporting_text": letter * 500}
    body = json.dumps(report, ensure_ascii=as_codes).encode()
    reply = client.post("/api/reports", content=body, headers={"Content-Type": "application/json"})
    assert reply.status_code == 201


def test_a_foreign_origin_is_refused_before_the_size_is_looked_at(app, client):
    reply, read = send_chunks(app, [KILOBYTE] * 1000, origin="https://evil.example", content_length="1024000")
    assert (reply.status_code, json.loads(reply.body)["detail"]["code"], read) == (403, "bad_origin", 0)


# Nothing from the API stays on a shared device


@pytest.mark.parametrize("path", ["/api/health", "/api/nope", "/api/auth/me"])
def test_api_replies_are_not_stored(client, path):
    assert client.get(path).headers["cache-control"] == "no-store"


def test_refused_and_crashed_requests_are_not_stored_either(app):
    @app.get("/probe")
    def probe():
        raise RuntimeError

    with TestClient(app, raise_server_exceptions=False) as client:
        refused = client.post("/api/auth/logout", headers={"Origin": "https://evil.example"})
        crashed = client.get("/probe")
    assert (refused.status_code, crashed.status_code) == (403, 500)
    assert refused.headers["cache-control"] == crashed.headers["cache-control"] == "no-store"


def test_a_route_can_choose_its_own_cache_rule():
    app = FastAPI()
    app.add_middleware(SecurityHeadersMiddleware, tile_host="https://tile.openstreetmap.org")

    @app.get("/api/snapshot")
    def snapshot(response: Response):
        response.headers["Cache-Control"] = "public, max-age=3600"

    assert TestClient(app).get("/api/snapshot").headers.get_list("cache-control") == ["public, max-age=3600"]


def test_pages_may_be_stored(full_app):
    with TestClient(full_app) as client:
        assert "no-store" not in client.get("/", headers={"Accept": "text/html"}).headers.get("cache-control", "")


# Who a rate limit counts


@pytest.mark.parametrize(
    "host, counted_as",
    [
        ("203.0.113.9", "203.0.113.9"),
        ("2001:db8:1:2:aaaa::1", "2001:db8:1:2::/64"),
        ("2001:db8:1:2:bbbb::2", "2001:db8:1:2::/64"),
        ("2001:db8:1:3::1", "2001:db8:1:3::/64"),
        ("fe80::1%en0", "fe80::/64"),
        ("::ffff:203.0.113.9", "203.0.113.9"),  # IPv4 written as IPv6: not one network for everybody
        ("testclient", "testclient"),
    ],
)
def test_client_address(host, counted_as):
    assert client_address(Request({"type": "http", "client": (host, 50000)})) == counted_as


def test_client_address_can_be_missing(client):
    assert client_address(Request({"type": "http", "client": None})) == ""


def test_a_header_cannot_choose_the_address_that_is_limited(tmp_path):
    port = free_port()
    base = f"http://127.0.0.1:{port}"
    body = json.dumps({"email": "amina@example.org", "password": "not the password"}).encode()
    statuses = []
    with running_server(server_command("start", port), base, tmp_path):
        for number in range(12):
            headers = {"Content-Type": "application/json", "X-Forwarded-For": f"203.0.113.{number}"}
            with pytest.raises(urllib.error.HTTPError) as error:
                urllib.request.urlopen(urllib.request.Request(f"{base}/api/auth/login", body, headers))
            statuses.append(error.value.code)
            error.value.close()
    assert statuses == [401] * 10 + [429] * 2


# Crash logs


class Trip(BaseModel):
    minutes: int


def crashing_app() -> FastAPI:
    """The real app plus routes that crash with a visitor's words in the error."""
    app = create_app()

    @app.get("/crash/response")
    def wrong_response(words: str) -> Trip:
        return {"minutes": words}

    @app.get("/crash/model")
    def wrong_model(words: str):
        Trip(minutes=words)

    @app.get("/crash/chain")
    def chain(words: str):
        try:
            raise KeyError(words)
        except KeyError as error:
            error.add_note(words)
            raise RuntimeError(words) from error

    @app.get("/crash/group")
    async def group(words: str):
        raise ExceptionGroup(words, [ValueError(words)])

    async def background_work(words: str):
        raise LookupError(words)

    @app.get("/crash/task")
    async def task(words: str):
        asyncio.create_task(background_work(words))

    @app.get("/crash/callback")
    async def callback(words: str):
        asyncio.get_running_loop().call_soon(int, words)

    return app


def test_crash_logs_name_the_error_and_the_code_but_never_the_values(tmp_path):
    port = free_port()
    base = f"http://127.0.0.1:{port}"
    command = server_command("start", port).replace("backend.main:create_app", f"{__name__}:crashing_app")
    with running_server(command, base, tmp_path) as log_path:
        for path in ("response", "model", "chain", "group"):
            with pytest.raises(urllib.error.HTTPError) as error:
                urllib.request.urlopen(f"{base}/crash/{path}?words=private-words")
            assert error.value.code == 500
            error.value.close()
        for path in ("task", "callback"):
            urllib.request.urlopen(f"{base}/crash/{path}?words=private-words").close()
    log = log_path.read_text()
    assert log.count("Exception in ASGI application") == 4
    assert log.count("A background task failed") == 2
    for name in ("ResponseValidationError", "ValidationError", "KeyError", "RuntimeError", "ExceptionGroup", "ValueError", "LookupError"):
        assert re.search(rf"^\s*[\w.]*\b{name}$", log, re.MULTILINE), name
    for function in ("wrong_model", "chain", "group", "background_work"):
        assert re.search(rf'test_security\.py", line \d+, in {function}$', log, re.MULTILINE), function
    assert "private-words" not in log
    assert "/crash/" not in log
    assert "127.0.0.1" not in log.partition("Uvicorn running on")[2].partition("\n")[2]


def test_every_logger_hides_error_messages(app, caplog):
    try:
        raise ValueError("private-" + "words")
    except ValueError:
        logging.getLogger("any.library").exception("A job failed")
    assert "A job failed" in caplog.text
    assert "ValueError" in caplog.text
    assert "test_every_logger_hides_error_messages" in caplog.text
    assert "private-words" not in caplog.text


class EmptyError(Exception):
    """Counts as false, because its length is 0."""

    def __len__(self) -> int:
        return 0


def test_an_error_that_counts_as_false_is_hidden_too(app, caplog):
    logger = logging.getLogger("any.library")
    try:
        raise EmptyError("private-" + "words")
    except EmptyError as error:
        logger.exception("First")
        logger.error("Second", exc_info=error)
        try:
            raise RuntimeError from error
        except RuntimeError:
            logger.exception("Third")
    assert len(re.findall(r"\.EmptyError$", caplog.text, re.MULTILINE)) == 3
    assert "private-words" not in caplog.text


def test_a_log_line_may_say_that_there_is_no_error(app, caplog):
    logging.getLogger("any.library").error("A plain line", exc_info=False)
    assert caplog.messages == ["A plain line"]


def test_crash_report_survives_errors_that_point_at_each_other():
    inner = ValueError()
    group = ExceptionGroup("", [inner])
    inner.__context__ = group  # Starlette does this when it unpacks a group
    report = crash_report(inner)
    assert report.count("ValueError") == report.count("ExceptionGroup") == 1
