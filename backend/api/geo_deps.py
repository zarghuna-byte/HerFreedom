"""The map snapshot for the endpoints. It is large, so the whole process shares one copy."""

import logging
from collections.abc import Callable
from functools import cache
from pathlib import Path
from threading import Lock, Thread
from typing import Annotated

from fastapi import Depends, Request

from backend.geo.store import GeoStore
from backend.services.facility_service import FacilityService

logger = logging.getLogger(__name__)

# Without it, visitors who arrive together would each load the map or prepare the names.
_loading = Lock()
_latest_service: FacilityService | None = None


@cache
def _load(data_dir: Path) -> GeoStore:
    return GeoStore.load(data_dir)


def _load_once(data_dir: Path) -> GeoStore:
    with _loading:
        return _load(data_dir)


def get_store(request: Request) -> GeoStore:
    """The map snapshot. A request that comes before it is loaded waits for it. Tests can replace it."""
    return _load_once(request.app.state.settings.data_dir)


Store = Annotated[GeoStore, Depends(get_store)]


def get_facility_service(store: Store) -> FacilityService:
    """The service for this map. It is kept, so that the names are prepared only once."""
    global _latest_service
    with _loading:
        if _latest_service is None or _latest_service.store is not store:
            _latest_service = FacilityService(store)
        return _latest_service


Facilities = Annotated[FacilityService, Depends(get_facility_service)]


def load_in_background(data_dir: Path, prepare: Callable[[GeoStore], None]) -> None:
    """Starts to load the map now, so that the first visitor does not wait. A stopping server drops it.

    `prepare` gets the map when it is there, for work that a feature wants done before its first visitor.
    """

    def load() -> None:
        try:
            store = _load_once(data_dir)
            get_facility_service(store)
            prepare(store)
        except Exception:
            # The log leaves out the error's message. See backend/api/crash_log.py.
            logger.exception("The map could not be loaded. Places, facilities and routes do not work without it.")

    Thread(target=load, daemon=True).start()
