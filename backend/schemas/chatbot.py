"""What Rumi's endpoint takes and returns."""

from typing import Annotated, Literal, get_args

from pydantic import BaseModel, BeforeValidator, Field, StringConstraints

from backend.schemas.common import whole_characters
from backend.schemas.facilities import EmergencyContact

AppPath = Literal[
    "/", "/app", "/app/route", "/app/map", "/app/help", "/app/check-in", "/app/reports",
    "/app/insights", "/app/insights/reports", "/app/insights/transport", "/app/rumi", "/app/settings", "/app/research/ml", "/app/research/women",
    "/app/research/harassment", "/app/moderation", "/sign-in", "/register",
]
APP_PATHS: tuple[str, ...] = get_args(AppPath)


def known_page(value: object) -> object:
    """Drops every other address, such as a trip link, which is secret."""
    return value if value in APP_PATHS else None


Text = Annotated[str, StringConstraints(max_length=700)]


class RouteFact(BaseModel):
    label: Annotated[str, StringConstraints(max_length=60)]
    value: Annotated[str, StringConstraints(max_length=160)]


class RouteOnScreen(BaseModel):
    id: Literal["A", "B", "C"]
    reason: Text
    distance_m: Annotated[float, Field(ge=0, le=200_000)]
    facts: Annotated[list[RouteFact], Field(max_length=6)]


class RouteFacts(BaseModel):
    """The comparison that she looks at, as `/api/routes/compare` gave it. It holds no place and is never stored."""

    chosen: Literal["A", "B", "C"]
    mode: Literal["walk", "drive"]
    summary: Text
    options: Annotated[list[RouteOnScreen], Field(min_length=1, max_length=3)]


class ChatMessage(BaseModel):
    message: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=500),
        BeforeValidator(whole_characters),
    ]
    page: Annotated[str | None, BeforeValidator(known_page)] = None  # the path of the page she is on
    route: RouteFacts | None = None


class ChatLink(BaseModel):
    label: str
    path: AppPath


class LocalLine(BaseModel):
    """"Call these numbers" in the language of her message."""

    lang: Literal["ur", "ur-Latn", "ps"]  # for the `lang` attribute in HTML
    text: str


class EmergencyNote(BaseModel):
    """Show `text` and `local` above the numbers."""

    text: str
    local: LocalLine | None
    contacts: list[EmergencyContact]


class ChatReply(BaseModel):
    kind: Literal["answer", "urgent", "fallback"]
    reply: str
    # In every reply, because a list of words will miss some urgent messages. When `kind` is "urgent" or "fallback",
    # show it open, and for "urgent" above everything else.
    emergency: EmergencyNote
    suggestions: list[str]
    links: list[ChatLink]
