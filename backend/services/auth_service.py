"""Accounts: passwords, sessions, preferences, export and erase.

Nothing here commits. The endpoint does that once, at the end, so a failure changes nothing.
"""

import hmac
import secrets
from collections import Counter
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta
from hashlib import sha256
from threading import BoundedSemaphore, Lock
from typing import Any

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.database.users import Role, User, UserSession
from backend.schemas.accounts import Account, Preferences

SESSION_LENGTH = timedelta(days=7)

hasher = PasswordHasher()  # Argon2id
# Checked when the email is unknown, so that the reply takes as long as for a wrong password.
NO_ACCOUNT_HASH = hasher.hash(secrets.token_urlsafe())


# Password work


# Each password takes 64 MB of memory while it is worked on.
HASHES_AT_ONCE = 4
# Those who wait each hold one of the server's 40 worker threads. The other half stays free.
HASHES_WAITING = 16
# Running or waiting. So one visitor cannot keep the others from signing in.
HASHES_FOR_ONE_ADDRESS = 4

_running = BoundedSemaphore(HASHES_AT_ONCE)
# How many places each address holds now. Only in memory, and gone when the work is done. Never log it.
_places: Counter[str] = Counter()
_places_lock = Lock()


class TooBusy(Exception):
    """Too many passwords are waiting already, from everyone or from this address. The visitor gets 429."""


@contextmanager
def password_turn(address: str) -> Iterator[None]:
    with _places_lock:
        if _places.total() >= HASHES_AT_ONCE + HASHES_WAITING or _places[address] >= HASHES_FOR_ONE_ADDRESS:
            raise TooBusy
        _places[address] += 1
    try:
        with _running:
            yield
    finally:
        with _places_lock:
            _places[address] -= 1
            if not _places[address]:
                del _places[address]


def hash_password(password: str, address: str) -> str:
    with password_turn(address):
        return hasher.hash(password)


def password_matches(user: User | None, password: str, address: str) -> bool:
    try:
        with password_turn(address):
            hasher.verify(user.password_hash if user else NO_ACCOUNT_HASH, password)
    except VerifyMismatchError:
        return False
    return user is not None


def attempt_key(secret_key: str, address: str, email: str) -> str:
    """Names one address trying one email, without keeping either of them."""
    return hmac.new(secret_key.encode(), f"password attempt\n{address}\n{email}".encode(), sha256).hexdigest()


# Accounts


class EmailTaken(Exception):
    """Another account has this email."""


class AccountChanged(Exception):
    """The password changed, or the account was deleted, while this request was running. The visitor gets 401."""


def create_user(
    db: Session, email: str, password: str, display_name: str, *, address: str, role: Role = "user"
) -> User:
    """An endpoint must give the visitor's address. The command line has none and gives an empty one."""
    password_hash = hash_password(password, address)
    user = User(email=email, display_name=display_name, password_hash=password_hash, role=role)
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        raise EmailTaken from None
    return user


def find_user(db: Session, email: str) -> User | None:
    return db.scalar(select(User).where(User.email == email))


def change_password(db: Session, user: User, new_password: str, address: str) -> None:
    """Also ends every session of the user."""
    new_hash = hash_password(new_password, address)
    still_the_same = (User.id == user.id, User.password_hash == user.password_hash)
    if db.execute(update(User).where(*still_the_same).values(password_hash=new_hash)).rowcount == 0:
        raise AccountChanged
    user.password_hash = new_hash
    end_all_sessions(db, user.id)


# Sessions


def hash_token(token: str) -> str:
    return sha256(token.encode()).hexdigest()


def start_session(db: Session, user: User, now: datetime) -> str:
    """Returns the token for the user's cookie."""
    db.execute(delete(UserSession).where(UserSession.expires_at <= now))
    # That was a write, so nobody else can write until this request is done. Without this check, a
    # sign-in with the old password could outlive a password change made at the same moment.
    if db.scalar(select(User.password_hash).where(User.id == user.id)) != user.password_hash:
        raise AccountChanged
    token = secrets.token_urlsafe(32)
    db.add(UserSession(token_hash=hash_token(token), user_id=user.id, expires_at=now + SESSION_LENGTH))
    return token


def end_session(db: Session, token: str) -> None:
    db.execute(delete(UserSession).where(UserSession.token_hash == hash_token(token)))


def end_all_sessions(db: Session, user_id: str) -> None:
    db.execute(delete(UserSession).where(UserSession.user_id == user_id))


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
    end_all_sessions(db, user_id)
    db.execute(delete(User).where(User.id == user_id))
