"""Refuses requests that are larger than anything the pages send, before they fill the memory."""

from starlette.datastructures import Headers
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from backend.api.errors import ApiError, error_response

# The largest real request is a report with both texts full of emoji, less than 20 KB.
MAX_BODY_BYTES = 64 * 1024
TOO_LONG = (413, "invalid_input", "What you sent is too long. Please make it shorter and try again.")


class BodyLimitMiddleware:
    """FastAPI has `max_body_size`, but its refusal is a plain text without our headers and error shape."""

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        try:
            announced = int(Headers(scope=scope).get("content-length", 0))
        except ValueError:
            announced = 0  # not a number, so only the count below decides
        if announced > MAX_BODY_BYTES:
            await error_response(*TOO_LONG)(scope, receive, send)
            return

        received = 0

        async def receive_up_to_the_limit() -> Message:
            # The size can be missing or wrong, so what really arrives is counted too.
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > MAX_BODY_BYTES:
                if scope["method"] in ("GET", "HEAD"):
                    # Only a page or file that is already on its way reads here, too late for a 413.
                    return {**message, "body": b""}
                raise ApiError(*TOO_LONG)
            return message

        await self.app(scope, receive_up_to_the_limit, send)
