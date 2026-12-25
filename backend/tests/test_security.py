import logging
import re
import urllib.error
import urllib.request
from collections.abc import Iterator

import pytest
from fastapi import FastAPI
from fastapi.routing import iter_route_contexts
from fastapi.testclient import TestClient
from pydantic import BaseModel
from sqlalchemy import update

from backend.api.crash_log import crash_report
from backend.api.deps import CurrentUser, Moderator, OptionalUser
from backend.database.users import User
from backend.main import create_app
from backend.tests.conftest import running_server
from backend.tests.test_foundation import free_port, server_command

ACCOUNT = {"email": "amina@example.org", "password": "a long test password", "display_name": "Amina"}

# Every route a guest may use. All others must answer 401 to a guest.
# When you add a public route, add a line here and make sure it shows nothing personal.
PUBLIC_ROUTES = {
    ("GET", "/api/health"),
    ("HEAD", "/api/health"),
    ("POST", "/api/auth/register"),
    ("POST", "/api/auth/login"),
    ("POST", "/api/auth/logout"),
    ("POST", "/api/reports"),
    ("GET", "/api/reports"),
    ("GET", "/api/places/search"),
    ("GET", "/api/facilities/nearby"),
    ("GET", "/api/facilities/{facility_id}"),
    ("GET", "/api/emergency-contacts"),
    ("GET", "/api/map/incidents"),
    ("GET", "/api/map/hotspots"),
    ("GET", "/api/map/layers"),
    ("GET", "/api/map/area-summary"),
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


# Requests from other websites


@pytest.mark.parametrize("origin", ["https://evil.example", "null", "http://localhost:8010.evil.example", ""])
@pytest.mark.parametrize(
    "method, path",
    [
        ("POST", "/api/auth/register"),
        ("POST", "/api/auth/logout"),
        ("PATCH", "/api/account/preferences"),
        ("DELETE", "/api/account"),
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
    log = log_path.read_text()
    assert log.count("Exception in ASGI application") == 4
    for name in ("ResponseValidationError", "ValidationError", "KeyError", "RuntimeError", "ExceptionGroup", "ValueError"):
        assert re.search(rf"^\s*[\w.]*\b{name}$", log, re.MULTILINE), name
    for function in ("wrong_model", "chain", "group"):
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


def test_crash_report_survives_errors_that_point_at_each_other():
    inner = ValueError()
    group = ExceptionGroup("", [inner])
    inner.__context__ = group  # Starlette does this when it unpacks a group
    report = crash_report(inner)
    assert report.count("ValueError") == report.count("ExceptionGroup") == 1
