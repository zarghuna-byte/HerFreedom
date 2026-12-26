"""Community reports: taking them in, moderation, the public view and erasing texts.

Nothing here commits. The endpoint or the housekeeping loop does that.
"""

import hmac
import secrets
from calendar import monthrange
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta
from hashlib import sha256
from threading import Lock
from uuid import uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import and_, delete, func, or_, select, tuple_, update
from sqlalchemy.orm import Session

from backend.database.reports import Category, Report, Status, TimeBand
from backend.db import get_now
from backend.geo.area import snap_to_cell
from backend.schemas.common import Point
from backend.schemas.reports import Decision, ModeratorReport, NewReport, PublicReport, SameCell
from backend.services.housekeeping import register_job
from backend.services.rate_limit import RateLimiter

KARACHI = ZoneInfo("Asia/Karachi")  # the time zone of Peshawar

SENSITIVE = {"street_harassment", "concerning_conditions"}
MIN_SENSITIVE_IN_CELL = 3

REPORTS_PER_HOUR = 5  # from one address; later ones are marked as over the limit
MAX_MARKED_REPORTS = 5000  # that wait for a decision

# How long a text stays after the first decision, and how long when nobody decides.
KEEP_MODERATED_TEXT = timedelta(days=30)
KEEP_PENDING_TEXT = timedelta(days=90)


# Time in Peshawar


def day_in_peshawar(now: datetime) -> date:
    return now.astimezone(KARACHI).date()


def month_of(day: date) -> str:
    return day.isoformat()[:7]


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
    """Counts the stored reports from each address, without keeping the address.

    Moderators see the reports over the limit last. The reply never tells: somebody in her home may
    use the same address, and must not learn that she sent a report.
    """

    def __init__(self) -> None:
        self._limiter = RateLimiter(limit=REPORTS_PER_HOUR, window_s=60 * 60)
        self._salt = b""
        self._salt_day: date | None = None
        self._lock = Lock()

    def is_over(self, address: str, now: datetime) -> bool:
        """Count one stored report. True means that this address has sent too many."""
        key = hmac.new(self._salt_of(day_in_peshawar(now)), address.encode(), sha256).hexdigest()
        return not self._limiter.hit(key)

    def _salt_of(self, day: date) -> bytes:
        # The salt is only in memory and is replaced each day. After that nobody, not even with
        # access to the server, can tell which address a key stood for.
        with self._lock:
            if day != self._salt_day:
                self._salt, self._salt_day = secrets.token_bytes(32), day
            return self._salt


def save_report(db: Session, new: NewReport, limit: ReportLimit, address: str, now: datetime) -> None:
    """Keep the report for review, unless the same one is already there.

    The work is the same for each report, whatever was sent before, so that the time of the reply
    does not tell what the reply itself does not.
    """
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
    # Written before the check. SQLite then lets no other report in until the commit, so equal
    # reports sent at once cannot all pass.
    db.flush()
    # Counted, because a search for the first one would end sooner when there is one.
    same = select(func.count()).where(
        Report.id != report.id,
        Report.category == report.category,
        Report.cell_lat == report.cell_lat,
        Report.cell_lon == report.cell_lon,
        Report.happened_on == report.happened_on,
        Report.time_band == report.time_band,
        Report.description.is_not_distinct_from(report.description),
        Report.supporting_text.is_not_distinct_from(report.supporting_text),
        Report.status != "rejected",
        Report.submitted_on.is_not(None),  # what an erased report said is not known any more
    )
    this_one = Report.id == report.id
    if db.scalar(same):
        db.execute(delete(Report).where(this_one))
    else:
        db.execute(update(Report).where(this_one).values(over_limit=limit.is_over(address, now)))


def delete_extra_marked_reports(db: Session, now: datetime) -> None:
    """Keep a flood of reports from filling the disk. Chance decides which marked ones go.

    This runs in the background. Done while a report comes in, it would make some replies slower
    than others.
    """
    marked = select(Report.id).where(Report.over_limit, Report.status == "pending")
    db.execute(delete(Report).where(Report.id.in_(marked.order_by(func.random()).offset(MAX_MARKED_REPORTS))))


register_job(delete_extra_marked_reports)


# The public view

# The public reports are read by one thread at a time. SQLite saves nothing while anyone reads, and reads that
# overlap take many times as long. With many visitors, a check-in then waited until it failed.
_reading = Lock()


