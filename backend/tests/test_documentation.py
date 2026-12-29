"""Keeps the README and the technical documents in step with the files that they describe.

A table that quotes numbers names its file in the header, "Place in `file`", and the place of each number in its rows.
"""

import json
import re
from datetime import timedelta
from decimal import ROUND_DOWN, Decimal

import pytest

from backend.api import body_limit, map, routes
from backend.config import REPO_ROOT
from backend.geo import area, build_leeds
from backend.services import (
    auth_service,
    chatbot_service,
    collision_service,
    ranking_service,
    report_service,
    route_service,
    safety_service,
    trip_service,
)
from backend.services.facility_service import emergency_contacts
from backend.services.insight_service import REPORTS_LICENCE
from backend.tests.test_copy import BANNED_PHRASES, find

DOCUMENTS = ["README.md"] + [
    f"documentation/{name}.md" for name in (
        "architecture", "methodology", "data-sources", "privacy", "limitations", "implementation-status",
    )
]
QUOTING = re.compile(r"^\|[^|\n]+\|[^|\n]+\| Place in `([^`]+)` \|\n\|[- |]+\|\n((?:\|.*\|\n)+)", re.MULTILINE)


def read(name: str) -> str:
    return (REPO_ROOT / name).read_text(encoding="utf-8")


def quoted_numbers(text: str) -> list[tuple[str, str, str, str]]:
    """The file, the place in it, what the number is and how the document shows it."""
    return [
        (file, place.strip("`"), what, shown)
        for file, rows in QUOTING.findall(text)
        for what, shown, place in (re.split(r"\s*\|\s*", row.strip("| ")) for row in rows.splitlines())
    ]


def written_like(shown: str, file: str, place: str) -> str:
    """The value from the file, with as many decimals as the document shows."""
    value = json.loads(read(file))
    for step in place.split("."):
        value = value[int(step) if isinstance(value, list) else step]
    percent = "%" if shown.endswith("%") else ""
    last_digit = Decimal(1).scaleb(-len(shown.rstrip("%").partition(".")[2]))
    # A coverage must never look better than it is.
    rounding = ROUND_DOWN if "coverage" in place else None
    number = (Decimal(str(value)) * (100 if percent else 1)).quantize(last_digit, rounding)
    return f"{number:,}{percent}"


@pytest.mark.parametrize("document", ["documentation/methodology.md", "documentation/limitations.md"])
def test_the_numbers_are_the_ones_in_the_files(document):
    numbers = quoted_numbers(read(document))
    assert numbers
    assert {(what, shown) for _, _, what, shown in numbers} == {
        (what, written_like(shown, file, place)) for file, place, what, shown in numbers
    }


def test_the_methodology_has_no_number_outside_these_tables():
    # Without the addresses of links, names of files and the numbers of lists.
    text = QUOTING.sub("", read("documentation/methodology.md"))
    prose = re.sub(r"\]\([^)]*\)|`[^`]*`|^\d+\. ", "", text, flags=re.MULTILINE)
    years = {str(year) for year in json.loads(read("data/processed/ml_results.json"))["dataset"]["years"]}
    assert set(re.findall(r"\b\d[\d.,]*\b", prose)) <= years


def test_the_methodology_says_that_the_forest_had_more_settings_to_choose_from():
    tuning = json.loads(read("data/processed/ml_results.json"))["classifier"]["tuning"]
    assert len(tuning["candidates"]) == 6
    trees = [candidate["n_estimators"] for candidate in tuning["candidates"]]
    assert tuning["chosen"]["n_estimators"] == max(trees)
    text = read("documentation/methodology.md")
    assert "choose from six settings, and the best one was at the edge of what was tried" in text
    assert "Logistic regression had one fixed setting" in text


def test_the_scores_on_the_training_years_are_in_the_notebook():
    limitations, notebook = read("documentation/limitations.md"), read("notebooks/03_supervised_learning.ipynb")
    scores = re.search(r"scored (0\.\d+) .* and logistic regression (0\.\d+)", limitations).groups()
    assert [score for score in scores if score not in notebook] == []


def settings_table(heading: str) -> dict[str, str]:
    """What a table of architecture.md says, by the first name from the code in each row.

    The last cell of a row lists names and their file. "Same file" is the file of the row above.
    """
    section = read("documentation/architecture.md").partition(f"\n## {heading}\n")[2].partition("\n## ")[0]
    values, file = {}, ""
    for row in re.findall(r"^\|(.*`.*)\|$", section, re.MULTILINE):
        _, value, *_, where = re.split(r"\s*\|\s*", row.strip())
        *names, last = re.findall(r"`([^`]+)`", where)
        if last.endswith(".py"):
            file = last
        else:
            names.append(last)
        assert [name for name in names if not re.search(rf"\b{name}\b", read(file))] == []
        values[names[0]] = value
    return values


