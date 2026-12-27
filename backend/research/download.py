"""Download official aggregate research workbooks to the ignored data/raw folder."""
from pathlib import Path
from urllib.request import Request, urlopen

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


if __name__ == "__main__":
    for path in download():
        print(path.name)
