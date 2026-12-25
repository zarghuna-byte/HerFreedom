"""The review queue for moderators."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response

from backend.api.deps import Database, Now, require_moderator
from backend.api.errors import BY_STATUS, ApiError
from backend.database.reports import Report, Status
from backend.schemas.reports import Decision, ModeratorReport, ReportQueue
from backend.services import report_service

router = APIRouter(prefix="/api/moderation", tags=["moderation"], dependencies=[Depends(require_moderator)])


@router.get("/reports")
def list_reports(
    response: Response,
    db: Database,
    status: Status = "pending",
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0, le=1_000_000)] = 0,
) -> ReportQueue:
    response.headers["Cache-Control"] = "no-store"  # the texts are private
    total, reports = report_service.reports_to_moderate(db, status, limit, offset)
    return ReportQueue(total=total, reports=[ModeratorReport.model_validate(report) for report in reports])


@router.post("/reports/{report_id}")
def decide(report_id: str, body: Decision, db: Database, now: Now) -> ModeratorReport:
    report = db.get(Report, report_id)
    if report is None:
        raise ApiError(404, *BY_STATUS[404])
    report_service.decide(db, report, body, now)
    decided = ModeratorReport.model_validate(report)
    db.commit()
    return decided
