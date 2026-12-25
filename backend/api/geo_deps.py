"""The map snapshot for the endpoints. It is large, so the whole process shares one copy."""

from functools import cache
from pathlib import Path
from threading import Lock
from typing import Annotated

from fastapi import Depends, Request

from backend.geo.store import GeoStore
from backend.services.facility_service import FacilityService

_loading = Lock()
_latest_service: FacilityService | None = None


@cache
def _load(data_dir: Path) -> GeoStore:
    return GeoStore.load(data_dir)


def get_store(request: Request) -> GeoStore:
    """The map snapshot, loaded at the first request that needs it. Tests can replace it."""
    # Without the lock, visitors who arrive together would each load their own copy.
    with _loading:
        return _load(request.app.state.settings.data_dir)


Store = Annotated[GeoStore, Depends(get_store)]


def get_facility_service(store: Store) -> FacilityService:
    """The service for this map. It is kept, so that the names are prepared only once."""
    global _latest_service
    service = _latest_service
    if service is None or service.store is not store:
        service = _latest_service = FacilityService(store)
    return service


Facilities = Annotated[FacilityService, Depends(get_facility_service)]
