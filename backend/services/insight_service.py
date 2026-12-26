"""Numbers and texts for the Command Center and Reports & Insights.

Every count of reports is made from the list of `public_reports()` that the caller gives, so no number here can
tell that other reports exist. What is not known has no number, only words that say so.
"""

import csv
from collections import Counter
from datetime import date
from io import StringIO

from backend.database.trips import Trip
from backend.geo.area import MIN_LOCAL_REPORTS
from backend.geo.store import GeoStore
from backend.schemas.common import Evidence, Indicator, evidence_level
from backend.schemas.insights import (
    DataSource,
    Insights,
    MonthCount,
    OpenTrip,
    ReportsByMonth,
    SourceCoverage,
)
from backend.schemas.ml import STUDY_LABEL, MlResults
from backend.schemas.reports import PublicReport
from backend.schemas.routes import RecentRouteOut
from backend.schemas.safety import HotspotResult
from backend.schemas.trips import TripStatus
from backend.services.recent_route_service import KEPT_RECENT_ROUTES
from backend.services.report_service import month_of
from backend.services.safety_service import (
    FACILITY_GROUPS,
    MAX_SHOWN,
    NO_REPORTS,
    count_by_size,
    facility_evidence,
    hotspot_evidence,
    incidents,
    layer_evidence,
    months_in_words,
    report_evidence,
    whole_percent,
)

RECENT_REPORTS = 5
REPORTS_LICENCE: str | None = None  # nobody has chosen one. Write its name here, and the note below goes away
CSV_COLUMNS = ["category", "cell_lat", "cell_lon", "month", "time_band", "verification"]
# Excel and other programs run a cell that begins like this as a formula.
FORMULA_STARTS = ("=", "+", "-", "@", "\t", "\r")


# Reports


def reports_indicator(reports: list[PublicReport]) -> Indicator:
    found = incidents(reports, len(reports))
    return Indicator(
        key="reports",
        label="Community reports",
        available=bool(reports),
        value=len(reports) or None,
        unit=("report" if len(reports) == 1 else "reports") if reports else None,
        plain=found.plain,
        why=(
            "Counted from the public reports for all of Peshawar, from all months."
            if reports
            else "There is no public report, so there is nothing to count."
        ),
        evidence=found.evidence,
    )


def reports_by_month(reports: list[PublicReport], today: date) -> ReportsByMonth:
    """The months follow each other without a gap, up to the present one."""
    total, this_month = len(reports), month_of(today)
    available = total >= MIN_LOCAL_REPORTS
    if available:
        reason = (
            "Each report counts in the month of the event. The present month is not over yet. A month with few or no "
            "reports does not mean lower risk."
        )
    else:
        so_far = f"Public reports so far: {total}." if total else NO_REPORTS
        reason = f"{so_far} SheRoute shows the reports by month when there are at least {MIN_LOCAL_REPORTS}."
    return ReportsByMonth(
        available=available,
        reason=reason,
        months=count_months(reports, this_month) if available else [],
        this_month=this_month,
        # The same words at all times. A text that depends on waiting reports would tell that there are some.
        evidence=report_evidence(
            "People can report an event up to a year later, so the latest months can still grow. More reports in a "
            "month can also mean that more people used SheRoute."
        ),
    )


def count_months(reports: list[PublicReport], last: str) -> list[MonthCount]:
    counts = Counter(report.month for report in reports)
    year, month = map(int, min(counts).split("-"))
    months = []
    while (name := f"{year}-{month:02}") <= last:
        months.append(MonthCount(month=name, count=counts[name]))
        year, month = (year, month + 1) if month < 12 else (year + 1, 1)
    return months


# Hotspots


def hotspots_indicator(found: HotspotResult) -> Indicator:
    count = len(found.clusters)
    if not found.available:
        why = f"Fewer than {MIN_LOCAL_REPORTS} reports often look like groups by chance."
    else:
        why = (
            "Calculated from the public reports, as on the Safety Map. A hotspot is a small circle where many of them "
            f"are close together. The map shows at most {MAX_SHOWN}."
        )
    return Indicator(
        key="hotspots",
        label="Hotspots on the map",
        available=found.available,
        # A zero would look like good news, and the search can miss groups. The words say what was found.
        value=count or None,
        unit=("hotspot" if count == 1 else "hotspots") if count else None,
        plain=found.reason,
        why=why,
        evidence=found.evidence,
    )


