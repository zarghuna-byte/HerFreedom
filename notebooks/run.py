"""Runs the notebooks of the collision study from top to bottom and saves what they show in the same files.

UK road-collision study. Not about Peshawar and not about harassment.

Run it with: make notebooks
"""

import os
import sys
from collections.abc import Sequence
from pathlib import Path

import nbformat
from nbclient import NotebookClient
from nbclient.exceptions import CellExecutionError, DeadKernelError

from backend.ml.download import RAW_DIR, TABLES, YEARS, file_name

NOTEBOOKS = sorted(Path(__file__).parent.glob("*.ipynb"))
# Jupyter, IPython and matplotlib keep settings in the home folder, and a kernel there can start another Python.
# With a folder inside .venv, nothing in the home folder is read or changed.
SETTINGS = Path(sys.prefix) / "notebook-settings"


def raw_files(raw_dir: Path) -> list[Path]:
    return [raw_dir / file_name(table, year) for year in YEARS for table in TABLES]


def main(notebooks: Sequence[Path] = NOTEBOOKS, raw_dir: Path = RAW_DIR) -> None:
    if not all(file.exists() for file in raw_files(raw_dir)):
        sys.exit("The notebooks need the raw STATS19 files in data/raw, so run `make ml` first, which downloads them.")
    use_project_settings()
    for file in notebooks:
        print(file.name, flush=True)
        run_notebook(file)


def use_project_settings() -> None:
    SETTINGS.mkdir(parents=True, exist_ok=True)  # otherwise IPython warns and uses another folder
    os.environ |= {
        "JUPYTER_PATH": "",
        "JUPYTER_PREFER_ENV_PATH": "1",
        "JUPYTER_DATA_DIR": str(SETTINGS / "jupyter"),
        "IPYTHONDIR": str(SETTINGS / "ipython"),
        "MPLCONFIGDIR": str(SETTINGS / "matplotlib"),
    }
    # Makes matplotlib's list of fonts now. In a notebook, the message about it would end up in the outputs.
    import matplotlib.font_manager  # noqa: F401


def run_notebook(file: Path) -> None:
    """Run every cell in a new kernel. The file changes only when all of them work."""
    notebook = nbformat.read(file, as_version=4)
    client = NotebookClient(
        notebook,
        kernel_name="python3",
        resources={"metadata": {"path": str(file.parent)}},  # the folder to run in
        record_timing=False,  # the times would be different in every run
    )
    # Without this, the kernel warns that other programs on the computer could listen in.
    client.create_kernel_manager().transport_encryption = "auto"
    try:
        client.execute()
    except CellExecutionError as error:
        sys.exit(f"{file.name} stopped with an error and was not saved.\n{error}")
    except DeadKernelError:
        sys.exit(f"{file.name} was not saved, because its kernel stopped. This often means too little free memory.")
    part = file.with_name(file.name + ".part")
    nbformat.write(notebook, part)
    part.replace(file)


if __name__ == "__main__":
    main()
