import json
import os
import re
import subprocess
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated

import anyio
import pytest
from fastapi import Depends, FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import Column, MetaData, Table, create_engine, insert, select, text
from sqlalchemy.exc import StatementError
from sqlalchemy.orm import Session

from backend.api.errors import ApiError
from backend.config import REPO_ROOT, Settings
from backend.db import UTCDateTime, get_db, get_now, make_engine
from backend.geo.area import LEEDS_BBOX, cell_key, in_leeds, snap_to_cell
from backend.main import create_app
from backend.schemas.common import Point, evidence_level
from backend.services.rate_limit import RateLimiter
from backend.services.report_service import SENSITIVE
from backend.tests.conftest import TEST_SECRET, free_port, run_make, running_server, server_command

BROWSER = {"Accept": "text/html,application/xhtml+xml,*/*;q=0.8"}


def test_health(client): assert client.get("/api/health").json() == {"status": "ok"}
def test_evidence_level(): assert [evidence_level(x) for x in (None, 0, .01, .4, .8)] == ["none", "none", "low", "partial", "high"]
def test_area(): assert in_leeds(Point(lat=53.81, lon=-1.50)) and not in_leeds(Point(lat=51.5, lon=-0.1))
def test_snap_is_coarse_and_stable(): p = snap_to_cell(Point(lat=53.81234, lon=-1.49322)); assert p == snap_to_cell(p) and p.lat != 53.81234
def test_error_shape(client): assert set(client.get("/api/nope").json()["detail"]) == {"code", "message"}


def test_health_answers_head_requests(client):
    response = client.head("/api/health")
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/json"


# Evidence


@pytest.mark.parametrize("coverage", [float("nan"), -0.01, -1.0, float("-inf")])
def test_a_coverage_that_makes_no_sense_is_no_evidence(coverage):
    assert evidence_level(coverage) == "none"


# Area and cells


def test_snap_keeps_the_cell_everywhere_in_the_area():
    left, bottom, right, top = LEEDS_BBOX
    for i in range(101):
        point = Point(lat=bottom + (top - bottom) * i / 100, lon=left + (right - left) * i / 100)
        centre = snap_to_cell(point)
        assert cell_key(centre) == cell_key(point)
        assert snap_to_cell(centre) == centre
        assert abs(centre.lat - point.lat) <= 0.00126
        assert abs(centre.lon - point.lon) <= 0.00126


def test_the_frontend_has_the_same_area():
    source = (REPO_ROOT / "frontend" / "src" / "services" / "area.ts").read_text(encoding="utf-8")
    values = re.search(r"LEEDS: Bounds = { west: (.+), south: (.+), east: (.+), north: (.+) };", source)
    assert tuple(map(float, values.groups())) == LEEDS_BBOX


def test_the_frontend_is_tested_with_the_real_cells():
    """The browser snaps a point before it sends it. Its tests use this file."""
    vectors = json.loads((REPO_ROOT / "frontend" / "src" / "content" / "cell-vectors.json").read_text(encoding="utf-8"))
    assert len(vectors) >= 10
    for vector in vectors:
        assert snap_to_cell(Point(**vector["point"])).model_dump() == vector["centre"]


def test_the_frontend_knows_the_sensitive_categories():
    """The form explains when these reports become public."""
    code = (REPO_ROOT / "frontend" / "src" / "services" / "reports.ts").read_text(encoding="utf-8")
    listed = re.search(r"const SENSITIVE: Category\[\] = \[(.*?)\]", code)[1]
    assert set(re.findall(r'"(\w+)"', listed)) == SENSITIVE


def test_points_in_one_cell_become_the_same_point():
    assert snap_to_cell(Point(lat=53.8101, lon=-1.4999)) == snap_to_cell(Point(lat=53.8124, lon=-1.4976))
    assert cell_key(Point(lat=53.8101, lon=-1.4999)) != cell_key(Point(lat=53.8126, lon=-1.4999))


# Time and database


@pytest.fixture
def moments():
    table = Table("moments", MetaData(), Column("at", UTCDateTime))
    engine = create_engine("sqlite://")
    table.create(engine)
    with engine.connect() as connection:
        yield connection, table
    engine.dispose()


