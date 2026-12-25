"""Reports & Insights: counts of the public reports, where all data comes from, and the reports as a file.

It is the same for everyone, so nothing here reads the session.
"""

from fastapi import APIRouter, Request, Response

from backend.api.deps import Now
from backend.api.errors import ApiError
from backend.api.geo_deps import Store
from backend.api.map import AllReports
from backend.api.models import metrics
from backend.schemas.insights import Insights
from backend.services import insight_service
from backend.services.report_service import day_in_peshawar

router = APIRouter(prefix="/api/insights", tags=["insights"])


@router.get("")
def insights(request: Request, now: Now, everything: AllReports, store: Store) -> Insights:
    study, no_study = None, ""
    try:
        study = metrics(request)
    except ApiError as error:  # the rest of the page does not need the study
        no_study = error.detail
    return insight_service.insights(everything, day_in_peshawar(now), store, study, no_study)


@router.get("/reports.csv", response_class=Response, responses={200: {"content": {"text/csv": {}}}})
def reports_as_csv(everything: AllReports) -> Response:
    # The name is always the same. A date in it would only tell when someone downloaded the file.
    headers = {"Content-Disposition": 'attachment; filename="sheroute-public-reports.csv"'}
    return Response(insight_service.as_csv(everything), media_type="text/csv", headers=headers)
