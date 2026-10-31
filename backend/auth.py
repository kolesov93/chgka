"""In-memory admin tokens and bounded password-attempt throttling."""

from collections import OrderedDict
from dataclasses import dataclass
import ipaddress
import math
import secrets
import time
from typing import Callable, Optional


def admin_login_source(sid: str, environ: dict, *, production: bool) -> str:
    """Use only the trusted production proxy header or the direct ASGI peer.

    The production backend is internal-only. Its frontend nginx overwrites
    this dedicated header with the host proxy's X-Real-IP; X-Forwarded-For is
    deliberately ignored. Missing proxy metadata falls back to the socket,
    rather than putting every user behind nginx into one shared lockout.
    """
    if production:
        address = environ.get("HTTP_X_CHGKA_CLIENT_IP")
    else:
        client = environ.get("asgi.scope", {}).get("client")
        address = client[0] if client else None
    if isinstance(address, str) and len(address) <= 45 and "%" not in address:
        try:
            ip = ipaddress.ip_address(address)
        except ValueError:
            pass
        else:
            if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
                ip = ip.ipv4_mapped
            return f"ip:{ip}"
    return f"socket:{sid}"


@dataclass
class PasswordAttemptWindow:
    failures: int
    expires_at: float


class AdminLoginLimiter:
    """Five failures in 60 seconds start a fixed 60-second source cooldown.

    Window and cooldown use the same duration, so insertion order also tracks
    expiry. Touch a record only when its cooldown starts; rejected requests do
    not extend it. At capacity the oldest record is evicted instead of causing
    a global lockout. This is process-local protection for the single worker.
    """

    def __init__(
        self,
        *,
        max_failures: int = 5,
        window_seconds: int = 60,
        max_sources: int = 4096,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        if min(max_failures, window_seconds, max_sources) < 1:
            raise ValueError("Login limiter limits must be positive")
        self._max_failures = max_failures
        self._window_seconds = window_seconds
        self._max_sources = max_sources
        self._clock = clock
        self._records: OrderedDict[str, PasswordAttemptWindow] = OrderedDict()

    def _prune(self, now: float) -> None:
        while self._records:
            oldest = next(iter(self._records.values()))
            if oldest.expires_at > now:
                break
            self._records.popitem(last=False)

    def retry_after(self, source: str) -> int:
        now = self._clock()
        self._prune(now)
        record = self._records.get(source)
        if record is None or record.failures < self._max_failures:
            return 0
        return math.ceil(record.expires_at - now)

    def record_failure(self, source: str) -> int:
        now = self._clock()
        self._prune(now)
        record = self._records.get(source)
        if record is None:
            if len(self._records) >= self._max_sources:
                self._records.popitem(last=False)
            record = PasswordAttemptWindow(0, now + self._window_seconds)
            self._records[source] = record
        if record.failures < self._max_failures:
            record.failures += 1
            if record.failures == self._max_failures:
                record.expires_at = now + self._window_seconds
                self._records.move_to_end(source)
        return self.retry_after(source)

    def reset(self, source: str) -> None:
        self._records.pop(source, None)

    def __len__(self) -> int:
        return len(self._records)


@dataclass(frozen=True)
class AdminTokenRecord:
    issued_at: float
    expires_at: float


class AdminTokenStore:
    """One-active-token store with a fixed, non-sliding expiry."""

    def __init__(
        self,
        ttl_seconds: int,
        *,
        clock: Callable[[], float] = time.time,
        token_factory: Optional[Callable[[], str]] = None,
    ) -> None:
        self._ttl_seconds = ttl_seconds
        self._clock = clock
        self._token_factory = token_factory or (lambda: secrets.token_urlsafe(32))
        self._records: dict[str, AdminTokenRecord] = {}

    def issue(self) -> str:
        now = self._clock()
        token = self._token_factory()
        self._records.clear()
        self._records[token] = AdminTokenRecord(
            issued_at=now,
            expires_at=now + self._ttl_seconds,
        )
        return token

    def validate(self, token: object) -> bool:
        if not isinstance(token, str) or not token:
            return False
        record = self._records.get(token)
        if record is None:
            return False
        if record.expires_at <= self._clock():
            self._records.pop(token, None)
            return False
        return True

    def revoke(self, token: object) -> None:
        if isinstance(token, str):
            self._records.pop(token, None)

    def clear(self) -> None:
        self._records.clear()

    def expires_at(self, token: str) -> Optional[float]:
        record = self._records.get(token)
        return record.expires_at if record is not None else None

    def __len__(self) -> int:
        return len(self._records)