def test_utc_datetime_keeps_the_same_instant(moments):
    connection, table = moments
    noon_in_leeds = datetime(2026, 1, 15, 12, 0, tzinfo=timezone(timedelta(hours=5)))
    connection.execute(insert(table).values(at=noon_in_leeds))
    stored = connection.execute(select(table.c.at)).scalar_one()
    assert stored == noon_in_leeds
    assert stored.utcoffset() == timedelta(0)
    assert stored.hour == 7


def test_utc_datetime_rejects_a_time_without_an_offset(moments):
    connection, table = moments
    with pytest.raises(StatementError, match="needs a time zone"):
        connection.execute(insert(table).values(at=datetime(2026, 1, 15, 12, 0)))


def test_utc_datetime_allows_an_empty_value(moments):
    connection, table = moments
    connection.execute(insert(table).values(at=None))
    assert connection.execute(select(table.c.at)).scalar_one() is None


async def threads_of_the_server() -> int:
    return int(anyio.to_thread.current_default_thread_limiter().total_tokens)


def test_no_request_has_to_wait_for_a_database_connection(tmp_path):
    engine = make_engine(f"sqlite:///{tmp_path / 'many.db'}")
    threads = anyio.run(threads_of_the_server)
    assert engine.pool.size() >= threads
    with ThreadPoolExecutor(1) as opener:
        # More than threads, because a request keeps its connection while it waits for a thread.
        connections = [opener.submit(engine.connect).result(timeout=5) for _ in range(3 * threads)]
        for connection in connections:
            assert connection.scalar(text("PRAGMA foreign_keys")) == 1
            connection.close()
    engine.dispose()


def test_a_database_in_memory_still_works():
    engine = make_engine("sqlite://")
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE words (word TEXT)"))
        connection.execute(text("INSERT INTO words VALUES ('kept')"))
    with engine.connect() as connection:
        assert connection.scalar(text("SELECT word FROM words")) == "kept"
        assert connection.scalar(text("PRAGMA foreign_keys")) == 1
    engine.dispose()


@pytest.fixture
def usual_umask():
    """New files are readable for every account of the computer, as on most of them."""
    before = os.umask(0o022)
    yield
    os.umask(before)


only_posix = pytest.mark.skipif(os.name == "nt", reason="Windows has no such file modes or links.")


@only_posix
@pytest.mark.parametrize("exists_already", [False, True])
def test_other_accounts_of_the_computer_cannot_read_the_database(tmp_path, usual_umask, exists_already):
    file = tmp_path / "private.db"
    if exists_already:
        file.touch()
        assert file.stat().st_mode & 0o777 == 0o644
    engine = make_engine(f"sqlite:///{file}")
    with engine.connect() as connection:
        connection.execute(text("CREATE TABLE words (word TEXT)"))
        connection.commit()
        connection.execute(text("INSERT INTO words VALUES ('private')"))
        # During a change, SQLite keeps a second file with the old content.
        modes = {path.name: oct(path.stat().st_mode & 0o777) for path in tmp_path.iterdir()}
    engine.dispose()
    assert modes == {"private.db": "0o600", "private.db-journal": "0o600"}


@only_posix
def test_a_link_to_a_database_that_does_not_exist_yet_works(tmp_path, usual_umask):
    link, target = tmp_path / "link.db", tmp_path / "target.db"
    link.symlink_to(target)
    engine = make_engine(f"sqlite:///{link}")
    engine.connect().close()
    engine.dispose()
    assert link.is_symlink()
    assert target.stat().st_mode & 0o777 == 0o600


