"""Keeps the README and the technical documents in step with the files that they describe.

A table that quotes numbers names its file in the header, "Place in `file`", and the place of each number in its rows.
"""

import json
import re
from decimal import ROUND_DOWN, Decimal

import pytest

from backend.config import REPO_ROOT
from backend.services.facility_service import emergency_contacts
from backend.services.insight_service import REPORTS_LICENCE
from backend.tests.test_copy import BANNED_PHRASES, find

DOCUMENTS = ["README.md"] + [
    f"documentation/{name}.md" for name in ("architecture", "methodology", "data-sources", "privacy", "limitations")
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


def test_the_scores_on_the_training_years_are_in_the_notebook():
    limitations, notebook = read("documentation/limitations.md"), read("notebooks/03_supervised_learning.ipynb")
    scores = re.search(r"scored (0\.\d+) .* and logistic regression (0\.\d+)", limitations).groups()
    assert [score for score in scores if score not in notebook] == []


def test_the_emergency_numbers_are_the_ones_in_the_app():
    text = read("documentation/data-sources.md")
    for contact in emergency_contacts():
        confirmed = "Yes" if contact.confirmed else "**No**"
        row = f"| {contact.name} | {contact.number} | {contact.source_url} | {contact.checked_on} | {confirmed} |"
        assert row in text


def test_the_licence_of_the_reports_is_the_one_in_the_code():
    text = read("documentation/data-sources.md")
    assert (REPORTS_LICENCE or "SheRoute has not chosen a licence for these reports yet.") in text


@pytest.mark.parametrize("document", DOCUMENTS)
def test_no_banned_phrases(document):
    assert find(BANNED_PHRASES, read(document)) == []


@pytest.mark.parametrize("document", DOCUMENTS)
def test_every_link_to_a_file_works(document):
    folder = (REPO_ROOT / document).parent
    links = [link.partition("#")[0] for link in re.findall(r"\]\(([^)]+)\)", read(document)) if "://" not in link]
    assert [link for link in links if link and not (folder / link).exists()] == []
