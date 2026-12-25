"""Place search, nearby facilities and emergency contacts. Nothing here uses the network."""

import json
from datetime import date
from urllib.parse import urlsplit

import pytest

from backend.config import REPO_ROOT

CONTACTS_FILE = REPO_ROOT / "frontend" / "src" / "content" / "emergency-contacts.json"


# Emergency contacts


@pytest.fixture
def contacts_by_number() -> dict[str, dict]:
    return {contact["number"]: contact for contact in json.loads(CONTACTS_FILE.read_text(encoding="utf-8"))}


def test_the_contacts_file_lists_the_five_numbers(contacts_by_number):
    assert list(contacts_by_number) == ["1122", "15", "911", "1099", "0800-22227"]
    assert len({contact["id"] for contact in contacts_by_number.values()}) == 5


def test_every_contact_says_where_and_when_it_was_checked(contacts_by_number):
    for contact in contacts_by_number.values():
        assert list(contact) == ["id", "name", "number", "for", "hours_note", "source_url", "checked_on", "confirmed"]
        assert contact["name"] and contact["for"]
        assert contact["source_url"].startswith("https://")
        assert date.fromisoformat(contact["checked_on"]) >= date(2026, 12, 25)
        assert type(contact["confirmed"]) is bool


def test_only_a_government_page_confirms_a_number(contacts_by_number):
    for contact in contacts_by_number.values():
        if contact["confirmed"]:
            assert urlsplit(contact["source_url"]).hostname.endswith(".gov.pk")
    assert urlsplit(contacts_by_number["1122"]["source_url"]).hostname == "rescuekp.gov.pk"


def test_unclear_hours_are_said_plainly(contacts_by_number):
    for number in ("1099", "0800-22227"):
        assert "not clear" in contacts_by_number[number]["hours_note"]


def test_911_is_not_confirmed_and_says_who_reports_the_hours(contacts_by_number):
    contact = contacts_by_number["911"]
    assert contact["confirmed"] is False
    assert "News reports" in contact["hours_note"]
    for service in ("police", "Rescue 1122", "domestic violence"):
        assert service in contact["for"]
