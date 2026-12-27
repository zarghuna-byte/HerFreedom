"""Read published aggregate survey tables without turning them into incident-level data."""
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, Request
from openpyxl import load_workbook

from backend.api.errors import ApiError

router = APIRouter(prefix="/api/research", tags=["research"])
ONS_FILE = "ons_harassment_yemarch2026.xlsx"
DFT_FILE = "dft_personal_safety_transport.xlsx"


@lru_cache(maxsize=4)
def _tables(path: str, mtime: int, sheets: tuple[str, ...], source: str, geography: str, period: str, unit: str) -> dict:
    del mtime
    workbook = load_workbook(path, data_only=True, read_only=True)
    result = {}
    for name in sheets:
        if name not in workbook.sheetnames:
            continue
        sheet = workbook[name]
        title = next((str(row[0]).strip() for row in sheet.iter_rows(min_row=1, max_row=1, values_only=True) if row[0]), name)
        rows = []
        for raw in sheet.iter_rows(values_only=True):
            values = [value for value in raw]
            if not any(value is not None for value in values):
                continue
            # Retain full source rows including grouped and subheaders; cells such as [c] and [u]
            # carry suppression/low-base meaning and must not be interpreted as zero.
            rows.append([value if isinstance(value, (str, int, float)) or value is None else str(value) for value in values])
        result[name] = {"title": title, "rows": rows}
    workbook.close()
    return {"source": source, "geography": geography, "period": period, "unit": unit, "tables": result}


def _load(request: Request, filename: str, sheets: tuple[str, ...], source: str, geography: str, period: str, unit: str) -> dict:
    path = request.app.state.settings.data_dir / "raw" / filename
    try:
        return _tables(str(path), path.stat().st_mtime_ns, sheets, source, geography, period, unit)
    except (OSError, ValueError, KeyError) as error:
        raise ApiError(503, "research_data_missing", f"Published research tables are unavailable ({filename}).") from error


@router.get("/harassment")
def harassment(request: Request) -> dict:
    return _load(request, ONS_FILE, ("Table 1", "Table 3", "Table 4", "Table 6"),
                 "ONS Crime Survey for England and Wales harassment tables",
                 "England and Wales", "Year ending March 2026", "Survey prevalence estimates (%) and unweighted bases")


@router.get("/transport-safety")
def transport_safety(request: Request) -> dict:
    return _load(request, DFT_FILE, ("Table 1", "Table 2", "Table 3", "Table 7", "Table 10", "Table 14"),
                 "DfT Personal Safety on Transport supplementary tables (NatCen survey)",
                 "Great Britain", "Fieldwork 6 March–6 April 2025; published 26 February 2026",
                 "Survey proportions; not police incident counts")
