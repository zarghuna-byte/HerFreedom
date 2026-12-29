"""Checks the committed notebooks without running them, and the small tools that run them."""

import json
import os
import re
import shutil
import subprocess
import sys
from collections.abc import Iterator
from datetime import date
from pathlib import Path
from unittest import mock

import nbformat
import pytest

from backend.config import REPO_ROOT
from backend.schemas.ml import RESULTS_FILE, STUDY_LABEL, UNUSUAL_MEANING, MlResults
from backend.tests.test_copy import BANNED_PHRASES, OLD_NAMES, find
from notebooks import run
from notebooks.compare import checksum, compare

FOLDER = REPO_ROOT / "notebooks"
NAMES = (
    "01_data_exploration.ipynb",
    "02_preprocessing.ipynb",
    "03_supervised_learning.ipynb",
    "04_hotspot_clustering.ipynb",
    "05_anomaly_detection.ipynb",
)
# Such as /Users/name/file or C:\Users\name. A web address or `data/raw` is fine.
ABSOLUTE_PATH = re.compile(r"(?<![\w.:/~-])/(?:Users|home|root|private|tmp|var|opt|usr|Library|Volumes)/|\b[A-Za-z]:\\+\w")
# Columns of the raw files about a person. They must not be shown, not even by name.
PERSONAL = re.compile(r"\b(?:sex_of|age_of|age_band_of|lsoa_of)_|_imd_decile", re.IGNORECASE)


def read(name: str) -> nbformat.NotebookNode:
    return nbformat.read(FOLDER / name, as_version=4)


def code_cells(notebook: nbformat.NotebookNode) -> list[nbformat.NotebookNode]:
    return [cell for cell in notebook.cells if cell.cell_type == "code"]


def all_outputs(notebook: nbformat.NotebookNode) -> list[nbformat.NotebookNode]:
    return [output for cell in code_cells(notebook) for output in cell.outputs]


# The committed notebooks


def test_there_are_five_small_notebooks():
    files = sorted(FOLDER.glob("*.ipynb"))
    assert [file.name for file in files] == list(NAMES)
    assert sum(file.stat().st_size for file in files) < 5_000_000


@pytest.mark.parametrize("name", NAMES)
def test_a_notebook_was_run_from_top_to_bottom_without_an_error(name):
    notebook = read(name)
    nbformat.validate(notebook)
    cells = code_cells(notebook)
    assert cells and [cell.execution_count for cell in cells] == list(range(1, len(cells) + 1))
    problems = [
        output for output in all_outputs(notebook) if output.output_type == "error" or output.get("name") == "stderr"
    ]
    assert problems == []


@pytest.mark.parametrize("name", NAMES)
def test_a_notebook_starts_with_the_label_and_uses_the_code_of_the_study(name):
    notebook = read(name)
    assert notebook.cells[0].cell_type == "markdown" and STUDY_LABEL in notebook.cells[0].source
    assert any(re.search(r"^from backend\.ml\.\w+ import ", cell.source, re.MULTILINE) for cell in code_cells(notebook))


@pytest.mark.parametrize("name", NAMES)
def test_a_notebook_compared_its_numbers_with_the_saved_results(name):
    [check] = [cell for cell in code_cells(read(name)) if "compare(" in cell.source]
    assert re.search(r"^assert ", check.source, re.MULTILINE)
    assert "All agree with ml_results.json" in "".join(output.get("text", "") for output in check.outputs)


@pytest.mark.parametrize("name", NAMES)
def test_a_notebook_was_compared_with_the_results_that_are_saved_now(name):
    saved = MlResults.model_validate_json((REPO_ROOT / "data" / RESULTS_FILE).read_bytes())
    last = "".join(output.get("text", "") for output in code_cells(read(name))[-1].outputs)
    assert f"Checksum of the saved results: {checksum(saved)}" in last, (
        f"{name} was run with other results than ml_results.json has now. Run `make notebooks`."
    )


