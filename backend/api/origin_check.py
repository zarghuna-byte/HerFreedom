"""Refuses changes that another website asks a visitor's browser to make."""

from starlette.datastructures import Headers
from starlette.types import ASGIApp, Receive, Scope, Send

from backend.api.errors import error_response

READ_ONLY = {"GET", "HEAD", "OPTIONS"}


class OriginCheckMiddleware:
    def __init__(self, app: ASGIApp, allowed_origins: list[str]):
        self.app = app
        self.allowed_origins = allowed_origins

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["method"] not in READ_ONLY:
            # Browsers always name the origin here. Without one it is a tool or another server, and
            # those do not carry a visitor's cookie.
            origin = Headers(scope=scope).get("origin")
            if origin is not None and origin not in self.allowed_origins:
                refusal = error_response(
                    403, "bad_origin", "This request came from another website, so SheRoute did not accept it."
                )
                await refusal(scope, receive, send)
                return
        await self.app(scope, receive, send)
