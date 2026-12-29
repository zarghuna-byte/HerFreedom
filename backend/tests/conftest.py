import os
import shutil
import signal
import socket
import subprocess
import time
import urllib.error
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager, nullcontext
from datetime import UTC, datetime
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from backend.config import REPO_ROOT, Settings
from backend.db import get_now
from backend.main import create_app
from backend.services import housekeeping

TEST_SECRET = "only-for-tests-0123456789-0123456789"


class Clock:
    """The time the app sees. Set `clock.now` to move it."""

    def __init__(self, now: datetime):
        self.now = now


@pytest.fixture(autouse=True)
def quiet_housekeeping(monkeypatch: pytest.MonkeyPatch) -> None:
    """The app does not start the job loop in tests. Call `housekeeping.run_jobs` instead."""
    monkeypatch.setattr(housekeeping, "running", nullcontext)


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(
        _env_file=None,
        secret_key=TEST_SECRET,
        database_url=f"sqlite:///{tmp_path / 'test.db'}",
    )


@pytest.fixture
def app(settings: Settings, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> FastAPI:
    # A build left in frontend/dist must not change test results.
    monkeypatch.setattr("backend.main.FRONTEND_DIST", tmp_path / "no-build")
    return create_app(settings)


@pytest.fixture
def client(app: FastAPI) -> Iterator[TestClient]:
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def db(client: TestClient) -> Iterator[Session]:
    """A session on the same temporary database that `client` uses."""
    with client.app.state.session_factory() as session:
        yield session


@pytest.fixture
def clock(app: FastAPI) -> Clock:
    test_clock = Clock(datetime(2026, 1, 15, 7, 0, tzinfo=UTC))
    app.dependency_overrides[get_now] = lambda: test_clock.now
    return test_clock


@contextmanager
def running_server(command: str, base_url: str, folder: Path) -> Iterator[Path]:
    """Run the real server with a database in `folder`. Gives the path of its log."""
    env = os.environ | {
        "SHEROUTE_SECRET_KEY": TEST_SECRET,
        "SHEROUTE_DATABASE_URL": f"sqlite:///{folder / 'server.db'}",
    }
    log_path = folder / "server.log"
    with log_path.open("w") as log_file:
        server = subprocess.Popen(
            command, shell=True, cwd=REPO_ROOT, env=env,
            stdout=log_file, stderr=subprocess.STDOUT, start_new_session=True,
        )
        try:
            for _ in range(100):
                try:
                    urllib.request.urlopen(f"{base_url}/api/health").close()
                    break
                except urllib.error.URLError:
                    time.sleep(0.1)
            yield log_path
        finally:
            os.killpg(server.pid, signal.SIGTERM)
            server.wait(timeout=10)


def run_make(*args: str, cwd: Path = REPO_ROOT) -> str:
    if shutil.which("make") is None:
        pytest.skip("This test needs make, which Windows does not have.")
    # `make test` runs these tests, and its own flags must not reach this make.
    env = {k: v for k, v in os.environ.items() if k not in ("MAKEFLAGS", "MFLAGS", "MAKELEVEL")}
    return subprocess.run(["make", *args], cwd=cwd, env=env, check=True, capture_output=True, text=True).stdout


def server_command(target: str, port: int) -> str:
    [command] = [line for line in run_make("-n", target, f"API_PORT={port}").splitlines() if "uvicorn" in line]
    return command


def free_port() -> int:
    with socket.socket() as free:
        free.bind(("127.0.0.1", 0))
        return free.getsockname()[1]