def test_an_address_that_begins_with_file_makes_no_second_file(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    engine = make_engine("sqlite:///file:named.db?uri=true")
    with engine.connect() as connection:
        connection.execute(text("CREATE TABLE words (word TEXT)"))
    engine.dispose()
    assert [path.name for path in tmp_path.iterdir()] == ["named.db"]


def test_opening_a_database_in_memory_makes_no_file(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    engine = make_engine("sqlite:///:memory:")
    engine.connect().close()
    engine.dispose()
    assert list(tmp_path.iterdir()) == []


def test_now_is_in_utc():
    assert get_now().utcoffset() == timedelta(0)


def test_clock_and_db_fixtures_reach_an_endpoint(app, client, db, clock):
    @app.get("/probe")
    def probe(
        now: Annotated[datetime, Depends(get_now)],
        session: Annotated[Session, Depends(get_db)],
    ):
        return {"now": now, "rows": session.execute(text("select count(*) from probe")).scalar_one()}

    db.execute(text("create table probe (id integer)"))
    db.execute(text("insert into probe values (1)"))
    db.commit()
    clock.now = datetime(2026, 3, 1, 18, 50, tzinfo=UTC)
    assert client.get("/probe").json() == {"now": "2026-03-01T18:50:00+00:00", "rows": 1}


def test_database_errors_hide_the_values(db):
    db.execute(text("create table probe (note text unique)"))
    db.execute(text("insert into probe values (:note)"), {"note": "private words"})
    with pytest.raises(StatementError) as error:
        db.execute(text("insert into probe values (:note)"), {"note": "private words"})
    assert "private words" not in str(error.value)


# Rate limit


def test_rate_limiter_refuses_then_recovers(monkeypatch):
    now = 1000.0
    monkeypatch.setattr("backend.services.rate_limit.monotonic", lambda: now)
    limiter = RateLimiter(2, 60)
    assert [limiter.hit("a"), limiter.hit("a"), limiter.hit("a")] == [True, True, False]
    assert limiter.hit("b")
    now = 1059.9
    assert not limiter.hit("a")
    now = 1060.0
    assert limiter.hit("a")


def test_rate_limiter_forgets_old_keys(monkeypatch):
    now = 1000.0
    monkeypatch.setattr("backend.services.rate_limit.monotonic", lambda: now)
    limiter = RateLimiter(2, 60)
    limiter.hit("old visitor")
    now = 1060.0
    limiter.hit("new visitor")
    assert set(limiter._hits) == {"new visitor"}


def test_rate_limiter_takes_back_only_the_newest_use(monkeypatch):
    now = 1000.0
    monkeypatch.setattr("backend.services.rate_limit.monotonic", lambda: now)
    limiter = RateLimiter(2, 60)
    limiter.take_back("a")  # nothing to take back yet
    limiter.hit("a")
    now = 1030.0
    limiter.hit("a")
    limiter.take_back("a")
    assert [limiter.hit("a"), limiter.hit("a")] == [True, False]
    limiter.take_back("a")
    now = 1060.0  # the use at 1000 no longer counts
    assert [limiter.hit("a"), limiter.hit("a"), limiter.hit("a")] == [True, True, False]


def test_rate_limiter_forgets_a_key_when_its_only_use_is_taken_back():
    limiter = RateLimiter(2, 60)
    limiter.hit("a")
    limiter.take_back("a")
    assert not limiter._hits


# Errors


def assert_error(response, status: int, code: str):
    assert response.status_code == status
    detail = response.json()["detail"]
    assert set(detail) == {"code", "message"}
    assert detail["code"] == code
    assert detail["message"]


@pytest.mark.parametrize("method", ["GET", "POST", "PUT", "PATCH", "DELETE"])
def test_unknown_api_path(client, method):
    assert_error(client.request(method, "/api/nope/deeper", headers=BROWSER), 404, "not_found")


def test_validation_error_is_plain(app, client):
    @app.get("/probe")
    def probe(count: int):
        return count

    response = client.get("/probe", params={"count": "typed-by-user"})
    assert_error(response, 422, "invalid_input")
    assert "typed-by-user" not in response.text
    assert "count" not in response.text


def test_api_error_keeps_its_code_message_and_headers(app, client):
    @app.get("/probe")
    def probe():
        raise ApiError(429, "rate_limited", "Please wait a minute.", headers={"Retry-After": "60"})

    response = client.get("/probe")
    assert response.status_code == 429
    assert response.json() == {"detail": {"code": "rate_limited", "message": "Please wait a minute."}}
    assert response.headers["Retry-After"] == "60"


def test_framework_errors_use_the_same_shape(app, client):
    @app.get("/probe/{status}")
    def probe(status: int):
        raise HTTPException(status, "internal wording")

    for status, code in [(400, "invalid_input"), (401, "sign_in_required"), (403, "not_allowed"), (429, "rate_limited"), (503, "server_error")]:
        response = client.get(f"/probe/{status}")
        assert_error(response, status, code)
        assert "internal wording" not in response.text


def test_a_crash_does_not_leak_details(app):
    @app.get("/probe")
    def probe():
        raise RuntimeError("private detail")

    with TestClient(app, raise_server_exceptions=False) as client:
        response = client.get("/probe")
    assert_error(response, 500, "server_error")
    assert "private detail" not in response.text
    assert "frame-ancestors 'none'" in response.headers["Content-Security-Policy"]


# Headers


def test_security_headers(client):
    for path in ("/api/health", "/api/nope"):
        headers = client.get(path).headers
        policy = dict(part.strip().split(" ", 1) for part in headers["Content-Security-Policy"].split(";"))
        assert policy == {
            "default-src": "'self'",
            "img-src": "'self' data: https://tile.openstreetmap.org",
            "style-src": "'self' 'unsafe-inline'",
            "object-src": "'none'",
            "base-uri": "'self'",
            "form-action": "'self'",
            "frame-ancestors": "'none'",
        }
        assert headers["X-Content-Type-Options"] == "nosniff"
        assert headers["Referrer-Policy"] == "strict-origin-when-cross-origin"


@pytest.mark.parametrize("path", ["/docs", "/redoc", "/openapi.json"])
def test_api_docs_are_off(client, path):
    assert client.get(path).status_code == 404


# Settings


def test_secret_key_is_required(monkeypatch):
    monkeypatch.delenv("SHEROUTE_SECRET_KEY", raising=False)
    with pytest.raises(ValidationError, match="secret_key"):
        Settings(_env_file=None)
    with pytest.raises(ValidationError, match="secret_key") as error:
        Settings(_env_file=None, secret_key="too-short")
    assert "too-short" not in str(error.value)
    assert TEST_SECRET not in repr(Settings(_env_file=None, secret_key=TEST_SECRET))


def test_settings_come_from_the_environment(monkeypatch):
    monkeypatch.setenv("SHEROUTE_SECRET_KEY", TEST_SECRET)
    monkeypatch.setenv("SHEROUTE_ALLOWED_ORIGINS", "http://localhost:1, http://localhost:2")
    monkeypatch.setenv("SHEROUTE_TILE_HOST", "https://tiles.example.org")
    settings = Settings(_env_file=None)
    assert settings.allowed_origins == ["http://localhost:1", "http://localhost:2"]
    assert settings.tile_host == "https://tiles.example.org"


@pytest.mark.parametrize("tile_host", ["tile.openstreetmap.org/{z}/{x}/{y}.png", "https://a.org; script-src *"])
def test_tile_host_must_be_a_plain_host(tile_host):
    with pytest.raises(ValidationError, match="tile_host"):
        Settings(_env_file=None, secret_key=TEST_SECRET, tile_host=tile_host)


# Built frontend


@pytest.fixture
def built_client(settings, tmp_path, monkeypatch):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<title>SheRoute</title>")
    (dist / "assets" / "app.js").write_text("export {}")
    (tmp_path / "private.txt").write_text("private file")
    monkeypatch.setattr("backend.main.FRONTEND_DIST", dist)
    with TestClient(create_app(settings), headers=BROWSER) as client:
        yield client


@pytest.mark.parametrize("path", ["/", "/safe-route", "/shared/some-token"])
def test_pages_get_the_built_app(built_client, path):
    response = built_client.get(path)
    assert response.status_code == 200
    assert "<title>SheRoute</title>" in response.text
    assert "Content-Security-Policy" in response.headers


def test_the_page_of_a_shared_trip_is_not_for_search_engines(built_client):
    headers = built_client.get("/t/some-token").headers
    assert headers["X-Robots-Tag"] == "noindex"
    assert headers["Referrer-Policy"] == "strict-origin"  # no request carries its address
    for path in ("/", "/app/check-in", "/tips"):
        assert "X-Robots-Tag" not in built_client.get(path).headers


def test_built_files_are_served(built_client):
    assert built_client.get("/assets/app.js").text == "export {}"
    assert_error(built_client.get("/assets/old.js", headers={"Accept": "*/*"}), 404, "not_found")


@pytest.mark.parametrize("path", ["/api/nope", "/api/health/extra"])
def test_unknown_api_paths_never_get_the_built_app(built_client, path):
    assert_error(built_client.get(path), 404, "not_found")
    assert_error(built_client.post(path), 404, "not_found")


def test_files_outside_the_build_are_not_served(built_client):
    assert "private file" not in built_client.get("/..%2fprivate.txt").text


# Make targets


@pytest.mark.parametrize("target", ["dev", "start"])
def test_make_runs_the_server_without_an_access_log(target):
    command = server_command(target, 9999)
    assert "--no-access-log" in command
    assert "http://localhost:9999" in command


@pytest.mark.parametrize("target", ["dev", "start"])
@pytest.mark.parametrize(
    "before, after",
    [
        ("ulimit -S -n 256", "4096"),  # as on a Mac
        ("ulimit -S -n 10000", "10000"),  # never lower than it was
        ("ulimit -S -n 256; ulimit -H -n 512", "256"),  # it cannot be raised, and the server starts all the same
    ],
)
def test_make_lets_the_server_open_enough_files(target, before, after):
    first, server, _ = server_command(target, 9999).partition("exec env ")
    assert server  # `exec`, so that Ctrl+C reaches the server itself
    shell = subprocess.run(f"{before}; {first} ulimit -S -n", shell=True, capture_output=True, text=True)
    assert (shell.stdout.strip(), shell.stderr) == (after, "")


def test_a_request_writes_no_ip_or_path_to_the_logs(tmp_path):
    port = free_port()
    base = f"http://127.0.0.1:{port}"
    with running_server(server_command("start", port), base, tmp_path) as log_path:
        with pytest.raises(urllib.error.HTTPError) as error:
            urllib.request.urlopen(f"{base}/api/private-marker?q=private-query")
        assert error.value.code == 404
        error.value.close()
        # Nearby Help sends the position of the user like this.
        search = urllib.request.Request(
            f"{base}/api/facilities/nearby",
            data=json.dumps({"point": {"lat": 53.8123, "lon": -1.5068}}).encode(),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(search) as response:
            assert response.status == 200
    # The first line after start-up names the server's own address. Nothing after it may name a visitor's.
    started, _, after_start = log_path.read_text().partition("Uvicorn running on")
    assert "Application startup complete" in started
    after_start = after_start.partition("\n")[2]
    assert "Shutting down" in after_start
    assert "127.0.0.1" not in after_start
    assert "private-" not in after_start
    assert "53.8123" not in after_start and "-1.5068" not in after_start


def test_env_file_is_created_once(tmp_path):
    for name in ("Makefile", ".env.example"):
        (tmp_path / name).write_text((REPO_ROOT / name).read_text())
    env_file = tmp_path / ".env"
    run_make(".env", cwd=tmp_path)
    first = env_file.read_text()
    settings = Settings(_env_file=env_file)
    assert len(settings.secret_key) == 64
    assert env_file.stat().st_mode & 0o077 == 0
    run_make(".env", cwd=tmp_path)
    run_make("-B", ".env", cwd=tmp_path)
    assert env_file.read_text() == first


def test_example_settings_are_the_defaults(tmp_path, monkeypatch):
    for name in Settings.model_fields:
        monkeypatch.delenv(f"SHEROUTE_{name.upper()}", raising=False)
    monkeypatch.setenv("SHEROUTE_SECRET_KEY", TEST_SECRET)
    example = (REPO_ROOT / ".env.example").read_text()
    listed = tmp_path / "listed.env"
    listed.write_text(example.replace("# SHEROUTE_", "SHEROUTE_"))
    for name in Settings.model_fields:
        assert f"\nSHEROUTE_{name.upper()}=" in listed.read_text()
    # Relative paths start at the project folder, wherever the server is started from.
    monkeypatch.chdir(tmp_path)
    assert Settings(_env_file=listed) == Settings(_env_file=None)


@pytest.mark.parametrize("url", ["sqlite://", "sqlite:///:memory:", "sqlite:////var/data/app.db", "postgresql://db/app"])
def test_other_database_urls_are_kept(url):
    if os.name == "nt" and url.startswith("sqlite:////"):
        pytest.skip("On Windows this is no absolute path.")
    assert Settings(_env_file=None, secret_key=TEST_SECRET, database_url=url).database_url == url


def test_example_tile_settings_agree():
    lines = (REPO_ROOT / ".env.example").read_text().splitlines()
    values = dict(line.split("=", 1) for line in lines if "=" in line and not line.startswith("#"))
    assert values["VITE_TILE_URL"].startswith(values["SHEROUTE_TILE_HOST"] + "/")