def hotspots_not_ready(reason: str) -> Indicator:
    return no_hotspots(
        reason, "SheRoute compares all public reports with each other to find hotspots, which takes a moment."
    )


def hotspots_failed() -> Indicator:
    return no_hotspots(
        "We cannot show hotspots right now. The rest of SheRoute works as usual.",
        "Something went wrong on our side. That says nothing about any place in Peshawar.",
    )


def no_hotspots(plain: str, why: str) -> Indicator:
    return Indicator(
        key="hotspots",
        label="Hotspots on the map",
        available=False,
        value=None,
        unit=None,
        plain=plain,
        why=why,
        evidence=hotspot_evidence(),
    )


# What the map snapshot holds


def facilities_indicator(store: GeoStore) -> Indicator:
    total = len(store.facilities)
    if total:
        counts = Counter(facility.type for facility in store.facilities)
        groups = [(sum(counts[kind] for kind in types), one, many) for _, _, types, one, many in FACILITY_GROUPS]
        listed = ", ".join(f"{count} {one if count == 1 else many}" for count, one, many in groups if count)
        plain = f"{facilities_in_words(total)} in Peshawar on OpenStreetMap: {listed}."
    else:
        plain = "OpenStreetMap shows no facility in Peshawar. The map may be incomplete, so there may be some."
    return Indicator(
        key="facilities",
        label="Facilities on the map",
        available=total > 0,
        value=total or None,
        unit=("place" if total == 1 else "places") if total else None,
        plain=plain,
        why="Counted from our copy of OpenStreetMap: health care, police, fire stations and transport stops.",
        evidence=facility_evidence(store),
    )


def facilities_in_words(count: int) -> str:
    return f"{count:,} {'facility' if count == 1 else 'facilities'}"


def coverage_indicators(store: GeoStore) -> list[Indicator]:
    """Two figures. One average of them would hide that nearly no street has a mark for lighting."""
    found = layer_evidence(store)
    return [
        coverage_indicator(
            found.walkway, key="walkway_coverage", what="walkways", question="whether there is a walkway",
        ),
        coverage_indicator(
            found.lit, key="lighting_coverage", what="street lighting", question="whether it is lit",
        ),
    ]


def coverage_indicator(evidence: Evidence, *, key: str, what: str, question: str) -> Indicator:
    share = evidence.coverage
    return Indicator(
        key=key,
        label=f"Map data about {what}",
        available=share > 0,
        value=known_percent(share) if share > 0 else None,
        unit="%" if share > 0 else None,
        plain=evidence.note if share > 0 else f"Nobody has mapped {what} in Peshawar yet.",
        why=(
            f"Measured along all streets and paths in our copy of OpenStreetMap: the share where volunteers wrote down "
            f"{question}. It says how much is known, not how many streets have it."
        ),
        evidence=evidence,
    )


def known_percent(share: float) -> float:
    """The number beside the words of `share_in_words`. Below 1% it keeps its decimals, but never becomes 1."""
    return whole_percent(share) if share >= 0.01 else min(0.99, round(100 * share, 4))


# Her own trip and routes


def open_trip(trip: Trip, status: TripStatus) -> OpenTrip:
    return OpenTrip(
        id=trip.id,
        destination_name=trip.destination_name,
        expected_arrival=trip.expected_arrival,
        status=status,
        late=status == "overdue",
    )


def route_options_indicator(signed_in: bool, routes: list[RecentRouteOut] | None) -> Indicator:
    """`routes` are her saved ones, or None while she keeps none."""
    count = sum(route.option_count for route in routes or [])
    if routes:
        comparisons = "saved comparison" if len(routes) == 1 else f"{len(routes)} saved comparisons"
        plain = f"Your {comparisons} gave {count} route option{'' if count == 1 else 's'}."
        why = "Added up from the route comparisons in your route history."
    elif not signed_in:
        plain = "You are not signed in, so there are no saved routes to count."
        why = "SheRoute saves routes only for people with an account who turn on route history."
    elif routes is None:
        plain = "Route history is off, so there are no saved routes to count."
        why = (
            "SheRoute saves the routes that you compare only while route history is on. You decide that in your account."
        )
    else:
        plain = "You have no saved routes yet."
        why = "Route history is on. The next routes that you compare are counted here."
    return Indicator(
        key="route_options",
        label="Route alternatives",
        available=bool(routes),
        value=count if routes else None,
        unit=("option" if count == 1 else "options") if routes else None,
        plain=plain,
        why=why,
        evidence=Evidence(
            source="Your route history",
            collected_on=None,
            coverage=None,
            level=evidence_level(None),
            note=(
                f"Route history keeps your last {KEPT_RECENT_ROUTES} comparisons, and no other visitor can see them. "
                "More options do not mean lower risk."
            ),
        ),
    )


