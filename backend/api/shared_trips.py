"""The page behind a share link. Whoever has the link can open it without an account."""

import hmac
from hashlib import sha256

from fastapi import APIRouter, Request, Response

from backend.api.deps import Database, Now
from backend.api.errors import BY_STATUS, ApiError
from backend.schemas.trips import SharedTripOut
from backend.services import trip_service

router = APIRouter(prefix="/api/shared-trips", tags=["shared trips"])

# Browsers must not keep the reply, and search engines must not list it.
KEEP_PRIVATE = {"Cache-Control": "no-store", "X-Robots-Tag": "noindex"}


def limit_guesses(request: Request) -> None:
    """Counts every opening, so that a working link in between does not reset the count."""
    state = request.app.state
    ip = request.client.host if request.client else ""
    key = hmac.new(state.settings.secret_key.encode(), f"shared trip\n{ip}".encode(), sha256).hexdigest()
    if not state.shared_trip_limiter.hit(key):
        raise ApiError(429, *BY_STATUS[429], headers=KEEP_PRIVATE)


# `:path` also takes a token with a slash in it, so that every wrong link gets the same reply.
@router.get("/{token:path}")
def shared_trip(token: str, request: Request, response: Response, db: Database, now: Now) -> SharedTripOut:
    limit_guesses(request)
    trip = trip_service.find_shared_trip(db, token, now)
    if trip is None:
        raise ApiError(
            404,
            "not_found",
            "This link does not show a trip. Please check that it is complete. Links stop working when sharing ends.",
            headers=KEEP_PRIVATE,
        )
    response.headers.update(KEEP_PRIVATE)
    return trip_service.shared_trip_out(trip, now)
