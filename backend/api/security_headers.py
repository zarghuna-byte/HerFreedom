"""Security headers for every response."""

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send


def security_headers(tile_host: str) -> dict[str, str]:
    policy = [
        "default-src 'self'",
        f"img-src 'self' {tile_host}",
        "style-src 'self' 'unsafe-inline'",  # Leaflet places the map with inline styles
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    ]
    return {
        "Content-Security-Policy": "; ".join(policy),
        "X-Content-Type-Options": "nosniff",
        # OpenStreetMap refuses tile requests without a referrer, so "no-referrer" would break the map.
        "Referrer-Policy": "strict-origin-when-cross-origin",
    }


class SecurityHeadersMiddleware:
    def __init__(self, app: ASGIApp, tile_host: str):
        self.app = app
        self.headers = security_headers(tile_host)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message).update(self.headers)
            await send(message)

        await self.app(scope, receive, send_with_headers)
