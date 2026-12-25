"""A small rate limiter. It keeps keys in memory only and forgets old ones."""

from threading import Lock
from time import monotonic


class RateLimiter:
    """Allows `limit` hits per key in any `window_s` seconds."""

    def __init__(self, limit: int, window_s: int):
        self.limit = limit
        self.window_s = window_s
        self._hits: dict[str, list[float]] = {}
        self._next_cleanup = 0.0
        self._lock = Lock()

    def hit(self, key: str) -> bool:
        """Count one use. False means the limit is reached and the use is refused."""
        with self._lock:
            now = monotonic()
            if now >= self._next_cleanup:
                self._hits = {k: times for k, times in self._hits.items() if now - times[-1] < self.window_s}
                self._next_cleanup = now + self.window_s
            recent = [t for t in self._hits.get(key, []) if now - t < self.window_s]
            if len(recent) >= self.limit:
                return False
            self._hits[key] = [*recent, now]
            return True

    def take_back(self, key: str) -> None:
        """Forget the newest use of one key, for a use that did not happen after all."""
        with self._lock:
            if times := self._hits.pop(key, [])[:-1]:
                self._hits[key] = times

    def clear(self, key: str) -> None:
        """Forget the uses of one key, for example after a correct password."""
        with self._lock:
            self._hits.pop(key, None)