def public_reports(
    db: Session,
    category: Category | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    time_band: TimeBand | None = None,
    *,
    today: date | None = None,
) -> list[PublicReport]:
    """The approved reports that everyone may see. Every public feature reads reports from here.

    Sensitive reports wait for the month after the decision, so that nobody can link a new one to
    the day she sent it. Then they are still left out unless their cell holds enough of them. That
    is decided on all of them, before the filters, so that a filter cannot single one out. The dates
    filter by whole months, because the day of a report is not public.

    `today` is the day in Peshawar. Leave it out to use the real one.
    """
    today = today or day_in_peshawar(get_now())
    enough_sensitive = (
        select(Report.cell_lat, Report.cell_lon)
        .where(Report.status == "approved", Report.category.in_(SENSITIVE), Report.public_from <= today)
        .group_by(Report.cell_lat, Report.cell_lon)
        .having(func.count() >= MIN_SENSITIVE_IN_CELL)
    )
    # Only what the public may know. Whole reports would also bring the texts, and take much longer.
    query = select(
        Report.id,
        Report.category,
        Report.cell_lat,
        Report.cell_lon,
        Report.happened_on,
        Report.time_band,
        Report.verification,
    ).where(
        Report.status == "approved",
        or_(
            Report.category.not_in(SENSITIVE),
            and_(Report.public_from <= today, tuple_(Report.cell_lat, Report.cell_lon).in_(enough_sensitive)),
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
    db.connection()  # opened before the lock, so that nobody waits for a connection while others wait for the lock
    with _reading:
        rows = db.execute(query).all()  # all of them, because SQLite's own lock stays until the last row
    found = [
        PublicReport(
            id=report.id,
            category=report.category,
            cell=Point(lat=report.cell_lat, lon=report.cell_lon),
            month=month_of(report.happened_on),
            time_band=report.time_band,
            verification=report.verification,
        )
        for report in rows
    ]
    # Newest month first. Inside a month the random ids decide, so the order says nothing about
    # the day of a report or when it arrived.
    found.sort(key=lambda report: report.id)
    found.sort(key=lambda report: report.month, reverse=True)
    return found


# Moderation


def reports_to_moderate(db: Session, status: Status, limit: int, offset: int) -> tuple[int, list[Report]]:
    """How many reports have this status, and one page of them.

    The oldest day comes first. Then come reports whose days are erased, and last of all those from
    an address that sent too many.
    """
    chosen = Report.status == status
    total = db.scalar(select(func.count()).select_from(Report).where(chosen))
    page = select(Report).where(chosen).order_by(Report.over_limit, Report.submitted_on.nulls_last(), Report.id)
    return total, list(db.scalars(page.limit(limit).offset(offset)))


def for_moderators(db: Session, reports: list[Report]) -> list[ModeratorReport]:
    """What moderators see. A sensitive report comes with the other sensitive ones of its cell."""
    cell = (Report.cell_lat, Report.cell_lon)
    alike = (
        Report.submitted_on, Report.category, func.strftime("%Y-%m", Report.happened_on), Report.time_band, Report.status,
    )
    cells = {(report.cell_lat, report.cell_lon) for report in reports if report.category in SENSITIVE}
    query = (
        select(*cell, func.count(), *alike)
        .where(Report.category.in_(SENSITIVE), tuple_(*cell).in_(cells))
        .group_by(*cell, *alike)
        .order_by(*alike)
    )
    in_cell: defaultdict[tuple, Counter] = defaultdict(Counter)
    for lat, lon, count, *facts in db.execute(query):
        in_cell[lat, lon][tuple(facts)] = count

    seen = []
    for report in reports:
        one = ModeratorReport.model_validate(report)
        if report.category in SENSITIVE:
            itself = (report.submitted_on, report.category, month_of(report.happened_on), report.time_band, report.status)
            others = in_cell[report.cell_lat, report.cell_lon] - Counter([itself])
            one.same_cell = [
                SameCell(submitted_on=day, category=category, month=month, time_band=band, status=status, count=count)
                for (day, category, month, band, status), count in others.items()
            ]
        seen.append(one)
    return seen


def report_to_decide(db: Session, report_id: str) -> Report | None:
    """Load a report for a decision. None means that there is no such report, or not any more.

    The UPDATE changes nothing, but after it SQLite lets nobody else write until the commit. So a
    second decision at the same moment waits, and then sees what the first one has stored.
    """
    db.execute(update(Report).where(Report.id == report_id).values(status=Report.status))
    return db.get(Report, report_id)


def decide(db: Session, report: Report, decision: Decision, now: datetime) -> None:
    """Store a first or a changed decision. Which moderator made it is not stored.

    A report that becomes sensitive after an earlier decision gets a new id. It may have been
    public, and the old id in a saved list would tell which report comes back next month.
    """
    category = decision.category or report.category
    was_approved_sensitive = report.status == "approved" and report.category in SENSITIVE
    if report.status != "pending" and report.category not in SENSITIVE and category in SENSITIVE:
        report.id = uuid4().hex
    report.status, report.verification = {
        "approve_unverified": ("approved", "unverified"),
        "approve_verified": ("approved", "verified"),
        "reject": ("rejected", None),
    }[decision.action]
    report.category = category
    report.over_limit = False
    today = day_in_peshawar(now)
    # The first date stays, so that changing a decision does not keep the text for longer.
    report.moderated_on = report.moderated_on or today
    if report.status != "approved" or report.category not in SENSITIVE:
        report.public_from = None
    elif not was_approved_sensitive or report.public_from is None:
        report.public_from = (today.replace(day=1) + timedelta(days=32)).replace(day=1)  # next month
    db.flush()


# Erasing texts


def erase_old_texts(db: Session, now: datetime) -> None:
    """Erase the texts and the days, so that only what the public list needs is left.

    Without its days a report is not found here again, unless a moderator decides on it later.
    """
    today = day_in_peshawar(now)
    db.execute(
        update(Report)
        .where(
            or_(
                Report.moderated_on <= today - KEEP_MODERATED_TEXT,
                and_(Report.moderated_on.is_(None), Report.submitted_on <= today - KEEP_PENDING_TEXT),
            )
        )
        .values(
            text_removed=or_(
                Report.text_removed, Report.description.is_not(None), Report.supporting_text.is_not(None)
            ),
            description=None,
            supporting_text=None,
            happened_on=func.date(Report.happened_on, "start of month"),
            submitted_on=None,
            moderated_on=None,
        )
    )


register_job(erase_old_texts)
