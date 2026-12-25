"""Database connection, the UTC time column and the app's clock."""

from collections.abc import Iterator
from datetime import UTC, datetime

from fastapi import Request
from sqlalchemy import DateTime, Dialect, Engine, create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session
from sqlalchemy.types import TypeDecorator


class Base(DeclarativeBase):
    """Parent of every table."""


class UTCDateTime(TypeDecorator[datetime]):
    """A time column that is always UTC. SQLite drops offsets, so they are applied here."""

    impl = DateTime
    cache_ok = True

    def process_bind_param(self, value: datetime | None, dialect: Dialect) -> datetime | None:
        if value is None:
            return None
        if value.utcoffset() is None:
            raise ValueError("This time needs a time zone.")
        return value.astimezone(UTC).replace(tzinfo=None)

    def process_result_value(self, value: datetime | None, dialect: Dialect) -> datetime | None:
        return None if value is None else value.replace(tzinfo=UTC)


def make_engine(database_url: str) -> Engine:
    # hide_parameters keeps report and trip details out of error logs.
    engine = create_engine(database_url, hide_parameters=True)
    if engine.dialect.name == "sqlite":
        # SQLite ignores foreign keys unless each connection asks for them. It also leaves deleted
        # text readable in the database file unless it is told to overwrite it.
        @event.listens_for(engine, "connect")
        def set_up_connection(connection, _record) -> None:
            connection.execute("PRAGMA foreign_keys=ON")
            connection.execute("PRAGMA secure_delete=ON")

    return engine


def get_db(request: Request) -> Iterator[Session]:
    """FastAPI dependency: one session per request. Endpoints commit their own changes."""
    with request.app.state.session_factory() as session:
        yield session


def get_now() -> datetime:
    """FastAPI dependency: the current time in UTC. Tests replace it."""
    return datetime.now(UTC)
