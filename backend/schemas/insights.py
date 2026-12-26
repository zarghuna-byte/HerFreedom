"""What the Command Center and Reports & Insights show."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel

from backend.database.reports import Category, TimeBand
from backend.schemas.common import Evidence, Indicator
from backend.schemas.ml import StudyLabel
from backend.schemas.reports import PublicReport
from backend.schemas.routes import RecentRouteOut
from backend.schemas.trips import TripStatus


class MonthCount(BaseModel):
    month: str  # YYYY-MM
    count: int


class ReportsByMonth(BaseModel):
    """Public reports by the month of the event. `reason` says why there are no months, or how to read them."""

    available: bool
    reason: str
    months: list[MonthCount]  # the oldest first, up to `this_month`, with a zero for a month without reports
    this_month: str  # YYYY-MM in Peshawar. It is not over yet
    evidence: Evidence


class DashboardSummary(BaseModel):
    """What everyone gets: counts of public reports, and what the map snapshot holds.

    For a signed-in user one indicator is personal: `route_options` counts what her own saved routes hold.
    """

    indicators: list[Indicator]
    recent_reports: list[PublicReport]  # at most 5, from the newest months
    trend: ReportsByMonth


class OpenTrip(BaseModel):
    """Her trip in a few words. Never add its link, its contact or a check-in point: this page needs none."""

    id: str  # two trips can go to the same place
    destination_name: str
    expected_arrival: datetime
    status: TripStatus
    late: bool


class MyDashboardSummary(DashboardSummary):
    """With what belongs to the signed-in user. A guest's summary does not have these keys at all."""

    account_id: str  # a tab can still show the name of the person who was signed in before
    current_trip: OpenTrip | None
    recent_routes: list[RecentRouteOut] | None  # None while her route history is off


class SourceCoverage(BaseModel):
    what: str
    evidence: Evidence


class DataSource(BaseModel):
    """Where numbers in SheRoute come from. All of it is read from the data itself."""

    key: Literal["openstreetmap", "reports", "uk_study"]
    name: str
    label: StudyLabel | None  # shown with everything that comes from this source
    available: bool
    holds: str
    dates: str | None
    credit: str | None
    licence: str | None
    licence_note: str | None  # what to show when nobody has chosen a licence
    coverage: list[SourceCoverage]


class Insights(BaseModel):
    """The same for everyone. The counts leave out what has no report, because that is no sign of lower risk."""

    reports: Indicator
    by_category: dict[Category, int]  # the most common first
    by_time_band: dict[TimeBand, int]
    by_month: ReportsByMonth
    sources: list[DataSource]
