"""Keeps error messages out of the server log: a message can repeat what a visitor typed."""

import asyncio
import logging
import traceback
from typing import Any

logger = logging.getLogger(__name__)


def crash_report(error: BaseException) -> str:
    """The type and stack frames of an error and of the errors behind it, without their messages."""
    parts: list[str] = []
    seen: set[int] = set()  # errors can point back at each other
    waiting = [error]
    while waiting:
        current = waiting.pop()
        if id(current) in seen:
            continue
        seen.add(id(current))
        frames = "".join(traceback.format_tb(current.__traceback__))
        parts.append(f"{frames}{type(current).__module__}.{type(current).__qualname__}")
        if current.__cause__ is not None:
            waiting.append(current.__cause__)
        elif current.__context__ is not None and not current.__suppress_context__:
            waiting.append(current.__context__)
        if isinstance(current, BaseExceptionGroup):
            waiting.extend(current.exceptions)
    return "\n\nBehind it:\n".join(parts)


def make_safe_record(*args, **kwargs) -> logging.LogRecord:
    record = logging.LogRecord(*args, **kwargs)
    # Usually three values. An error with a length of 0 can arrive as itself, and False means no error.
    error = record.exc_info[1] if isinstance(record.exc_info, tuple) else record.exc_info
    if isinstance(error, BaseException):
        record.exc_text = crash_report(error)
        record.exc_info = None
    return record


def hide_error_messages() -> None:
    """Covers every logger, because the web server and the libraries log crashes on their own."""
    logging.setLogRecordFactory(make_safe_record)


def log_background_error(loop: asyncio.AbstractEventLoop, context: dict[str, Any]) -> None:
    error = context.get("exception")
    logger.error(context["message"] if error is None else "A background task failed", exc_info=error)


def hide_background_error_messages() -> None:
    """Call this inside the running server. Python's own text for a failed task repeats the error's message."""
    asyncio.get_running_loop().set_exception_handler(log_background_error)
