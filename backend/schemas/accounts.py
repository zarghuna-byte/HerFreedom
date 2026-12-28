"""What the account endpoints take and return."""

from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints

from backend.database.users import Role
from backend.schemas.common import CONTROL

WORD = rf"[^@\s{CONTROL}]+"

# This only catches typing mistakes. SheRoute does not check that an address exists.
Email = Annotated[
    str,
    StringConstraints(strip_whitespace=True, to_lower=True, max_length=254, pattern=rf"^{WORD}@{WORD}\.{WORD}$"),
]
DisplayName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80, pattern=rf"^[^{CONTROL}]+$")
]
NewPassword = Annotated[str, StringConstraints(min_length=10, max_length=128)]
TypedPassword = Annotated[str, StringConstraints(max_length=128)]


class Registration(BaseModel):
    email: Email
    password: NewPassword
    display_name: DisplayName


class SignIn(BaseModel):
    email: Email
    password: TypedPassword


class PasswordCheck(BaseModel):
    password: TypedPassword


class PasswordChange(BaseModel):
    current_password: TypedPassword
    new_password: NewPassword


class Preferences(BaseModel):
    route_history: bool


class Account(BaseModel):
    """A user as she sees herself. It never holds the password hash."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    email: str
    display_name: str
    role: Role
    route_history: bool
