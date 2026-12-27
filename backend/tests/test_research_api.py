from pathlib import Path
from types import SimpleNamespace

from openpyxl import Workbook

from backend.api import research


def test_published_research_keeps_suppression_marks_and_scope(tmp_path: Path):
    raw = tmp_path / "raw"
    raw.mkdir()
    file = raw / research.ONS_FILE
    book = Workbook()
    sheet = book.active
    sheet.title = "Table 1"
    sheet.append(["Table 1: Survey prevalence"])
    sheet.append(["England and Wales, year ending March 2026"])
    sheet.append(["Characteristic", "Estimate"])
    sheet.append(["Females", "[c]"])
    book.save(file)
    request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(settings=SimpleNamespace(data_dir=tmp_path))))
    research._tables.cache_clear()

    result = research.harassment(request)

    assert result["geography"] == "England and Wales"
    assert result["unit"].endswith("unweighted bases")
    assert result["tables"]["Table 1"]["rows"][-1] == ["Females", "[c]"]
