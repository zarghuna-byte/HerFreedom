import time
from functools import partial

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import text

from backend.main import create_app
from backend.services import housekeeping

# Taken before the `quiet_housekeeping` fixture replaces it.
from backend.services.housekeeping import running
from backend.tests.conftest import free_port, running_server, server_command


@pytest.fixture
def jobs(monkeypatch):
    """No jobs but the ones the test registers, and those are gone after it."""
    monkeypatch.setattr(housekeeping, "_jobs", [])


@pytest.fixture
def notes(client, db):
    """A table for the jobs to write in."""
    db.execute(text("create table notes (note text)"))
    db.commit()

    def saved() -> list[str]:
        db.rollback()
        return list(db.scalars(text("select note from notes order by note")))

    return saved


def write_note(db, now):
    db.execute(text("insert into notes values (:note)"), {"note": now.isoformat()})


def fail(db, now):
    raise ValueError("private-" + "words")


def write_then_fail(db, now):
    write_note(db, now)
    fail(db, now)


def run_jobs(app, clock):
    housekeeping.run_jobs(app.state.session_factory, clock.now)


def test_a_job_gets_the_time_and_its_changes_are_saved(app, clock, jobs, notes):
    housekeeping.register_job(write_note)
    run_jobs(app, clock)
    assert notes() == [clock.now.isoformat()]


def test_a_job_registered_twice_runs_once(app, clock, jobs, notes):
    housekeeping.register_job(write_note)
    housekeeping.register_job(write_note)
    run_jobs(app, clock)
    assert len(notes()) == 1


def test_a_failing_job_saves_nothing_and_stops_no_other_job(app, clock, jobs, notes, caplog):
    housekeeping.register_job(write_then_fail)
    housekeeping.register_job(write_note)
    run_jobs(app, clock)
    assert notes() == [clock.now.isoformat()]
    assert f"{__name__}.write_then_fail" in caplog.text
    assert "ValueError" in caplog.text
    assert "private-words" not in caplog.text


def test_a_failing_job_without_a_name_stops_no_other_job(app, clock, jobs, notes, caplog):
    housekeeping.register_job(partial(fail, now="private-words"))
    housekeeping.register_job(write_note)
    run_jobs(app, clock)
    assert notes() == [clock.now.isoformat()]
    assert "A housekeeping job failed" in caplog.text
    assert "private-words" not in caplog.text


def wait_until(condition) -> bool:
    for _ in range(200):
        if condition():
            return True
        time.sleep(0.01)
    return False


def test_the_app_runs_the_jobs_again_and_again_until_it_stops(app, jobs, monkeypatch):
    runs = []

    def job(db, now):
        runs.append(now)

    housekeeping.register_job(job)
    monkeypatch.setattr(housekeeping, "running", running)
    monkeypatch.setattr(housekeeping, "SECONDS_BETWEEN_RUNS", 0.01)
    with TestClient(app):
        assert wait_until(lambda: len(runs) >= 3)
    stopped_at = len(runs)
    time.sleep(0.05)
    assert len(runs) == stopped_at
    assert runs[0].utcoffset().total_seconds() == 0


def test_a_running_job_finishes_before_the_app_stops(app, jobs, monkeypatch):
    steps = []

    def slow_job(db, now):
        steps.append("started")
        time.sleep(0.2)
        db.execute(text("select 1"))
        steps.append("finished")

    housekeeping.register_job(slow_job)
    monkeypatch.setattr(housekeeping, "running", running)
    with TestClient(app):
        assert wait_until(lambda: steps)
    assert steps == ["started", "finished"]


def test_the_loop_is_off_in_tests(app, jobs):
    runs = []

    def job(db, now):
        runs.append(now)

    housekeeping.register_job(job)
    with TestClient(app):
        time.sleep(0.05)
    assert runs == []


def app_with_a_failing_job() -> FastAPI:
    housekeeping.register_job(fail)
    return create_app()


def test_the_real_server_logs_a_failing_job_without_its_message(tmp_path):
    port = free_port()
    command = server_command("start", port).replace("backend.main:create_app", f"{__name__}:app_with_a_failing_job")
    with running_server(command, f"http://127.0.0.1:{port}", tmp_path) as log_path:
        assert wait_until(lambda: "A housekeeping job failed" in log_path.read_text())
    log = log_path.read_text()
    assert f"{__name__}.fail" in log
    assert "ValueError" in log
    assert "private-words" not in log
    assert "Application shutdown complete" in log
