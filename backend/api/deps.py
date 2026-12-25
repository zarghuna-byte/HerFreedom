"""Shared by the endpoints: database, time, who is signed in, and the limited password check."""

from datetime import datetime
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from backend.api.errors import BY_STATUS, ApiError
from backend.database.users import User
from backend.db import get_db, get_now
from backend.services import auth_service

SESSION_COOKIE = "sheroute_session"

Database = Annotated[Session, Depends(get_db)]
Now = Annotated[datetime, Depends(get_now)]


def optional_user(request: Request, db: Database, now: Now) -> User | None:
    """The signed-in user, or None for a guest."""
    token = request.cookies.get(SESSION_COOKIE)
    return auth_service.find_session_user(db, token, now) if token else None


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


def check_password(request: Request, email: str, user: User | None, password: str) -> bool:
    """After 10 wrong passwords in 15 minutes from one address, even the right one gets 429."""
    state = request.app.state
    ip = request.client.host if request.client else ""
    key = auth_service.attempt_key(state.settings.secret_key, ip, email)
    # Counted before the check, so that many tries at the same moment cannot slip through.
    if not state.login_limiter.hit(key):
        raise ApiError(429, *BY_STATUS[429])
    if not auth_service.password_matches(user, password):
        return False
    state.login_limiter.clear(key)
    return True
