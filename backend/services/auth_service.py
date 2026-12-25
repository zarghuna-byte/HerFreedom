"""Accounts: passwords, sessions, preferences, export and erase.

Nothing here commits. The endpoint does that once, at the end, so a failure changes nothing.
"""

import hmac
import secrets
from collections.abc import Callable
from datetime import datetime, timedelta
from hashlib import sha256
from typing import Any

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.database.users import Role, User, UserSession
from backend.schemas.accounts import Account, Preferences

SESSION_LENGTH = timedelta(days=7)

hasher = PasswordHasher()  # Argon2id
# Checked when the email is unknown, so that the reply takes as long as for a wrong password.
NO_ACCOUNT_HASH = hasher.hash(secrets.token_urlsafe())


# Accounts and passwords


class EmailTaken(Exception):
    """Another account has this email."""


def create_user(db: Session, email: str, password: str, display_name: str, role: Role = "user") -> User:
    user = User(email=email, display_name=display_name, password_hash=hasher.hash(password), role=role)
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        raise EmailTaken from None
    return user


def find_user(db: Session, email: str) -> User | None:
    return db.scalar(select(User).where(User.email == email))


def password_matches(user: User | None, password: str) -> bool:
    try:
        hasher.verify(user.password_hash if user else NO_ACCOUNT_HASH, password)
    except VerifyMismatchError:
        return False
    return user is not None


def attempt_key(secret_key: str, ip: str, email: str) -> str:
    """Names one address trying one email, without keeping either of them."""
    return hmac.new(secret_key.encode(), f"password attempt\n{ip}\n{email}".encode(), sha256).hexdigest()


# Sessions


def hash_token(token: str) -> str:
    return sha256(token.encode()).hexdigest()


def start_session(db: Session, user: User, now: datetime) -> str:
    """Returns the token for the user's cookie."""
    db.execute(delete(UserSession).where(UserSession.expires_at <= now))
    token = secrets.token_urlsafe(32)
    db.add(UserSession(token_hash=hash_token(token), user_id=user.id, expires_at=now + SESSION_LENGTH))
    return token


def end_session(db: Session, token: str) -> None:
    db.execute(delete(UserSession).where(UserSession.token_hash == hash_token(token)))


def find_session_user(db: Session, token: str, now: datetime) -> User | None:
    return db.scalar(
        select(User)
        .join(UserSession)
        .where(UserSession.token_hash == hash_token(token), UserSession.expires_at > now)
    )


# Hooks for features that keep something about a user. Register functions of a module, once, when
# the module is imported. Hooks run inside the request's transaction and must not commit.

ExportHook = Callable[[Session, str], Any]
EraseHook = Callable[[Session, str], None]
PreferenceHook = Callable[[Session, str, Preferences], None]

_exports: dict[str, ExportHook] = {}
_erasers: list[EraseHook] = []
_preference_hooks: list[PreferenceHook] = []


def register_export(name: str, fn: ExportHook) -> None:
    """Add `fn(db, user_id)` to the export under `name`. It returns data that is ready for JSON."""
    if _exports.setdefault(name, fn) is not fn:
        raise ValueError(f"Another export is already called {name!r}.")


def register_erase(fn: EraseHook) -> None:
    """Call `fn(db, user_id)` when an account is deleted, before the user is gone."""
    if fn not in _erasers:
        _erasers.append(fn)


def on_preference_change(fn: PreferenceHook) -> None:
    """Call `fn(db, user_id, preferences)` after each save, also when the values stay the same."""
    if fn not in _preference_hooks:
        _preference_hooks.append(fn)


def export_profile(db: Session, user_id: str) -> dict[str, Any]:
    return Account.model_validate(db.get_one(User, user_id)).model_dump()


register_export("account", export_profile)


def export_account(db: Session, user_id: str) -> dict[str, Any]:
    return {name: fn(db, user_id) for name, fn in _exports.items()}


def save_preferences(db: Session, user: User, preferences: Preferences) -> None:
    user.route_history = preferences.route_history
    db.flush()
    for fn in _preference_hooks:
        fn(db, user.id, preferences)


def erase_account(db: Session, user_id: str) -> None:
    for fn in _erasers:
        fn(db, user_id)
    db.execute(delete(UserSession).where(UserSession.user_id == user_id))
    db.execute(delete(User).where(User.id == user_id))
