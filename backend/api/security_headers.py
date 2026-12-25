"""Security headers for every response, and no stored copies of API replies."""

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send


def security_headers(tile_host: str) -> dict[str, str]:
    policy = [
        "default-src 'self'",
        f"img-src 'self' data: {tile_host}",  # Leaflet empties a cancelled map picture with a tiny data: image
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
                headers = MutableHeaders(scope=message)
                headers.update(self.headers)
                if scope["path"].startswith("/api/"):
                    # Trips, contacts and accounts must not stay on a shared device. A route with
                    # public data can set its own Cache-Control.
                    headers.setdefault("Cache-Control", "no-store")
                elif scope["path"].startswith("/t/"):
                    # The address of a shared trip is its key. No search engine may list it, and no request
                    # that the page makes may carry it.
                    headers.update({"X-Robots-Tag": "noindex", "Referrer-Policy": "strict-origin"})
            await send(message)

        await self.app(scope, receive, send_with_headers)
