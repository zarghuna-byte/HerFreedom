"""Downloads the UK road-collision files (STATS19) from the Department for Transport.

Run it with: .venv/bin/python -m backend.ml.download
"""

import shutil
from collections.abc import Iterable
from pathlib import Path
from urllib.request import Request, urlopen

from backend.config import REPO_ROOT

YEARS = range(2021, 2026)
TABLES = ("collision", "vehicle", "casualty")
RAW_DIR = REPO_ROOT / "data" / "raw"
BASE_URL = "https://data.dft.gov.uk/road-accidents-safety-data/"
# Every file starts with this column. A web page or an empty file does not.
FIRST_COLUMN = b"collision_index"


def file_name(table: str, year: int) -> str:
    return f"dft-road-casualty-statistics-{table}-{year}.csv"


def download(years: Iterable[int] = YEARS, raw_dir: Path = RAW_DIR) -> list[Path]:
    """Get the three files for each year. Files that are already there are kept as they are."""
    raw_dir.mkdir(parents=True, exist_ok=True)
    files = [raw_dir / file_name(table, year) for year in years for table in TABLES]
    for file in files:
        if not file.exists():
            _fetch(BASE_URL + file.name, file)
    return files


def _fetch(url: str, file: Path) -> None:
    """Save under a temporary name first, so a broken download is never taken for a good one."""
    part = file.with_name(file.name + ".part")
    request = Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; csv-download)"})
    try:
        with urlopen(request, timeout=60) as response, part.open("wb") as target:
            shutil.copyfileobj(response, target)
            expected_size = response.headers["Content-Length"]
        if expected_size is not None and part.stat().st_size != int(expected_size):
            raise OSError(f"The download of {file.name} was cut short. Run it again.")
        with part.open("rb") as saved:
            if not saved.readline().startswith(FIRST_COLUMN):
                raise OSError(f"The website did not send the CSV file {file.name}. Run it again later.")
        part.replace(file)
    finally:
        part.unlink(missing_ok=True)


if __name__ == "__main__":
    for saved_file in download():
        print(saved_file.name)