# Reports & Insights


def insights(
    reports: list[PublicReport], today: date, store: GeoStore, study: MlResults | None, no_study: str
) -> Insights:
    """`no_study` is what to say when the results of the UK study cannot be read."""
    # Small counts are not hidden. The public list has the category, month and time band of every report in it,
    # so anyone can make the same counts. A gap would only hint at something that is not there.
    return Insights(
        reports=reports_indicator(reports),
        by_category=count_by_size(report.category for report in reports),
        by_time_band=count_by_size(report.time_band for report in reports),
        by_month=reports_by_month(reports, today),
        sources=[map_source(store), report_source(reports), study_source(study, no_study)],
    )


def map_source(store: GeoStore) -> DataSource:
    taken_on, layers = store.manifest.osm_timestamp, layer_evidence(store)
    return DataSource(
        key="openstreetmap",
        name="OpenStreetMap",
        label=None,
        available=True,
        holds=(
            f"Our copy of the map of Peshawar has the streets, {facilities_in_words(len(store.facilities))} and "
            f"{len(store.places):,} named places."
        ),
        dates=f"Map of {taken_on.day} {taken_on:%B %Y}.",
        credit=store.manifest.source,
        licence=store.manifest.licence,
        licence_note=None,
        coverage=[
            SourceCoverage(what="Walkways", evidence=layers.walkway),
            SourceCoverage(what="Street lighting", evidence=layers.lit),
            SourceCoverage(what="Facilities", evidence=facility_evidence(store)),
        ],
    )


def report_source(reports: list[PublicReport]) -> DataSource:
    found = incidents(reports, len(reports))
    return DataSource(
        key="reports",
        name="SheRoute community reports",
        label=None,
        available=bool(reports),
        holds=found.plain,
        dates=f"Events {months_in_words(report.month for report in reports)}." if reports else None,
        credit=None,
        licence=REPORTS_LICENCE,
        licence_note=None if REPORTS_LICENCE else "SheRoute has not chosen a licence for these reports yet.",
        coverage=[SourceCoverage(what="Events that people reported", evidence=found.evidence)],
    )


def study_source(study: MlResults | None, no_study: str) -> DataSource:
    data = study.dataset if study else None
    return DataSource(
        key="uk_study",
        name=data.name if data else "UK road-collision study",
        label=STUDY_LABEL,
        available=study is not None,
        holds=f"{data.collisions:,} road collisions in {data.area}." if data else no_study,
        dates=(
            f"Collisions from {min(data.years)} to {max(data.years)}. We calculated the results in "
            f"{study.generated_on:%B %Y}."
            if data
            else None
        ),
        credit=data.attribution if data else None,
        licence=data.licence if data else None,
        licence_note=None,
        coverage=[SourceCoverage(what="Details of each collision", evidence=data.evidence)] if data else [],
    )


# The file


def as_csv(reports: list[PublicReport]) -> str:
    """The public reports as a table. It has no ids, because they would link one report between two downloads."""
    rows = [
        [report.category, report.cell.lat, report.cell.lon, report.month, report.time_band, report.verification]
        for report in reports
    ]
    # Newest month first, then by content. So the order says nothing about when a report arrived.
    rows.sort()
    rows.sort(key=lambda row: row[CSV_COLUMNS.index("month")], reverse=True)
    file = StringIO()
    file.write("\ufeff")  # without this mark, Excel does not read the file as UTF-8
    csv.writer(file).writerows([CSV_COLUMNS, *(map(csv_cell, row) for row in rows)])
    return file.getvalue()


def csv_cell(value: str | float) -> str:
    """Text that a spreadsheet shows and never runs."""
    text = str(value)
    return f"'{text}" if text.startswith(FORMULA_STARTS) else text
