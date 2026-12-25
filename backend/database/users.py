"""Accounts and their sign-in sessions."""

from datetime import datetime
from typing import Literal
from uuid import uuid4

from sqlalchemy import ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from backend.db import Base, UTCDateTime

Role = Literal["user", "moderator"]


class User(Base):
    __tablename__ = "users"

    # Random, so that a deleted account's id is never given to someone else.
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: uuid4().hex)
    email: Mapped[str] = mapped_column(String(254), unique=True)  # lower case, no spaces around it
    display_name: Mapped[str] = mapped_column(String(80))
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[Role] = mapped_column(default="user")
    route_history: Mapped[bool] = mapped_column(default=False)


class UserSession(Base):
    __tablename__ = "user_sessions"

    # SHA-256 of the token. The token itself is only in the user's cookie.
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime)
