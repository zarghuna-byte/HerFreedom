"""Shared by the endpoints: database, time, who is signed in, and the limited password check."""

from datetime import datetime
from ipaddress import ip_address, ip_network
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from backend.api.errors import BY_STATUS, ApiError
from backend.database.users import User
from backend.db import get_db, get_now
from backend.services import auth_service

SESSION_COOKIE = "sheroute_session"
# With each personal request, a page says whose page it is: the id of the account.
ACCOUNT_HEADER = "X-SheRoute-Account"

Database = Annotated[Session, Depends(get_db)]
Now = Annotated[datetime, Depends(get_now)]


def optional_user(request: Request, db: Database, now: Now) -> User | None:
    """The signed-in user, or None for a guest.

    All tabs of a browser share one session. When someone else signs in in another tab, the page of the person before
    is still open. It must not show what belongs to the new person, and a press on it must not count for them.
    """
    token = request.cookies.get(SESSION_COOKIE)
    user = auth_service.find_session_user(db, token, now) if token else None
    if user and request.headers.get(ACCOUNT_HEADER, user.id) != user.id:
        raise ApiError(
            409,
            "account_changed",
            "Another account is signed in on this device now. To go on with your own, please sign in again.",
        )
    return user


OptionalUser = Annotated[User | None, Depends(optional_user)]


def current_user(user: OptionalUser) -> User:
    """The signed-in user. A guest gets 401."""
    if user is None:
        raise ApiError(401, *BY_STATUS[401])
    return user


CurrentUser = Annotated[User, Depends(current_user)]


def require_moderator(user: CurrentUser) -> User:
    """The signed-in moderator. Other users get 403."""
    if user.role != "moderator":
        raise ApiError(403, *BY_STATUS[403])
    return user


Moderator = Annotated[User, Depends(require_moderator)]


def client_address(request: Request) -> str:
    """The address that a limit counts. Never store or log it.

    One IPv6 customer has at least a /64 network, so all its addresses count as one.
    """
    host = request.client.host if request.client else ""
    try:
        address = ip_address(host)
    except ValueError:
        return host
    if address.version == 4:
        return str(address)
    if address.ipv4_mapped:
        return str(address.ipv4_mapped)
    return str(ip_network((address, 64), strict=False))


def check_password(request: Request, db: Session, email: str, user: User | None, password: str) -> bool:
    """After 10 wrong passwords in 15 minutes from one address, even the right one gets 429.

    It closes `db`, so that a request that waits for its turn holds no database connection. `db` opens
    again when it is used, but `user` is no longer part of it: change her with an UPDATE.
    """
    state = request.app.state
    address = client_address(request)
    key = auth_service.attempt_key(state.settings.secret_key, address, email)
    # Counted before the check, so that many tries at the same moment cannot slip through.
    if not state.login_limiter.hit(key):
        raise ApiError(429, *BY_STATUS[429])
    db.close()
    try:
        matches = auth_service.password_matches(user, password, address)
    except auth_service.TooBusy:
        state.login_limiter.take_back(key)  # no password was checked
        raise
    if not matches:
        return False
    state.login_limiter.clear(key)
    return True
