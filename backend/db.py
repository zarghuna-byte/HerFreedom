"""Database connection, the UTC time column and the app's clock."""

from collections.abc import Iterator
from contextlib import suppress
from datetime import UTC, datetime
from pathlib import Path

from fastapi import Request
from sqlalchemy import DateTime, Dialect, Engine, create_engine, event, inspect, make_url, text
from sqlalchemy.orm import DeclarativeBase, Session
from sqlalchemy.pool import QueuePool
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


# The server answers in 40 threads, but a request also keeps its connection while it waits for a thread.
# With a limit, all threads could wait for a connection and all connections for a thread, and every page
# would stand still. So 40 stay open, and there is no limit (-1) for more at a busy moment.
CONNECTIONS = {"pool_size": 40, "max_overflow": -1}


def make_engine(database_url: str) -> Engine:
    url = make_url(database_url)
    # A database in memory has another kind of pool, without these settings.
    pool = CONNECTIONS if issubclass(url.get_dialect().get_pool_class(url), QueuePool) else {}
    # hide_parameters keeps report and trip details out of error logs.
    engine = create_engine(url, hide_parameters=True, **pool)
    if engine.dialect.name == "sqlite":
        # SQLite ignores foreign keys unless each connection asks for them. It also leaves deleted
        # text readable in the database file unless it is told to overwrite it.
        @event.listens_for(engine, "connect")
        def set_up_connection(connection, _record) -> None:
            connection.execute("PRAGMA foreign_keys=ON")
            connection.execute("PRAGMA secure_delete=ON")

    if engine.dialect.name == "sqlite" and pool and not url.database.startswith("file:"):
        # Only the account that runs the server may read the file. SQLite gives its extra files the same mode.
        # An address that begins with "file:" is not a plain path, and SQLite alone knows how to read it.
        @event.listens_for(engine, "do_connect")
        def keep_file_private(_dialect, _record, arguments, _options) -> None:
            file = Path(arguments[0]).resolve()  # a link can lead to a file that does not exist yet
            # Never open a file that exists. Closing it again would end the locks of the other connections.
            with suppress(FileExistsError):
                file.touch(mode=0o600, exist_ok=False)
            file.chmod(0o600)

    return engine


def add_missing_columns(engine: Engine) -> None:
    """Adds new columns to the tables of an older database. It only ever adds, and never changes or removes."""
    known = inspect(engine)
    quote = engine.dialect.identifier_preparer.quote
    with engine.begin() as connection:
        for table in Base.metadata.sorted_tables:
            present = {column["name"] for column in known.get_columns(table.name)}
            for column in table.columns:
                # A column that must have a value needs a default for the rows that are there already.
                if column.name in present or not (column.nullable or column.server_default is not None):
                    continue
                kind = column.type.compile(engine.dialect)
                default = f" DEFAULT '{column.server_default.arg}' NOT NULL" if column.server_default is not None else ""
                connection.execute(
                    text(f"ALTER TABLE {quote(table.name)} ADD COLUMN {quote(column.name)} {kind}{default}")
                )


def get_db(request: Request) -> Iterator[Session]:
    """FastAPI dependency: one session per request. Endpoints commit their own changes."""
    with request.app.state.session_factory() as session:
        yield session


def get_now() -> datetime:
    """FastAPI dependency: the current time in UTC. Tests replace it."""
    return datetime.now(UTC)