def test_the_limits_are_the_ones_in_the_code(app):
    limits = app.state
    assert settings_table("Limits against abuse") == {
        "login_limiter": f"{limits.login_limiter.limit} in {limits.login_limiter.window_s / 60:g} minutes",
        "HASHES_FOR_ONE_ADDRESS": f"{auth_service.HASHES_FOR_ONE_ADDRESS} from one internet address, "
        f"{auth_service.HASHES_AT_ONCE + auth_service.HASHES_WAITING} in all",
        "route_limiter": f"{limits.route_limiter.limit} in {limits.route_limiter.window_s / 60:g} minute",
        "COMPARING_AT_ONCE": f"{routes.COMPARING_AT_ONCE + routes.WAITING} in all",
        "CALCULATIONS_AT_MOST": f"{map.CALCULATIONS_AT_MOST} in all",
        "shared_trip_limiter": f"{limits.shared_trip_limiter.limit} in {limits.shared_trip_limiter.window_s / 60:g} minute",
        "REPORTS_PER_HOUR": f"{report_service.REPORTS_PER_HOUR} in an hour",
        "MAX_BODY_BYTES": f"{body_limit.MAX_BODY_BYTES // 1024} KB",
    }


def test_the_settings_of_the_methods_are_the_ones_in_the_code():
    cost = {preference: f"{extra:.0%}" for preference, extra in route_service.EXTRA_COST.items()}
    only_a_walkway = route_service.cost_factor({"walkway": "yes", "near_facility": False}, "infrastructure", "walk")
    share_nearby = (only_a_walkway - 1) / route_service.EXTRA_COST["infrastructure"]
    assert settings_table("Settings of the methods") == {
        "MAX_METRES_TO_ROAD": f"{route_service.MAX_METRES_TO_ROAD} m",
        "WALKING_KPH": f"{route_service.WALKING_KPH} km/h",
        "EXTRA_COST": f"Infrastructure {cost['infrastructure']}, Balanced {cost['balanced']}, Shortest {cost['shortest']}",
        "cost_factor": f"{1 - share_nearby:.0%} the walkway, {share_nearby:.0%} a place nearby",
        # test_geo_store.py holds on to the half.
        "NEAR_FACILITY_METRES": f"Half of the street within {build_leeds.NEAR_FACILITY_METRES} m",
        "CORRIDOR_METRES": f"{collision_service.CORRIDOR_METRES} m",
        "LEAST_VERIFIED_REPORTS": f"{ranking_service.LEAST_VERIFIED_REPORTS}",
        "MAX_TIMES_LONGER": f"{route_service.MAX_TIMES_LONGER} times the shortest one",
        "CELL_DEGREES": f"{area.CELL_DEGREES} degrees, about 250 m",
        "MIN_SENSITIVE_IN_CELL": f"{report_service.MIN_SENSITIVE_IN_CELL}",
        "KEEP_MODERATED_TEXT": f"{report_service.KEEP_MODERATED_TEXT.days} days after the decision, "
        f"{report_service.KEEP_PENDING_TEXT.days} days without one",
        "MIN_LOCAL_REPORTS": f"{area.MIN_LOCAL_REPORTS}",
        "MIN_CLUSTER_REPORTS": f"{safety_service.MIN_CLUSTER_REPORTS}",
        "MIN_SILHOUETTE": f"{safety_service.MIN_SILHOUETTE:.2f}",
        "MIN_RADIUS_M": f"{safety_service.MIN_RADIUS_M} m to {safety_service.MAX_RADIUS_M} m",
        "MIN_SHARE_INSIDE": f"{safety_service.MIN_SHARE_INSIDE:.0%}",
        "MAX_SHOWN": f"{safety_service.MAX_SHOWN}",
        "ALERT_AFTER": f"{trip_service.ALERT_AFTER / timedelta(minutes=1):g} minutes",
        "CLOSES_AFTER": f"{trip_service.CLOSES_AFTER / timedelta(hours=1):g} hours after its arrival time",
        "CLEARLY_MEANT": f"{chatbot_service.CLEARLY_MEANT}, and {chatbot_service.CLOSE_ENOUGH} to suggest a question",
    }


def test_the_emergency_numbers_are_the_ones_in_the_app():
    text = read("documentation/data-sources.md")
    for contact in emergency_contacts():
        confirmed = "Yes" if contact.confirmed else "**No**"
        row = f"| {contact.name} | {contact.number} | {contact.source_url} | {contact.checked_on} | {confirmed} |"
        assert row in text


def test_the_licence_of_the_reports_is_the_one_in_the_code():
    link = f"[{REPORTS_LICENCE}](https://creativecommons.org/licenses/by/4.0/)"
    assert link in read("documentation/data-sources.md")


@pytest.mark.parametrize("document", DOCUMENTS)
def test_no_banned_phrases(document):
    assert find(BANNED_PHRASES, read(document)) == []


@pytest.mark.parametrize("document", DOCUMENTS)
def test_every_link_to_a_file_works(document):
    folder = (REPO_ROOT / document).parent
    links = [link.partition("#")[0] for link in re.findall(r"\]\(([^)]+)\)", read(document)) if "://" not in link]
    assert [link for link in links if link and not (folder / link).exists()] == []