@pytest.mark.parametrize("name", NAMES)
def test_a_notebook_gives_nothing_away_about_a_computer_or_a_person(name):
    text = (FOLDER / name).read_text(encoding="utf-8")
    assert ABSOLUTE_PATH.findall(text) == []
    assert str(REPO_ROOT) not in text and str(Path.home()) not in text
    notebook = read(name)
    assert set(notebook.metadata) == {"kernelspec", "language_info"}
    # nbclient can save the time of every cell here.
    assert [cell.metadata for cell in notebook.cells if cell.metadata] == []
    assert PERSONAL.findall(json.dumps(all_outputs(notebook))) == []


@pytest.mark.parametrize("name", NAMES)
def test_a_notebook_uses_the_words_of_the_project(name):
    text = " ".join(cell.source for cell in read(name).cells)
    assert find(BANNED_PHRASES, text) == find(OLD_NAMES, text) == []


def test_the_notebook_on_unusual_records_says_what_unusual_means():
    assert UNUSUAL_MEANING in read("05_anomaly_detection.ipynb").cells[0].source


@pytest.mark.parametrize(
    ("text", "is_path"),
    [
        ('File "/Users/someone/project/a.py"', True),
        ("/home/someone/a.py", True),
        (r'"C:\\Users\\someone"', True),
        ("https://www.gov.uk/home/page", False),
        ("the files in data/raw/", False),
    ],
)
def test_the_check_finds_an_absolute_path(text, is_path):
    assert bool(ABSOLUTE_PATH.search(text)) == is_path


# Running them


@pytest.fixture
def raw_dir(tmp_path) -> Iterator[Path]:
    """A folder that has every raw file. The files are empty. The runner's settings end with the test."""
    folder = tmp_path / "raw"
    folder.mkdir()
    for file in run.raw_files(folder):
        file.touch()
    with mock.patch.dict(os.environ):
        yield folder


def write_notebook(file: Path, *cells: str) -> Path:
    nbformat.write(nbformat.v4.new_notebook(cells=[nbformat.v4.new_code_cell(source) for source in cells]), file)
    return file


def test_the_runner_saves_the_outputs_and_no_run_time(raw_dir, tmp_path, monkeypatch):
    """The kernel is the Python of the project, also when the home folder has another one."""
    kernel = tmp_path / "home" / "kernels" / "python3" / "kernel.json"
    kernel.parent.mkdir(parents=True)
    kernel.write_text(json.dumps({"argv": ["false"], "display_name": "Another Python", "language": "python"}))
    monkeypatch.setenv("JUPYTER_PATH", str(tmp_path / "home"))
    monkeypatch.setenv("JUPYTER_DATA_DIR", str(tmp_path / "home"))

    file = write_notebook(tmp_path / "a.ipynb", "import os, sys\nprint(sys.prefix)", "print(os.path.basename(os.getcwd()))")
    run.main([file], raw_dir)
    first, second = code_cells(nbformat.read(file, as_version=4))
    assert (first.execution_count, second.execution_count) == (1, 2)
    assert first.outputs[0].text.strip() == sys.prefix
    assert second.outputs[0].text.strip() == tmp_path.name
    assert first.metadata == second.metadata == {}


def test_a_new_copy_of_the_project_runs_without_a_warning(raw_dir, tmp_path, monkeypatch, recwarn, capfd):
    """There the folder for the settings does not exist yet, and IPython complains when nobody makes it."""
    monkeypatch.setattr(run, "SETTINGS", tmp_path / "new" / "notebook-settings")
    run.main([write_notebook(tmp_path / "a.ipynb", "1")], raw_dir)
    assert [str(warning.message) for warning in recwarn] == []
    assert capfd.readouterr().err == ""


