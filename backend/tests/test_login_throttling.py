import asyncio
from dataclasses import replace

import pytest

import main
from auth import AdminLoginLimiter, AdminTokenStore


class FakeSio:
    def __init__(self):
        self.events = []
        self.sessions = {}
        self.environ = {}

    def get_environ(self, sid):
        return self.environ.get(sid, {})

    async def emit(self, event, data=None, **kwargs):
        self.events.append((event, data, kwargs))
        await asyncio.sleep(0)

    async def save_session(self, sid, session):
        self.sessions[sid] = session

    async def get_session(self, sid):
        return self.sessions.get(sid, {})


@pytest.fixture
def login(monkeypatch):
    now = [100.0]
    sio = FakeSio()
    monkeypatch.setattr(main, "sio", sio)
    monkeypatch.setattr(main, "players_list", [])
    monkeypatch.setattr(main, "admin_tokens", AdminTokenStore(60))
    monkeypatch.setattr(main, "admin_login_limiter", AdminLoginLimiter(clock=lambda: now[0]))
    monkeypatch.setattr(
        main,
        "APP_CONFIG",
        replace(main.APP_CONFIG, environment="production", admin_password="correct-password"),
    )
    return sio, now


def _login(sid, password):
    return main.authenticate_admin(
        sid, {"password": password, "client_kind": main.HISTORY_CLIENT_KIND}
    )


def test_password_burst_is_limited_before_comparison_and_recovers_after_cooldown(login, monkeypatch):
    sio, now = login
    comparisons = []
    original_compare = main._admin_password_matches

    def counted_compare(password):
        comparisons.append(password)
        return original_compare(password)

    monkeypatch.setattr(main, "_admin_password_matches", counted_compare)

    async def burst():
        await asyncio.gather(*(_login("client", "wrong") for _ in range(1000)))

    asyncio.run(burst())
    assert comparisons == ["wrong"] * 5
    assert len(sio.events) == 1000
    assert all(event == "auth_failed" for event, _, _ in sio.events)
    assert sio.events[3][1] == {"message": "Неверный пароль"}
    assert sio.events[4][1]["retry_after_seconds"] == 60

    now[0] = 159.1
    asyncio.run(_login("client", "correct-password"))
    assert sio.events[-1][1]["retry_after_seconds"] == 1
    assert len(comparisons) == 5
    now[0] = 160.0
    asyncio.run(_login("client", "correct-password"))
    assert comparisons[-1] == "correct-password"
    assert sio.sessions["client"]["role"] == "admin"
    assert len(main.admin_login_limiter) == 0


def test_reconnecting_same_source_cannot_bypass_cooldown_but_other_sources_can_login(login):
    sio, _ = login
    for sid in ["old-socket", "reconnected"]:
        sio.environ[sid] = {"HTTP_X_CHGKA_CLIENT_IP": "192.0.2.10"}
    sio.environ["other-source"] = {"HTTP_X_CHGKA_CLIENT_IP": "192.0.2.11"}

    async def run():
        for _ in range(5):
            await _login("old-socket", "wrong")
        await main.disconnect("old-socket")
        await _login("reconnected", "correct-password")
        await _login("other-source", "correct-password")

    asyncio.run(run())
    assert "reconnected" not in sio.sessions
    assert any(
        event == "auth_failed" and data.get("retry_after_seconds") == 60
        and kwargs["to"] == "reconnected"
        for event, data, kwargs in sio.events
    )
    assert sio.sessions["other-source"]["role"] == "admin"


def test_valid_token_restore_and_admin_actions_work_during_password_cooldown(login):
    sio, _ = login
    source = {"HTTP_X_CHGKA_CLIENT_IP": "192.0.2.10"}
    sio.environ["failed-login"] = source
    sio.environ["restored"] = source
    token = main.admin_tokens.issue()

    async def run():
        for _ in range(5):
            await _login("failed-login", "wrong")
        await main.restore_session(
            "restored", {"token": token, "client_kind": main.HISTORY_CLIENT_KIND}
        )
        assert await main.require_admin("restored") is True

    asyncio.run(run())
    assert sio.sessions["restored"]["admin_token"] == token
    assert any(event == "auth_restored" for event, _, _ in sio.events)
    assert main.admin_login_limiter.retry_after("ip:192.0.2.10") == 60


def test_correct_password_clears_earlier_failures(login):
    sio, _ = login

    async def run():
        for _ in range(4):
            await _login("client", "wrong")
        await _login("client", "correct-password")
        for _ in range(4):
            await _login("client", "wrong")

    asyncio.run(run())
    assert sio.sessions["client"]["role"] == "admin"
    assert sio.events[-1][1] == {"message": "Неверный пароль"}


@pytest.mark.parametrize("payload", [None, [], {"password": []}, {"password": "\ud800"}])
def test_malformed_login_inputs_count_as_failed_attempts_without_crashing(login, payload):
    sio, _ = login

    async def run():
        for _ in range(5):
            await main.authenticate_admin("client", payload)

    asyncio.run(run())
    assert len(sio.events) == 5
    assert sio.events[-1][1]["retry_after_seconds"] == 60
    assert len(main.admin_tokens) == 0
