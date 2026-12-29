"""Checks the words SheRoute uses. See "Global Constraints" in the plan."""

import re
from collections.abc import Iterator
from pathlib import Path

from backend.config import REPO_ROOT

BANNED_PHRASES = re.compile(
    r"safest|completely safe|guaranteed safe|unsafe route|dangerous area|dangerous route",
    re.IGNORECASE,
)
OLD_NAMES = re.compile(r"her[\s_-]?freedom|urban[\s_-]?shield", re.IGNORECASE)

PRODUCT = [
    REPO_ROOT / name
    for name in ("backend", "frontend/src", "frontend/public", "frontend/index.html", "frontend/package.json")
]
DOCS = [REPO_ROOT / name for name in ("README.md", "documentation", "Makefile", ".env.example")]


def files_under(paths: list[Path]) -> Iterator[Path]:
    for path in paths:
        for file in [path] if path.is_file() else sorted(path.rglob("*")):
            is_test = "tests" in file.parts or ".test." in file.name
            if file.is_file() and not is_test and "__pycache__" not in file.parts:
                yield file


def find(pattern: re.Pattern[str], text: str) -> list[str]:
    """Matches in the text, also when a phrase is split over two lines."""
    return pattern.findall(re.sub(r"\s+", " ", text))


def problems(pattern: re.Pattern[str], paths: list[Path]) -> dict[str, list[str]]:
    found = {
        str(file.relative_to(REPO_ROOT)): find(pattern, file.read_text(encoding="utf-8", errors="ignore"))
        for file in files_under(paths)
    }
    return {name: matches for name, matches in found.items() if matches}


def test_no_banned_phrases_in_the_product():
    assert problems(BANNED_PHRASES, PRODUCT) == {}


def test_no_old_names_in_the_product_or_docs():
    assert problems(OLD_NAMES, PRODUCT + DOCS) == {}


def test_the_check_reads_the_real_files():
    names = {file.relative_to(REPO_ROOT).as_posix() for file in files_under(PRODUCT + DOCS)}
    assert {
        "backend/main.py",
        "frontend/src/App.tsx",
        "frontend/index.html",
        "documentation/SheRoute_Blueprint.md",
        "README.md",
    } <= names


def test_the_check_finds_split_and_capitalised_phrases():
    assert find(BANNED_PHRASES, "This is the Safest way.") == ["Safest"]
    assert find(BANNED_PHRASES, "a completely\n      safe street") == ["completely safe"]
    assert find(BANNED_PHRASES, "Unsafe pedestrian infrastructure") == []
    assert find(OLD_NAMES, "Her Freedom, HerFreedom, Her_Freedom, UrbanShield") == [
        "Her Freedom", "HerFreedom", "Her_Freedom", "UrbanShield",
    ]
