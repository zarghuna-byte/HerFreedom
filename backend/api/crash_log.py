"""Keeps error messages out of the server log: a message can repeat what a visitor typed."""

import logging
import traceback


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
        if current.__cause__:
            waiting.append(current.__cause__)
        elif current.__context__ and not current.__suppress_context__:
            waiting.append(current.__context__)
        if isinstance(current, BaseExceptionGroup):
            waiting.extend(current.exceptions)
    return "\n\nBehind it:\n".join(parts)


def make_safe_record(*args, **kwargs) -> logging.LogRecord:
    record = logging.LogRecord(*args, **kwargs)
    if record.exc_info and record.exc_info[1]:
        record.exc_text = crash_report(record.exc_info[1])
        record.exc_info = None
    return record


def hide_error_messages() -> None:
    """Covers every logger, because the web server and the libraries log crashes on their own."""
    logging.setLogRecordFactory(make_safe_record)
