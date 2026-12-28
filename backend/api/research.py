"""Published survey tables. They are totals for large areas, and never become places on a map."""

import json
import logging
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, Request

from backend.api.errors import ApiError

router = APIRouter(prefix="/api/research", tags=["research"])
logger = logging.getLogger(__name__)

# `backend.research.download` writes these from the official workbooks.
HARASSMENT_FILE = Path("processed") / "research_harassment.json"
TRANSPORT_FILE = Path("processed") / "research_transport.json"


@lru_cache(maxsize=4)
def _tables(path: str, modified: int) -> dict:
    del modified  # part of the key: a new file is read again
    return json.loads(Path(path).read_bytes())


def _load(request: Request, name: Path) -> dict:
    file = request.app.state.settings.data_dir / name
    try:
        return _tables(str(file), file.stat().st_mtime_ns)
    except (OSError, ValueError) as error:
        logger.warning("Cannot use %s (%s). Run `make research-data` to write it.", name.name, type(error).__name__)
        raise ApiError(503, "results_missing", "These survey tables are not available on this server.") from None


@router.get("/harassment")
def harassment(request: Request) -> dict:
    return _load(request, HARASSMENT_FILE)


@router.get("/transport-safety")
def transport_safety(request: Request) -> dict:
    return _load(request, TRANSPORT_FILE)
