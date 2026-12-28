"""The survey tables and the casualty totals, from the official files to the endpoints."""

import json

import pytest
from openpyxl import Workbook

from backend.research import download


def test_published_tables_keep_marks_for_held_back_numbers(tmp_path):
    (tmp_path / "raw").mkdir()
    for workbook, _, _ in download.TABLES.values():
        book = Workbook()
        sheet = book.active
        sheet.title = "Table 1"
        for row in (["Table 1: Survey prevalence"], [None, None], ["Characteristic", "Estimate"], ["Females", "[c]"]):
            sheet.append(row)
        book.save(tmp_path / "raw" / workbook)
    harassment, _ = download.write_tables(tmp_path)
    content = json.loads(harassment.read_text(encoding="utf-8"))
    assert content["geography"] == "England and Wales"
    assert content["tables"]["Table 1"]["title"] == "Table 1: Survey prevalence"
    assert content["tables"]["Table 1"]["rows"][-1] == ["Females", "[c]"]


@pytest.mark.parametrize("path, geography", [("harassment", "England and Wales"), ("transport-safety", "Great Britain")])
def test_a_new_copy_of_the_project_has_the_tables(client, path, geography):
    body = client.get(f"/api/research/{path}").json()
    assert body["geography"] == geography and len(body["tables"]) >= 4
    assert all(table["rows"] for table in body["tables"].values())


def test_the_casualty_totals_add_up(client):
    body = client.get("/api/models/casualties").json()
    assert body["classified_sex_rows"] + body["unclassified_sex_rows"] == body["casualty_rows"]
    for counts in ("sex_counts", "severity_counts", "age_band_counts", "year_counts"):
        assert sum(body[counts].values()) == body["classified_sex_rows"], counts


def test_missing_files_are_said_plainly(client, tmp_path):
    client.app.state.settings.data_dir = tmp_path
    for path in ("/api/research/harassment", "/api/models/casualties"):
        reply = client.get(path)
        assert (reply.status_code, reply.json()["detail"]["code"]) == (503, "results_missing")
