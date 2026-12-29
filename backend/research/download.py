"""Downloads the official survey workbooks to data/raw, and writes the tables that the app shows to data/processed."""

import json
from pathlib import Path
from urllib.request import Request, urlopen

from openpyxl import load_workbook

from backend.config import REPO_ROOT

FILES = {
    "ons_harassment_yemarch2026.xlsx": "https://www.ons.gov.uk/file?uri=%2Fpeoplepopulationandcommunity%2Fcrimeandjustice%2Fdatasets%2Fharassmentfindingsfromthecrimesurveyforenglandandwales%2Fyearendingmarch2026%2Fharassmenttablesyemarch2026.xlsx",
    "dft_personal_safety_transport.xlsx": "https://assets.publishing.service.gov.uk/media/6ae332ae83b993d8d93eb754/personal-safety-on-transport-supplementary-tables.xlsx",
}


def download(directory: Path = REPO_ROOT / "data" / "raw") -> list[Path]:
    directory.mkdir(parents=True, exist_ok=True)
    outputs = []
    for name, url in FILES.items():
        target = directory / name
        if target.exists():
            outputs.append(target)
            continue
        part = target.with_name(target.name + ".part")
        try:
            with urlopen(Request(url, headers={"User-Agent": "SheRoute research data client"}), timeout=60) as response:
                data = response.read()
            if not data.startswith(b"PK\x03\x04"):
                raise OSError(f"The official source did not return an Excel workbook: {name}")
            part.write_bytes(data)
            part.replace(target)
        finally:
            part.unlink(missing_ok=True)
        outputs.append(target)
    return outputs


# What the app shows: the file it reads, the workbook it comes from, the sheets, and what the numbers are.
TABLES = {
    "research_harassment.json": (
        "ons_harassment_yemarch2026.xlsx", ("Table 1", "Table 3", "Table 4", "Table 6"),
        {
            "source": "ONS Crime Survey for England and Wales harassment tables",
            "geography": "England and Wales", "period": "Year ending March 2026",
            "unit": "Survey prevalence estimates (%) and unweighted bases",
        },
    ),
    "research_transport.json": (
        "dft_personal_safety_transport.xlsx", ("Table 1", "Table 2", "Table 3", "Table 7", "Table 10", "Table 14"),
        {
            "source": "DfT Personal Safety on Transport supplementary tables (NatCen survey)",
            "geography": "Great Britain", "period": "Fieldwork 6 March–6 April 2025; published 26 February 2026",
            "unit": "Survey proportions; not police incident counts",
        },
    ),
}


def read_tables(workbook_file: Path, sheets: tuple[str, ...]) -> dict:
    """The rows as published. Marks such as [c] mean that a number is held back, and they stay as they are."""
    workbook = load_workbook(workbook_file, data_only=True, read_only=True)
    tables = {}
    for name in sheets:
        if name not in workbook.sheetnames:
            continue
        rows = [
            [value if isinstance(value, (str, int, float)) or value is None else str(value) for value in row]
            for row in workbook[name].iter_rows(values_only=True)
            if any(value is not None for value in row)
        ]
        title = next((str(row[0]).strip() for row in rows[:1] if row[0]), name)
        tables[name] = {"title": title, "rows": rows}
    workbook.close()
    return tables


def write_tables(data_dir: Path = REPO_ROOT / "data") -> list[Path]:
    processed = data_dir / "processed"
    processed.mkdir(parents=True, exist_ok=True)
    files = []
    for name, (workbook, sheets, about) in TABLES.items():
        file = processed / name
        part = file.with_name(file.name + ".part")
        content = about | {"tables": read_tables(data_dir / "raw" / workbook, sheets)}
        part.write_text(json.dumps(content, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        part.replace(file)
        files.append(file)
    return files


if __name__ == "__main__":
    for path in [*download(), *write_tables()]:
        print(path.name)
