"""Send a community report, and the public list of approved ones. Both work without an account."""

from datetime import date

from fastapi import APIRouter, Request

from backend.api.deps import Database, Now, client_address
from backend.api.errors import ApiError
from backend.database.reports import Category, TimeBand
from backend.geo.area import in_peshawar
from backend.schemas.reports import NewReport, PublicReport, ReportReceived
from backend.services import report_service

router = APIRouter(prefix="/api/reports", tags=["reports"])

# Every accepted report gets this same reply: a new one, a duplicate, one from a bot and one too many.
RECEIVED = ReportReceived(
    message="Thank you. Your report is waiting for review. Nothing is shown to the public before a moderator "
    "has read it. Reports about harassment or worrying conditions appear in the next month at the earliest, "
    "and only when there are several in the same area."
)


@router.post("", status_code=201)
def send_report(body: NewReport, request: Request, db: Database, now: Now) -> ReportReceived:
    """Never reads the session, so a signed-in person stays as anonymous as a guest."""
    if not in_peshawar(body.point):
        raise ApiError(422, "outside_area", "SheRoute covers Peshawar only. Please choose a place inside the city.")
    if report_service.is_in_future(body, now):
        raise ApiError(422, "invalid_input", "This date and time are in the future. Please check them and try again.")
    if report_service.is_over_a_year_old(body, now):
        raise ApiError(
            422,
            "invalid_input",
            "SheRoute takes reports about the last 12 months only, because older ones say little about a place today.",
        )
    if body.extra_notes:
        return RECEIVED
    limit, address = request.app.state.report_limit, client_address(request)
    if not limit.accepts(address, now):
        raise ApiError(
            429,
            "rate_limited",
            "SheRoute is getting very many reports right now, so this one was not saved. Please send it again in an hour.",
        )
    report = report_service.save_report(db, body, now)
    if report:
        report.over_limit = limit.is_over(address, now)
    db.commit()
    return RECEIVED


@router.get("")
def list_reports(
    db: Database,
    now: Now,
    category: Category | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    time_band: TimeBand | None = None,
) -> list[PublicReport]:
    today = report_service.day_in_peshawar(now)
    return report_service.public_reports(db, category, date_from, date_to, time_band, today=today)
