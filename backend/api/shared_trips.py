"""The page behind a share link. Whoever has the link can open it without an account."""

import hmac
from hashlib import sha256

from fastapi import APIRouter, Request, Response

from backend.api.deps import Database, Now, client_address
from backend.api.errors import BY_STATUS, ApiError
from backend.schemas.trips import SharedTripOut
from backend.services import trip_service

router = APIRouter(prefix="/api/shared-trips", tags=["shared trips"])

# Browsers must not keep the reply, and search engines must not list it.
KEEP_PRIVATE = {"Cache-Control": "no-store", "X-Robots-Tag": "noindex"}


def count_wrong_link(request: Request) -> None:
    """Only wrong links count. Otherwise one visitor could lock out everyone who shares her address."""
    state = request.app.state
    address = client_address(request)
    key = hmac.new(state.settings.secret_key.encode(), f"shared trip\n{address}".encode(), sha256).hexdigest()
    if not state.shared_trip_limiter.hit(key):
        raise ApiError(429, *BY_STATUS[429], headers=KEEP_PRIVATE)


# `:path` also takes a token with a slash in it, so that every wrong link gets the same reply.
@router.get("/{token:path}")
def shared_trip(token: str, request: Request, response: Response, db: Database, now: Now) -> SharedTripOut:
    trip = trip_service.find_shared_trip(db, token, now)
    if trip is None:
        count_wrong_link(request)
        raise ApiError(
            404,
            "not_found",
            "This link does not show a trip. Please check that it is complete. Links stop working when sharing ends.",
            headers=KEEP_PRIVATE,
        )
    response.headers.update(KEEP_PRIVATE)
    return trip_service.shared_trip_out(trip, now)
