"""Community reports: taking them in, moderation, the public view and erasing texts.

Nothing here commits. The endpoint or the housekeeping loop does that.
"""

import hmac
import secrets
from calendar import monthrange
from datetime import date, datetime, time, timedelta
from hashlib import sha256
from threading import Lock
from zoneinfo import ZoneInfo

from sqlalchemy import and_, func, or_, select, tuple_, update
from sqlalchemy.orm import Session

from backend.database.reports import Category, Report, Status, TimeBand
from backend.geo.area import snap_to_cell
from backend.schemas.reports import Decision, NewReport, PublicReport
from backend.services.housekeeping import register_job
from backend.services.rate_limit import RateLimiter

KARACHI = ZoneInfo("Asia/Karachi")  # the time zone of Peshawar

SENSITIVE = {"street_harassment", "concerning_conditions"}
MIN_SENSITIVE_IN_CELL = 3

REPORTS_PER_HOUR = 5

# How long a text stays after the first decision, and how long when nobody decides.
KEEP_MODERATED_TEXT = timedelta(days=30)
KEEP_PENDING_TEXT = timedelta(days=90)


# Time in Peshawar


def day_in_peshawar(now: datetime) -> date:
    return now.astimezone(KARACHI).date()


def band_of(local_time: time) -> TimeBand:
    if 5 <= local_time.hour < 12:
        return "morning"
    if 12 <= local_time.hour < 17:
        return "afternoon"
    if 17 <= local_time.hour < 21:
        return "evening"
    return "night"


# When each band first begins on a day. A day starts in the night band.
BAND_BEGINS: dict[TimeBand, time] = {
    "night": time(0), "morning": time(5), "afternoon": time(12), "evening": time(17),
}


def is_in_future(report: NewReport, now: datetime) -> bool:
    begins = report.time if report.time_band is None else BAND_BEGINS[report.time_band]
    return datetime.combine(report.happened_on, begins, KARACHI) > now.astimezone(KARACHI)


def is_over_a_year_old(report: NewReport, now: datetime) -> bool:
    day, today = report.happened_on, day_in_peshawar(now)
    return (day.year + 1, day.month, day.day) < (today.year, today.month, today.day)


# Taking reports in


class ReportLimit:
    """Five reports an hour from one address, without keeping the address."""

    def __init__(self) -> None:
        self._limiter = RateLimiter(limit=REPORTS_PER_HOUR, window_s=60 * 60)
        self._salt = b""
        self._salt_day: date | None = None
        self._lock = Lock()

    def allows(self, ip: str, now: datetime) -> bool:
        """Count one report from this address. False means it has sent too many."""
        return self._limiter.hit(hmac.new(self._salt_of(day_in_peshawar(now)), ip.encode(), sha256).hexdigest())

    def _salt_of(self, day: date) -> bytes:
        # The salt is only in memory and is replaced each day. After that nobody, not even with
        # access to the server, can tell which address a key stood for.
        with self._lock:
            if day != self._salt_day:
                self._salt, self._salt_day = secrets.token_bytes(32), day
            return self._salt


def save_report(db: Session, new: NewReport, now: datetime) -> None:
    """Keep the report for review, unless the same one is already there."""
    cell = snap_to_cell(new.point)
    report = Report(
        category=new.category,
        cell_lat=cell.lat,
        cell_lon=cell.lon,
        happened_on=new.happened_on,
        time_band=new.time_band or band_of(new.time),
        description=new.description or None,
        supporting_text=new.supporting_text or None,
        submitted_on=day_in_peshawar(now),
    )
    db.add(report)
    # Written before the check, for two reasons. SQLite then lets no other report in until the
    # commit, so equal reports sent at once cannot all pass. And a duplicate takes as long as a new
    # report, so the time of the reply does not tell that somebody already sent the same.
    db.flush()
    same = select(Report.id).where(
        Report.id != report.id,
        Report.category == report.category,
        Report.cell_lat == report.cell_lat,
        Report.cell_lon == report.cell_lon,
        Report.happened_on == report.happened_on,
        Report.description.is_not_distinct_from(report.description),
        Report.supporting_text.is_not_distinct_from(report.supporting_text),
        Report.text_removed.is_(False),  # what an erased text said is not known any more
    )
    if db.scalar(same.limit(1)):
        db.delete(report)
        db.flush()


# The public view


def public_reports(
    db: Session,
    category: Category | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    time_band: TimeBand | None = None,
) -> list[PublicReport]:
    """The approved reports that everyone may see. Every public feature reads reports from here.

    Sensitive reports are left out unless their cell holds enough of them. That is decided on all
    approved reports, before the filters, so that a filter cannot single one out. The dates filter
    by whole months, because the day of a report is not public.
    """
    enough_sensitive = (
        select(Report.cell_lat, Report.cell_lon)
        .where(Report.status == "approved", Report.category.in_(SENSITIVE))
        .group_by(Report.cell_lat, Report.cell_lon)
        .having(func.count() >= MIN_SENSITIVE_IN_CELL)
    )
    query = select(Report).where(
        Report.status == "approved",
        or_(
            Report.category.not_in(SENSITIVE),
            tuple_(Report.cell_lat, Report.cell_lon).in_(enough_sensitive),
        ),
    )
    if category:
        query = query.where(Report.category == category)
    if time_band:
        query = query.where(Report.time_band == time_band)
    if date_from:
        query = query.where(Report.happened_on >= date_from.replace(day=1))
    if date_to:
        last_day = monthrange(date_to.year, date_to.month)[1]
        query = query.where(Report.happened_on <= date_to.replace(day=last_day))
    found = [
        PublicReport(
            id=report.id,
            category=report.category,
            cell=report.cell,
            month=report.happened_on.isoformat()[:7],
            time_band=report.time_band,
            verification=report.verification,
        )
        for report in db.scalars(query)
    ]
    # Newest month first. Inside a month the random ids decide, so the order says nothing about
    # the day of a report or when it arrived.
    found.sort(key=lambda report: report.id)
    found.sort(key=lambda report: report.month, reverse=True)
    return found


# Moderation


def reports_to_moderate(db: Session, status: Status, limit: int, offset: int) -> tuple[int, list[Report]]:
    """How many reports have this status, and one page of them with the oldest day first."""
    chosen = Report.status == status
    total = db.scalar(select(func.count()).select_from(Report).where(chosen))
    page = select(Report).where(chosen).order_by(Report.submitted_on, Report.id).limit(limit).offset(offset)
    return total, list(db.scalars(page))


def decide(db: Session, report: Report, decision: Decision, now: datetime) -> None:
    """Store a first or a changed decision. Which moderator made it is not stored."""
    report.status, report.verification = {
        "approve_unverified": ("approved", "unverified"),
        "approve_verified": ("approved", "verified"),
        "reject": ("rejected", None),
    }[decision.action]
    # The first date stays, so that changing a decision does not keep the text for longer.
    report.moderated_on = report.moderated_on or day_in_peshawar(now)
    db.flush()


# Erasing texts


def erase_old_texts(db: Session, now: datetime) -> None:
    today = day_in_peshawar(now)
    db.execute(
        update(Report)
        .where(
            or_(Report.description.is_not(None), Report.supporting_text.is_not(None)),
            or_(
                Report.moderated_on <= today - KEEP_MODERATED_TEXT,
                and_(Report.moderated_on.is_(None), Report.submitted_on <= today - KEEP_PENDING_TEXT),
            ),
        )
        .values(description=None, supporting_text=None, text_removed=True)
    )


register_job(erase_old_texts)
