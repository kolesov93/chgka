import pytest

from auth import AdminLoginLimiter, AdminTokenStore, admin_login_source


def test_password_failures_start_a_fixed_cooldown_and_do_not_extend_it():
    now = [100.0]
    limiter = AdminLoginLimiter(clock=lambda: now[0])

    for _ in range(4):
        assert limiter.record_failure("client") == 0
    now[0] = 120.0
    assert limiter.record_failure("client") == 60
    assert limiter.retry_after("other-client") == 0

    now[0] = 179.1
    assert limiter.retry_after("client") == 1
    assert limiter.record_failure("client") == 1
    now[0] = 180.0
    assert limiter.retry_after("client") == 0
    assert len(limiter) == 0
    assert limiter.record_failure("client") == 0


def test_failed_attempt_window_expires_without_locking_out_the_next_attempt():
    now = [100.0]
    limiter = AdminLoginLimiter(clock=lambda: now[0])

    for _ in range(4):
        limiter.record_failure("client")
    now[0] = 160.0
    assert limiter.record_failure("client") == 0


def test_success_resets_only_the_matching_sources_failed_attempts():
    limiter = AdminLoginLimiter(max_failures=2)

    limiter.record_failure("first")
    limiter.record_failure("second")
    limiter.reset("first")

    assert limiter.record_failure("first") == 0
    assert limiter.record_failure("second") == 60


def test_limiter_memory_is_bounded_and_prunes_expired_windows_in_order():
    now = [100.0]
    limiter = AdminLoginLimiter(
        max_failures=2, max_sources=3, clock=lambda: now[0]
    )
    limiter.record_failure("oldest")
    now[0] = 110.0
    limiter.record_failure("second")
    now[0] = 120.0
    assert limiter.record_failure("oldest") == 60
    limiter.record_failure("third")
    limiter.record_failure("fourth")
    assert len(limiter) == 3
    # Cooldown start moved oldest behind second, which is evicted at capacity.
    assert limiter.retry_after("oldest") == 60
    assert limiter.record_failure("second") == 0
    assert len(limiter) == 3

    now[0] = 180.0
    assert limiter.retry_after("unknown") == 0
    assert len(limiter) == 0


@pytest.mark.parametrize("limit", ["max_failures", "window_seconds", "max_sources"])
def test_limiter_rejects_invalid_limits(limit):
    with pytest.raises(ValueError):
        AdminLoginLimiter(**{limit: 0})


def test_direct_client_source_uses_asgi_peer_and_ignores_spoofed_headers():
    environ = {
        # Engine.IO's ASGI adapter fills REMOTE_ADDR with loopback unconditionally.
        "REMOTE_ADDR": "127.0.0.1",
        "asgi.scope": {"client": ("192.0.2.10", 12345)},
        "HTTP_X_CHGKA_CLIENT_IP": "192.0.2.99",
        "HTTP_X_FORWARDED_FOR": "192.0.2.99",
        "HTTP_X_REAL_IP": "192.0.2.99",
    }
    assert admin_login_source("first", environ, production=False) == "ip:192.0.2.10"
    environ["asgi.scope"]["client"] = ("192.0.2.10", 54321)
    assert admin_login_source("second", environ, production=False) == "ip:192.0.2.10"


def test_production_client_source_uses_only_the_dedicated_proxy_header():
    environ = {
        "asgi.scope": {"client": ("172.20.0.3", 12345)},
        "HTTP_X_CHGKA_CLIENT_IP": "::ffff:192.0.2.10",
        "HTTP_X_FORWARDED_FOR": "192.0.2.99,192.0.2.10,172.20.0.1",
        "HTTP_X_REAL_IP": "172.20.0.1",
    }
    assert admin_login_source("first", environ, production=True) == "ip:192.0.2.10"
    assert admin_login_source("second", environ, production=True) == "ip:192.0.2.10"


@pytest.mark.parametrize("address", [None, "", "not-an-ip", "192.0.2.1,192.0.2.2", "fe80::1%eth0", "x" * 500])
def test_missing_or_invalid_production_metadata_uses_a_connection_fallback(address):
    environ = {
        "asgi.scope": {"client": ("172.20.0.3", 12345)},
        "HTTP_X_CHGKA_CLIENT_IP": address,
        "HTTP_X_REAL_IP": "192.0.2.10",
    }
    assert admin_login_source("first", environ, production=True) == "socket:first"
    assert admin_login_source("second", environ, production=True) == "socket:second"


def test_missing_direct_client_metadata_uses_a_connection_fallback():
    assert admin_login_source("first", {}, production=False) == "socket:first"


def test_admin_token_has_fixed_expiry():
    now = [100.0]
    store = AdminTokenStore(
        60,
        clock=lambda: now[0],
        token_factory=lambda: "admin-token",
    )

    token = store.issue()

    assert token == "admin-token"
    assert store.expires_at(token) == 160.0
    assert store.validate(token) is True

    now[0] = 159.999
    assert store.validate(token) is True

    now[0] = 160.0
    assert store.validate(token) is False
    assert len(store) == 0


def test_new_admin_token_revokes_the_previous_token():
    tokens = iter(("first", "second"))
    store = AdminTokenStore(60, token_factory=lambda: next(tokens))

    first = store.issue()
    second = store.issue()

    assert store.validate(first) is False
    assert store.validate(second) is True
    assert len(store) == 1


def test_admin_token_can_be_revoked_or_cleared():
    tokens = iter(("first", "second"))
    store = AdminTokenStore(60, token_factory=lambda: next(tokens))

    first = store.issue()
    store.revoke(first)
    assert store.validate(first) is False

    second = store.issue()
    store.clear()
    assert store.validate(second) is False
