"""Work that must happen without a visitor asking for it, such as erasing old text.

The app runs every job when it starts and then once a minute.
"""

import asyncio
import logging
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager, suppress
from datetime import datetime
from typing import Any

from sqlalchemy.orm import Session, sessionmaker

from backend.db import get_now

SECONDS_BETWEEN_RUNS = 60

logger = logging.getLogger(__name__)

Job = Callable[[Session, datetime], Any]

_jobs: list[Job] = []


def register_job(fn: Job) -> None:
    """Call `fn(db, now)` once a minute, with `now` in UTC. What it returns is ignored.

    Register a function of a module, once, when the module is imported. A job must not commit:
    its changes are saved when it returns, and dropped when it fails. It may run late or twice.
    """
    if fn not in _jobs:
        _jobs.append(fn)


def run_jobs(session_factory: sessionmaker[Session], now: datetime) -> None:
    """Run every job once, each on its own, so that one failure does not touch the others."""
    for job in _jobs:
        try:
            with session_factory() as db:
                job(db, now)
                db.commit()
        except Exception:
            # The log leaves out the error's message. See backend/api/crash_log.py.
            module, name = getattr(job, "__module__", "?"), getattr(job, "__qualname__", "?")
            logger.exception("A housekeeping job failed: %s.%s", module, name)


@asynccontextmanager
async def running(session_factory: sessionmaker[Session]) -> AsyncIterator[None]:
    """Keep the jobs going inside this block. A job that has started is finished before it ends."""
    stop = asyncio.Event()

    async def loop() -> None:
        while not stop.is_set():
            await asyncio.to_thread(run_jobs, session_factory, get_now())
            with suppress(TimeoutError):
                await asyncio.wait_for(stop.wait(), SECONDS_BETWEEN_RUNS)

    task = asyncio.create_task(loop())
    try:
        yield
    finally:
        stop.set()
        await task