def test_a_notebook_with_an_error_is_not_saved(raw_dir, tmp_path):
    file = write_notebook(tmp_path / "a.ipynb", "1 / 0")
    before = file.read_bytes()
    with pytest.raises(SystemExit) as stopped:
        run.main([file], raw_dir)
    assert "a.ipynb" in stopped.value.code and "ZeroDivisionError" in stopped.value.code
    assert file.read_bytes() == before


def test_a_notebook_is_not_saved_when_its_kernel_stops(raw_dir, tmp_path):
    file = write_notebook(tmp_path / "a.ipynb", "import os\nos._exit(1)")
    before = file.read_bytes()
    with pytest.raises(SystemExit) as stopped:
        run.main([file], raw_dir)
    assert "a.ipynb" in stopped.value.code and "memory" in stopped.value.code and "\n" not in stopped.value.code
    assert file.read_bytes() == before


def test_without_the_raw_files_the_runner_names_make_ml(raw_dir, tmp_path):
    file = write_notebook(tmp_path / "a.ipynb", "1")
    before = file.read_bytes()
    run.raw_files(raw_dir)[-1].unlink()
    with pytest.raises(SystemExit) as stopped:
        run.main([file], raw_dir)
    assert "make ml" in stopped.value.code and "\n" not in stopped.value.code
    assert file.read_bytes() == before


def test_make_notebooks_uses_the_same_settings_as_make_ml():
    def recipe(target: str) -> str:
        if shutil.which("make") is None:
            pytest.skip("This test needs make, which Windows does not have.")
        shown = subprocess.run(["make", "-n", target], cwd=REPO_ROOT, capture_output=True, text=True, check=True)
        return shown.stdout.strip()

    ml, notebooks = recipe("ml"), recipe("notebooks")
    assert ml.endswith("-m backend.ml.evaluate") and "NUM_THREADS=1" in ml
    assert notebooks == ml.replace("-m backend.ml.evaluate", "-m notebooks.run")


# Comparing them with the saved results


def test_compare_counts_the_numbers_and_names_the_ones_that_differ():
    ours = {"year": 2025, "scores": [{"f1": 0.4, "label": "Fatal"}, {"f1": 0.5, "label": "Slight"}]}
    assert compare(ours, ours, 0.0001) == (3, [])
    other = {"year": 2025, "scores": [{"f1": 0.4001, "label": "Fatal"}, {"f1": 0.5002, "label": "Slight"}]}
    assert compare(ours, other, 0.0001) == (3, ["scores.1.f1"])


@pytest.mark.parametrize("saved", [{"a": 1}, {"a": 1, "b": 2, "c": 3}, {"a": 1, "b": "2"}, {"a": 1, "b": float("nan")}])
def test_compare_notices_a_number_that_only_one_side_has(saved):
    _, wrong = compare({"a": 1, "b": 2}, saved, 0.0001)
    assert len(wrong) == 1


def test_the_checksum_changes_with_every_result_but_not_with_the_date():
    saved = MlResults.model_validate_json((REPO_ROOT / "data" / RESULTS_FILE).read_bytes())
    assert checksum(saved.model_copy(update={"generated_on": date(2000, 1, 1)})) == checksum(saved)

    number, text = saved.model_copy(deep=True), saved.model_copy(deep=True)
    number.hotspots.groups[-1].collisions += 1
    text.data_quality.notes[-1] += "."
    assert len({checksum(saved), checksum(number), checksum(text)}) == 3


def test_the_checksum_does_not_change_when_only_the_order_in_the_file_does():
    saved = MlResults.model_validate_json((REPO_ROOT / "data" / RESULTS_FILE).read_bytes())
    turned = saved.model_copy(deep=True)
    shares = turned.data_quality.injury_based_share_per_year
    turned.data_quality.injury_based_share_per_year = dict(reversed(shares.items()))
    assert list(turned.data_quality.injury_based_share_per_year) != list(shares)
    assert checksum(turned) == checksum(saved)
