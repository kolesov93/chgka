import asyncio
from dataclasses import replace
import shutil
from pathlib import Path

import pytest

import main
from auth import AdminLoginLimiter, AdminTokenStore
from game_events import game_event
from game_journal import (
    MODE_DEBUG,
    MODE_REGULAR,
    STATUS_COMPLETED,
    STATUS_ENDED,
    GameJournal,
)
from questions import parse_question_pack
from sound_control import begin_fade, create_sound_control_state
from state import (
    PHASE_DISCUSSION,
    PHASE_GAME_OVER,
    PHASE_INTRO,
    PHASE_LOGIN,
    PHASE_POST_ROUND,
    PHASE_PRE_ROUND,
    PHASE_QUESTION_READING,
    PHASE_TEAM_ANSWER,
    create_initial_app_state,
)


SAMPLE_PACK = Path(__file__).parent.parent.parent / "fixtures" / "sample_questions"


class FakeSio:
    def __init__(self, *, yield_on_emit=True):
        self.events = []
        self.sessions = {}
        self.environ = {}
        self.yield_on_emit = yield_on_emit

    async def emit(self, event, data=None, **kwargs):
        self.events.append((event, data, kwargs))
        if self.yield_on_emit:
            await asyncio.sleep(0)

    async def save_session(self, sid, data):
        self.sessions[sid] = data

    async def get_session(self, sid):
        return self.sessions.get(sid, {"role": "player"})

    def get_environ(self, sid):
        return self.environ.get(sid, {})


async def _allow_admin(_sid):
    return True


async def _deny_admin(_sid):
    return False


def _respondent(name="Иван"):
    return {
        "participant_id": "participant-1",
        "group_id": "group-1",
        "name": name,
    }


def _authorized_admin(monkeypatch, fake_sio, *, sid="admin"):
    store = AdminTokenStore(
        60,
        token_factory=lambda: "valid-admin-token",
    )
    token = store.issue()
    monkeypatch.setattr(main, "admin_tokens", store)
    fake_sio.sessions[sid] = {
        "role": "admin",
        "admin_token": token,
    }
    return {
        "sid": sid,
        "name": main.ADMIN_NAME,
        "role": "admin",
        "token": token,
        "online": True,
    }


@pytest.fixture(autouse=True)
def _isolated_global_settings(monkeypatch):
    monkeypatch.setattr(main, "admin_login_limiter", AdminLoginLimiter())
    monkeypatch.setattr(
        main,
        "global_settings",
        {
            "spin_mode": main.DEFAULT_SPIN_MODE,
            "volume": 1.0,
            "media_volume": 1.0,
            "sound_control": create_sound_control_state(),
        },
    )
    journal = GameJournal(":memory:", default_mode=MODE_DEBUG)
    journal.initialize()
    sample_pack = parse_question_pack(SAMPLE_PACK)
    journal.configure_pack(
        fingerprint=sample_pack.fingerprint,
        name="sample_questions",
        path=SAMPLE_PACK,
    )
    monkeypatch.setattr(main, "game_journal", journal)
    yield
    journal.close()


def test_blitz_open_events_use_each_part_id(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    pack = parse_question_pack(SAMPLE_PACK)
    state = create_initial_app_state(
        phase=PHASE_PRE_ROUND,
        question_types=[question.type.value for question in pack.questions],
    )
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "players_list", [])

    async def run():
        started = main.transition_start_spin(
            state,
            raw_angle=10.0,
            raw_sector=4,
            duration=1.0,
            now_ms=1_000,
            forced=True,
        )
        await main._apply_transition_effects(started)
        await main._apply_transition_effects(
            main.transition_complete_spin(state, spin_id=started.spin_id)
        )
        await main._apply_transition_effects(
            main.transition_start_discussion(state, deadline_ms=100_000)
        )
        await main._apply_transition_effects(main.transition_team_answer(state))
        await main._apply_transition_effects(
            main.transition_select_respondent(state, **_respondent())
        )
        await main._apply_transition_effects(
            main.transition_score(
                state,
                winner="znatoki",
                correct_sound="yes1",
                incorrect_sound="no1",
            )
        )
        await main._apply_transition_effects(
            main.transition_end_round(state, gong_sound="gong1")
        )

    asyncio.run(run())

    session_id = main.game_journal.list_sessions()[0]["id"]
    opened = main.game_journal.get_session(session_id)["opened_questions"]
    assert [item["question_id"] for item in opened] == [
        pack.get_by_sector(4).parts[0].id,
        pack.get_by_sector(4).parts[1].id,
    ]
    assert [item["part_index"] for item in opened] == [0, 1]


def test_public_status_message_is_russian():
    assert asyncio.run(main.root()) == {
        "message": "Сервер игры «Что? Где? Когда?» работает",
    }


@pytest.mark.parametrize(("sector", "kind"), [(4, "blitz"), (7, "superblitz")])
def test_blitz_duplicate_buttons_broadcast_one_applause_then_one_gong(monkeypatch, sector, kind):
    fake_sio = FakeSio()
    state = create_initial_app_state(phase=PHASE_TEAM_ANSWER)
    state["game"]["round"] = {
        "kind": kind, "sector": sector, "part_index": 1, "respondent": _respondent(),
    }
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", parse_question_pack(SAMPLE_PACK))
    monkeypatch.setattr(main, "players_list", [])
    monkeypatch.setattr(main, "media_tokens", {})

    async def run():
        await asyncio.gather(
            main.admin_score("admin", {"winner": "znatoki"}),
            main.admin_score("admin", {"winner": "znatoki"}),
        )
        await asyncio.gather(main.admin_end_round("admin"), main.admin_end_round("admin"))

    asyncio.run(run())
    sounds = [(data["sound"], kwargs) for event, data, kwargs in fake_sio.events if event == "play_sound"]
    assert len(sounds) == 2
    assert sounds[0][0] in {"applause1", "applause2", "applause4"}
    assert sounds[1][0] in {"gong1", "gong2", "gong3"}
    assert sounds[0][1] == sounds[1][1] == {}
    assert state["game"]["round"]["part_index"] == 2
    assert state["game"]["score"] == {"znatoki": 0, "tv": 0}


def test_discussion_and_answer_handlers_broadcast_distinct_cues_once(monkeypatch):
    fake_sio = FakeSio()
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["game"]["round"] = {"kind": "normal", "sector": 2}
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "players_list", [])

    async def run():
        await asyncio.gather(
            main.admin_start_discussion("admin"),
            main.admin_start_discussion("admin"),
        )
        await main.admin_ten_seconds("admin")
        await asyncio.gather(
            main.admin_team_answer("admin"),
            main.admin_team_answer("admin"),
        )

    asyncio.run(run())

    assert [(data, kwargs) for event, data, kwargs in fake_sio.events if event == "play_sound"] == [
        ({"sound": "sig1"}, {}),
        ({"sound": "sig2"}, {}),
        ({"sound": "sig3"}, {}),
    ]


def test_concurrent_score_handlers_award_only_one_point(monkeypatch):
    fake_sio = FakeSio()
    state = create_initial_app_state(phase=PHASE_TEAM_ANSWER)
    state["game"]["round"] = {
        "kind": "normal",
        "sector": 1,
        "respondent": _respondent(),
    }
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", None)
    monkeypatch.setattr(main, "players_list", [])

    async def run():
        await asyncio.gather(
            main.admin_score("admin", {"winner": "znatoki"}),
            main.admin_score("admin", {"winner": "znatoki"}),
        )

    asyncio.run(run())

    assert state["game"]["score"] == {"znatoki": 1, "tv": 0}
    assert any(event == "admin_notification" for event, _, _ in fake_sio.events)


def test_award_vote_events_are_private_reconnect_safe_and_visible_in_history(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_GAME_OVER)
    state["game"]["award"].update(
        {
            "locked": True,
            "game_winner": "znatoki",
            "eligible_participants": [
                {"participant_id": "p1", "group_id": "g1", "name": "Анна"},
                {"participant_id": "p2", "group_id": "g2", "name": "Борис"},
            ],
        }
    )
    admin = _authorized_admin(monkeypatch, fake_sio)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "players_list", [admin])

    async def run():
        started = await main.admin_start_award_voting("admin")
        candidate_id = next(
            candidate["candidate_id"]
            for candidate in started["award"]["candidates"]
            if candidate["participant_id"] == "p2"
        )
        voted = await main.admin_record_award_vote(
            "admin",
            {"voter_id": "p1", "candidate_id": candidate_id},
        )
        finished = await main.admin_finalize_award_voting("admin", {})
        return voted, finished

    voted, finished = asyncio.run(run())

    assert voted["ok"] is True
    assert finished["award"]["winner"]["title"] == "Борис"
    state_payloads = [data for event, data, _kwargs in fake_sio.events if event == "state_update"]
    assert all("votes" not in payload["award"] for payload in state_payloads)
    admin_payloads = [data for event, data, _kwargs in fake_sio.events if event == "admin_award_update"]
    assert admin_payloads[-1]["winner"]["title"] == "Борис"
    assert admin_payloads[-2]["votes"] == {"p1": "participant:p2"}
    assert not any("проголосовал" in entry for entry in state["logs"])

    detail = main.game_journal.get_session(main.game_journal.list_sessions()[0]["id"])
    event_types = [event["event_type"] for event in detail["events"]]
    assert event_types == [
        "award_voting_started",
        "award_vote_recorded",
        "award_voting_finalized",
    ]
    assert "Голос: Анна → «Борис»" == detail["events"][1]["display_message"]
    assert "Итог голосования: «Борис»" == detail["events"][2]["display_message"]


def test_same_roster_reset_preserves_award_mode_and_rebuilds_participant_pool(monkeypatch):
    state = create_initial_app_state(phase=PHASE_GAME_OVER)
    state["game"]["award"].update({"mode": "none", "locked": True})
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(
        main,
        "players_list",
        [
            {
                "role": "player",
                "group_id": "g1",
                "pending": False,
                "participants": [
                    {"id": "p1", "name": "Анна"},
                    {"id": "p2", "name": "Борис"},
                ],
            },
            {
                "role": "player",
                "group_id": "g2",
                "pending": True,
                "participants": [{"id": "p3", "name": "Вера"}],
            },
        ],
    )

    main._reset_to_intro_with_award()

    award = state["game"]["award"]
    assert award["mode"] == "none"
    assert award["locked"] is True
    assert [item["participant_id"] for item in award["eligible_participants"]] == ["p1", "p2"]
    assert award["status"] == "pending"


def test_intro_handlers_broadcast_each_slide_once_and_stop_on_completion(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state()
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "players_list", [])
    monkeypatch.setattr(main, "_now_ms", lambda: 10_000)

    async def run():
        await main.start_game("admin")
        assert not any(
            event == "play_sound" and data == {"sound": "intro"}
            for event, data, _kwargs in fake_sio.events
        )
        await asyncio.gather(
            main.admin_start_intro_music("admin"),
            main.admin_start_intro_music("admin"),
        )
        await asyncio.gather(
            main.admin_advance_intro("admin", {"expected_slide": 0}),
            main.admin_advance_intro("admin", {"expected_slide": 0}),
        )
        state["presentation"]["intro"]["slide_index"] = 13
        await main.admin_advance_intro("admin", {"expected_slide": 13})

    asyncio.run(run())

    assert state["game"]["phase"] == PHASE_PRE_ROUND
    assert state["presentation"]["intro"] is None
    assert sum(
        event == "play_sound" and data == {"sound": "intro"}
        for event, data, _kwargs in fake_sio.events
    ) == 1
    assert sum(
        event == "state_update"
        and bool(data["intro"])
        and data["intro"]["slide_index"] == 1
        for event, data, _kwargs in fake_sio.events
    ) == 1
    assert any(event == "admin_notification" for event, _, _ in fake_sio.events)
    assert any(event == "stop_sound" for event, _, _ in fake_sio.events)


def test_game_start_prefetches_only_content_addressed_author_manifest(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state()
    author_path = SAMPLE_PACK / "01" / "author.jpg"
    admin = _authorized_admin(monkeypatch, fake_sio)
    player = {
        "sid": "player",
        "name": "Игрок",
        "role": "player",
        "online": True,
        "pending": False,
    }
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "players_list", [admin, player])
    monkeypatch.setattr(main, "author_photo_assets", {"content-hash": author_path})

    asyncio.run(main.start_game("admin"))

    events = [
        (data, kwargs)
        for event, data, kwargs in fake_sio.events
        if event == "author_media_prefetch"
    ]
    assert events == [
        (
            {
                "assets": [
                    {"asset_id": "content-hash", "bytes": author_path.stat().st_size}
                ]
            },
            {"to": "admin"},
        ),
        (
            {
                "assets": [
                    {"asset_id": "content-hash", "bytes": author_path.stat().st_size}
                ]
            },
            {"to": "player"},
        ),
    ]
    assert str(SAMPLE_PACK) not in repr(events)


def test_intro_advance_requires_admin(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_INTRO)
    state["presentation"]["intro"] = {
        "slide_index": 0,
        "started_at_ms": 10_000,
        "duration_ms": 87_961,
    }
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _deny_admin)
    monkeypatch.setattr(main, "app_state", state)

    asyncio.run(main.admin_advance_intro("player", {"expected_slide": 0}))

    assert state["presentation"]["intro"]["slide_index"] == 0
    assert fake_sio.events == []


def test_intro_skip_handler_is_admin_only_atomic_and_journaled(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state()
    main.transition_start_game(state)
    state["presentation"]["intro"].update(
        {"slide_index": 6, "started_at_ms": 10_000}
    )
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", None)
    monkeypatch.setattr(main, "players_list", [])

    async def run():
        return await asyncio.gather(
            main.admin_skip_intro("admin", {"expected_slide": 6}),
            main.admin_skip_intro("admin", {"expected_slide": 6}),
        )

    responses = asyncio.run(run())

    assert sorted(response["ok"] for response in responses) == [False, True]
    assert state["game"]["phase"] == PHASE_PRE_ROUND
    assert state["presentation"]["intro"] is None
    assert sum(event == "stop_sound" for event, _data, _kwargs in fake_sio.events) == 1
    final_states = [
        data
        for event, data, _kwargs in fake_sio.events
        if event == "state_update" and data["phase"] == PHASE_PRE_ROUND
    ]
    assert len(final_states) == 1
    events = main.game_journal.get_session(
        main.game_journal.list_sessions()[0]["id"]
    )["events"]
    skipped = [event for event in events if event["event_type"] == "intro_skipped"]
    assert len(skipped) == 1
    assert skipped[0]["payload"]["slide_index"] == 6


def test_intro_skip_requires_admin(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state()
    main.transition_start_game(state)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _deny_admin)
    monkeypatch.setattr(main, "app_state", state)

    response = asyncio.run(
        main.admin_skip_intro("player", {"expected_slide": 0})
    )

    assert response == {"ok": False, "error": "not_admin"}
    assert state["game"]["phase"] == PHASE_INTRO
    assert fake_sio.events == []


def test_intro_author_photo_is_pack_backed_and_current_slide_only(tmp_path, monkeypatch):
    pack_path = tmp_path / "pack"
    shutil.copytree(SAMPLE_PACK, pack_path)
    photo_path = pack_path / "04" / "01" / "author.jpg"
    pack = parse_question_pack(pack_path)
    state = create_initial_app_state(phase=PHASE_INTRO)
    state["presentation"]["intro"] = {
        "slide_index": 4,
        "started_at_ms": None,
        "duration_ms": 87_961,
    }
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "app_state", state)

    response = asyncio.run(main.get_intro_author_photo(4, 1))

    assert Path(response.path) == photo_path.resolve()
    assert response.headers["cache-control"] == "no-store"

    with pytest.raises(main.HTTPException) as error:
        asyncio.run(main.get_intro_author_photo(4, 2))
    assert error.value.status_code == 404
    assert error.value.detail == "Фото автора не найдено"

    with pytest.raises(main.HTTPException) as error:
        asyncio.run(main.get_intro_author_photo(4, 4))
    assert error.value.status_code == 404

    state["presentation"]["intro"]["slide_index"] = 2
    with pytest.raises(main.HTTPException) as error:
        asyncio.run(main.get_intro_author_photo(4, 1))
    assert error.value.status_code == 404

    with pytest.raises(main.HTTPException) as error:
        asyncio.run(main.get_intro_author_photo(13, 1))
    assert error.value.status_code == 404


def test_pack_info_includes_intro_speech_for_admin_only(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    fake_sio.sessions = {"player": {"role": "player"}}
    monkeypatch.setattr(main, "sio", fake_sio)
    _authorized_admin(monkeypatch, fake_sio)
    monkeypatch.setattr(
        main,
        "pack_admin_info",
        {"question_titles": [], "question_types": [], "intro_html": "<p>Речь</p>"},
    )

    async def run():
        await main._emit_pack_info_to_admin("player")
        await main._emit_pack_info_to_admin("admin")

    asyncio.run(run())

    pack_events = [
        (data, kwargs)
        for event, data, kwargs in fake_sio.events
        if event == "pack_info"
    ]
    assert pack_events == [
        (
            {"pack": main.pack_admin_info},
            {"to": "admin"},
        )
    ]


def test_personal_question_payload_is_emitted_to_admin_only(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    fake_sio.sessions = {"player": {"role": "player"}}
    pack = parse_question_pack(SAMPLE_PACK)
    monkeypatch.setattr(main, "sio", fake_sio)
    _authorized_admin(monkeypatch, fake_sio)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "personal_question_meeting_marks", {})

    async def run():
        await main._emit_personal_questions_to_admins("player")
        await main._emit_personal_questions_to_admins("admin")

    asyncio.run(run())

    events = [
        (data, kwargs)
        for event, data, kwargs in fake_sio.events
        if event == "personal_questions_update"
    ]
    assert len(events) == 1
    assert events[0][1] == {"to": "admin"}
    assert [item["id"] for item in events[0][0]["questions"]] == [
        "first-memory",
        "dream-skill",
        "perfect-evening",
    ]


def test_personal_question_mark_and_unmark_are_structured_and_balanced(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    pack = parse_question_pack(SAMPLE_PACK)
    state = create_initial_app_state(phase=PHASE_PRE_ROUND)
    group = {
        "sid": "player",
        "name": "Мария, Иван",
        "role": "player",
        "token": "player-token",
        "group_id": "group-1",
        "participants": [
            {"id": "participant-1", "name": "Мария"},
            {"id": "participant-2", "name": "Иван"},
        ],
        "online": True,
        "pending": False,
    }
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "players_list", [group])
    monkeypatch.setattr(main, "personal_question_meeting_marks", {})
    main.game_journal.set_current_mode(MODE_REGULAR)

    async def run():
        marked = await main.admin_mark_personal_question(
            "admin",
            {"question_id": "first-memory", "participant_id": "participant-1"},
        )
        repeated = await main.admin_mark_personal_question(
            "admin",
            {"question_id": "first-memory", "participant_id": "participant-2"},
        )
        unmarked = await main.admin_unmark_personal_question(
            "admin",
            {"question_id": "first-memory"},
        )
        return marked, repeated, unmarked

    marked, repeated, unmarked = asyncio.run(run())

    assert marked["ok"] is True
    marked_question = marked["personal_questions"]["questions"][0]
    assert marked_question["asked"] is True
    assert marked_question["can_unmark"] is True
    assert marked_question["assignment"]["name"] == "Мария"
    participants = {
        item["participant_id"]: item
        for item in marked["personal_questions"]["participants"]
    }
    assert participants["participant-1"]["asked_count"] == 1
    assert participants["participant-2"]["asked_count"] == 0
    assert repeated["error"] == "personal_question_already_marked"
    assert unmarked["ok"] is True
    assert unmarked["personal_questions"]["questions"][0]["asked"] is False
    assert main.personal_question_meeting_marks == {}
    assert main.game_journal.personal_question_history() == []

    detail = main.game_journal.get_session(
        main.game_journal.list_sessions()[0]["id"]
    )
    personal_events = [
        event for event in detail["events"]
        if event["event_type"].startswith("personal_question_")
    ]
    assert [event["event_type"] for event in personal_events] == [
        "personal_question_asked",
        "personal_question_unasked",
    ]
    assert personal_events[0]["payload"] == {
        "group_id": "group-1",
        "name": "Мария",
        "participant_id": "participant-1",
        "question_id": "first-memory",
        "text": "Какое ваше самое раннее яркое воспоминание?",
    }


def test_personal_question_unmark_after_reset_cancels_exact_meeting_mark(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    pack = parse_question_pack(SAMPLE_PACK)
    state = create_initial_app_state(phase=PHASE_PRE_ROUND)
    group = {
        "sid": "player",
        "name": "Мария",
        "role": "player",
        "token": "player-token",
        "group_id": "group-1",
        "participants": [{"id": "participant-1", "name": "Мария"}],
        "online": True,
        "pending": False,
    }
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "players_list", [group])
    monkeypatch.setattr(main, "personal_question_meeting_marks", {})
    main.game_journal.set_current_mode(MODE_REGULAR)

    async def run():
        await main.admin_mark_personal_question(
            "admin",
            {"question_id": "first-memory", "participant_id": "participant-1"},
        )
        await main.admin_reset_to_intro("admin")
        assert "first-memory" in main.personal_question_meeting_marks
        return await main.admin_unmark_personal_question(
            "admin",
            {"question_id": "first-memory"},
        )

    unmarked = asyncio.run(run())

    question = unmarked["personal_questions"]["questions"][0]
    assert question["asked"] is False
    assert question["historically_asked"] is False
    assert question["can_unmark"] is False
    assert question["assignment"] is None
    assert main.personal_question_meeting_marks == {}
    assert main.game_journal.personal_question_history() == []
    sessions = main.game_journal.list_sessions()
    events = [
        (session["id"], event)
        for session in sessions
        for event in main.game_journal.get_session(session["id"])["events"]
        if event["event_type"].startswith("personal_question_")
    ]
    asked_session_id, asked = next(
        item for item in events if item[1]["event_type"] == "personal_question_asked"
    )
    unasked_session_id, unasked = next(
        item for item in events if item[1]["event_type"] == "personal_question_unasked"
    )
    assert unasked["payload"]["asked_session_id"] != unasked_session_id
    assert unasked["payload"]["asked_session_id"] == asked_session_id
    assert (
        unasked["payload"]["asked_sequence_number"]
        == asked["sequence_number"]
    )


def test_debug_personal_question_disappears_when_meeting_state_is_cleared(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    pack = parse_question_pack(SAMPLE_PACK)
    state = create_initial_app_state(phase=PHASE_PRE_ROUND)
    group = {
        "sid": "player",
        "name": "Иван",
        "role": "player",
        "token": "player-token",
        "group_id": "group-1",
        "participants": [{"id": "participant-1", "name": "Иван"}],
        "online": True,
        "pending": False,
    }
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "players_list", [group])
    monkeypatch.setattr(main, "personal_question_meeting_marks", {})

    asyncio.run(
        main.admin_mark_personal_question(
            "admin",
            {"question_id": "first-memory", "participant_id": "participant-1"},
        )
    )
    assert main._personal_questions_payload()["questions"][0]["asked"] is True

    main.clear_personal_question_meeting_state()

    assert main.game_journal.personal_question_history() == []
    assert main._personal_questions_payload()["questions"][0]["asked"] is False


def test_personal_question_actions_require_active_meeting_and_approved_participant(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    pack = parse_question_pack(SAMPLE_PACK)
    state = create_initial_app_state()
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "players_list", [])
    monkeypatch.setattr(main, "personal_question_meeting_marks", {})

    monkeypatch.setattr(main, "require_admin", _deny_admin)
    denied = asyncio.run(
        main.admin_mark_personal_question(
            "player",
            {"question_id": "first-memory", "participant_id": "participant-1"},
        )
    )
    assert denied == {"ok": False, "error": "not_admin"}

    monkeypatch.setattr(main, "require_admin", _allow_admin)
    not_started = asyncio.run(
        main.admin_mark_personal_question(
            "admin",
            {"question_id": "first-memory", "participant_id": "participant-1"},
        )
    )
    assert not_started["error"] == "meeting_not_started"

    state["game"]["phase"] = PHASE_PRE_ROUND
    unavailable = asyncio.run(
        main.admin_mark_personal_question(
            "admin",
            {"question_id": "first-memory", "participant_id": "participant-1"},
        )
    )
    assert unavailable["error"] == "participant_unavailable"


def test_startup_builds_public_intro_authors_from_pack(monkeypatch):
    state = create_initial_app_state()
    monkeypatch.setenv("QUESTIONS_PACK_PATH", str(SAMPLE_PACK))
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", None)
    monkeypatch.setattr(main, "pack_admin_info", {})
    monkeypatch.setattr(main, "author_photo_assets", {})
    monkeypatch.setattr(main, "author_photo_asset_ids", {})

    main._load_question_pack_on_startup()

    authors = state["pack"]["intro_authors"]
    assert len(authors) == 12
    assert authors[0] == [
        {
            "sector": 1,
            "slot": 1,
            "name": "Михаил Савченко",
            "city": "Москва",
            "has_photo": True,
            "photo_asset_id": authors[0][0]["photo_asset_id"],
        }
    ]
    assert len(authors[0][0]["photo_asset_id"]) == 64
    assert main.author_photo_assets[authors[0][0]["photo_asset_id"]].name == "author.jpg"
    assert authors[3] == [
        {
            "sector": 4,
            "slot": slot,
            "name": "Ольга Петрова",
            "city": None,
            "has_photo": slot == 1,
            "photo_asset_id": (
                authors[3][slot - 1]["photo_asset_id"] if slot == 1 else None
            ),
        }
        for slot in range(1, 4)
    ]
    assert authors[11][0]["name"] == "Алексей Громов"
    assert all(card["sector"] != 13 for group in authors for card in group)
    blackbox_flags = main.pack_admin_info["question_blackbox"]
    assert len(blackbox_flags) == 13
    assert blackbox_flags[8] == {"question": True, "parts": []}
    assert blackbox_flags[3] == {"question": False, "parts": [False, False, False]}

    response = asyncio.run(main.get_author_asset(authors[0][0]["photo_asset_id"]))
    assert Path(response.path).name == "author.jpg"
    assert response.headers["cache-control"] == "public, max-age=31536000, immutable"

    with pytest.raises(main.HTTPException) as error:
        asyncio.run(main.get_author_asset("missing"))
    assert error.value.status_code == 404


def test_blackbox_start_natural_end_and_dedicated_stop_are_generation_guarded(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["game"]["round"] = {"kind": "normal", "sector": 9}
    state["presentation"]["shared_media"] = {
        "type": "image",
        "media_id": "old-media",
        "media_ref": "old-ref",
        "section": "question",
        "name": "old.jpg",
        "playback_state": "stopped",
        "position_ms": 0,
        "started_at_ms": None,
        "playback_generation": 0,
        "has_next": False,
    }
    pack = parse_question_pack(SAMPLE_PACK)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(
        main,
        "players_list",
        [_authorized_admin(monkeypatch, fake_sio)],
    )
    monkeypatch.setattr(main, "_now_ms", lambda: 10_000)

    async def run_flow():
        await main._emit_current_question_to_admins()
        assert await main.admin_start_blackbox("admin") == {"ok": True}
        active = state["presentation"]["blackbox"]
        assert active == {"started_at_ms": 10_000, "playback_generation": 1}
        assert state["presentation"]["shared_media"] is None
        assert await main.admin_share_media("admin", {"media_id": "old-media"}) == {
            "ok": False,
            "error": "blackbox_active",
        }

        repeated = await main.admin_start_blackbox("admin")
        assert repeated["error"] == "blackbox_active"

        stale = await main.admin_blackbox_ended(
            "admin",
            {"playback_generation": 0},
        )
        assert stale == {"ok": False, "error": "stale_blackbox"}
        assert state["presentation"]["blackbox"] is not None

        ended = await main.admin_blackbox_ended(
            "admin",
            {"playback_generation": active["playback_generation"]},
        )
        assert ended == {"ok": True}
        assert state["presentation"]["blackbox"] is None

        assert await main.admin_start_blackbox("admin") == {"ok": True}
        generation = state["presentation"]["blackbox"]["playback_generation"]
        stopped = await main.admin_stop_blackbox(
            "admin",
            {"playback_generation": generation},
        )
        assert stopped == {"ok": True}

    asyncio.run(run_flow())

    question_payload = next(
        data for event, data, _kwargs in fake_sio.events if event == "admin_question"
    )
    assert question_payload["blackbox"] is True
    assert state["presentation"]["blackbox"] is None
    assert not any(event == "play_sound" for event, _data, _kwargs in fake_sio.events)
    assert any(
        event == "state_update" and data["blackbox"] is not None
        for event, data, _kwargs in fake_sio.events
    )


def test_admin_question_payload_includes_normal_and_blitz_lead_ins(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["game"]["round"] = {"kind": "normal", "sector": 1}
    pack = parse_question_pack(SAMPLE_PACK)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "media_tokens", {})
    monkeypatch.setattr(
        main,
        "players_list",
        [_authorized_admin(monkeypatch, fake_sio)],
    )

    async def run_flow():
        await main._emit_current_question_to_admins()
        normal = next(
            data
            for event, data, _kwargs in reversed(fake_sio.events)
            if event == "admin_question"
        )
        assert "Музыка иногда раскрывает" in normal["lead_in_html"]
        assert "round_lead_in_html" not in normal

        state["game"]["round"] = {"kind": "blitz", "sector": 4, "part_index": 0}
        await main._emit_current_question_to_admins()
        blitz = next(
            data
            for event, data, _kwargs in reversed(fake_sio.events)
            if event == "admin_question"
        )
        assert "три короткие истории" in blitz["round_lead_in_html"]
        assert "Начнём с литературы" in blitz["lead_in_html"]

    asyncio.run(run_flow())


def test_blackbox_rejects_unmarked_question_and_non_admin(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["game"]["round"] = {"kind": "normal", "sector": 1}
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", parse_question_pack(SAMPLE_PACK))
    monkeypatch.setattr(main, "players_list", [])
    monkeypatch.setattr(main, "_now_ms", lambda: 10_000)

    monkeypatch.setattr(main, "require_admin", _deny_admin)
    assert asyncio.run(main.admin_start_blackbox("player")) == {
        "ok": False,
        "error": "not_admin",
    }

    monkeypatch.setattr(main, "require_admin", _allow_admin)
    response = asyncio.run(main.admin_start_blackbox("admin"))
    assert response["error"] == "blackbox_unavailable"
    assert state["presentation"]["blackbox"] is None


def test_blackbox_effective_flag_combines_whole_blitz_and_active_part():
    pack = parse_question_pack(SAMPLE_PACK)
    blitz = pack.get_by_sector(4)

    assert main._effective_blackbox(
        blitz,
        {"kind": "blitz", "sector": 4, "part_index": 1},
    ) is False

    blitz.parts[1].blackbox = True
    assert main._effective_blackbox(
        blitz,
        {"kind": "blitz", "sector": 4, "part_index": 1},
    ) is True
    assert main._effective_blackbox(
        blitz,
        {"kind": "blitz", "sector": 4, "part_index": 0},
    ) is False

    blitz.blackbox = True
    assert all(
        main._effective_blackbox(
            blitz,
            {"kind": "blitz", "sector": 4, "part_index": part_index},
        )
        for part_index in range(3)
    )


def test_silence_and_completed_fade_end_blackbox(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["game"]["round"] = {"kind": "normal", "sector": 9}
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", parse_question_pack(SAMPLE_PACK))
    monkeypatch.setattr(main, "players_list", [])
    monkeypatch.setattr(main, "_now_ms", lambda: 10_000)

    async def no_wait(_duration):
        return None

    monkeypatch.setattr(main.asyncio, "sleep", no_wait)

    async def run_flow():
        await main.admin_start_blackbox("admin")
        await main.admin_stop_sounds("admin")
        assert state["presentation"]["blackbox"] is None

        await main.admin_start_blackbox("admin")
        assert main.global_settings["sound_control"]["mode"] == "normal"
        response = await main.admin_fade_sounds("admin")
        assert response == {"ok": True, "completed": True}

    asyncio.run(run_flow())

    assert state["presentation"]["blackbox"] is None
    assert main.global_settings["sound_control"]["mode"] == "stopped"
    assert sum(event == "stop_sound" for event, _data, _kwargs in fake_sio.events) == 2


def test_end_round_at_six_broadcasts_final_state_and_sound(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_POST_ROUND)
    state["game"]["round"] = {"kind": "normal", "sector": 6}
    state["game"]["score"] = {"znatoki": 6, "tv": 4}
    media_tokens = {"old": {"expires_at": 999.0}}
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", None)
    monkeypatch.setattr(main, "media_tokens", media_tokens)
    monkeypatch.setattr(
        main,
        "players_list",
        [_authorized_admin(monkeypatch, fake_sio)],
    )

    asyncio.run(main.admin_end_round("admin"))

    assert state["game"]["phase"] == PHASE_GAME_OVER
    assert media_tokens == {}
    event_names = [event for event, _, _ in fake_sio.events]
    stop_index = event_names.index("stop_sound")
    final_index = next(
        index
        for index, (event, data, _kwargs) in enumerate(fake_sio.events)
        if event == "play_sound" and data == {"sound": "final"}
    )
    state_index = next(
        index
        for index, (event, data, _kwargs) in enumerate(fake_sio.events)
        if event == "state_update" and data["phase"] == PHASE_GAME_OVER
    )
    assert stop_index < final_index < state_index
    assert any(
        event == "admin_question" and data is None
        for event, data, _kwargs in fake_sio.events
    )
    persisted = main.game_journal.list_sessions()[0]
    assert persisted["status"] == STATUS_COMPLETED
    assert persisted["score"] == {"znatoki": 6, "tv": 4}


@pytest.mark.parametrize("mode, limits", [("short", (5.0, 10.0)), ("tv", (34.0, 42.0))])
@pytest.mark.parametrize("forced", [False, True])
def test_spin_mode_sync_and_duration(monkeypatch, mode, limits, forced):
    monkeypatch.setattr(main, "loaded_pack", parse_question_pack(SAMPLE_PACK))
    sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_LOGIN, question_types=["normal"] * 13)
    monkeypatch.setattr(main, "sio", sio)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    original_mode = main.game_journal.current_mode()
    result = asyncio.run(main.admin_set_spin_mode("admin", {"mode": mode}))
    assert result == {"ok": True, "mode": mode}
    asyncio.run(main.connect("reconnected", {}))
    settings = [(p["spin_mode"], k.get("to")) for e, p, k in sio.events if e == "settings_update"]
    assert settings == [(mode, None), (mode, "reconnected")]
    assert main.game_journal.current_mode() == original_mode
    state["game"]["phase"] = PHASE_PRE_ROUND
    calls = []

    def midpoint(low, high):
        calls.append((low, high))
        return (low + high) / 2

    # A slow prefetch overruns the short spin but leaves part of the TV spin.
    clock = 100.0
    prefetch_seconds = 9.0

    async def slow_prefetch(_sector, _spin_id):
        nonlocal clock
        clock += prefetch_seconds

    async def during_spin(remaining):
        duration = state["wheel"]["spin_duration"]
        assert duration == sum(limits) / 2
        assert remaining == max(0.0, duration - prefetch_seconds)
        reply = await main.admin_set_spin_mode("admin", {"mode": "short" if mode == "tv" else "tv"})
        assert reply["error"] == "invalid_phase"
        assert main.global_settings["spin_mode"] == mode

    monkeypatch.setattr(main.random, "uniform", midpoint)
    monkeypatch.setattr(main.time, "monotonic", lambda: clock)
    monkeypatch.setattr(main, "_emit_round_prefetch", slow_prefetch)
    monkeypatch.setattr(main.asyncio, "sleep", during_spin)
    asyncio.run(main.admin_spin("admin", {"force_sector": 7} if forced else None))
    assert calls[-1] == limits
    assert state["game"]["phase"] == PHASE_QUESTION_READING


def test_spin_mode_rejects_bad_requests(monkeypatch):
    sio = FakeSio(yield_on_emit=False)
    monkeypatch.setattr(main, "sio", sio)
    monkeypatch.setattr(main, "require_admin", _deny_admin)
    assert asyncio.run(main.admin_set_spin_mode("player", {"mode": "tv"}))["error"] == "not_admin"
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    for malformed in (None, {}, "tv", {"mode": []}, {"mode": "regular"}):
        assert asyncio.run(main.admin_set_spin_mode("admin", malformed))["error"] == "invalid_spin_mode"
    assert not sio.events


def test_reset_during_spin_keeps_reset_state(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(
        phase=PHASE_PRE_ROUND,
        question_types=["normal"] * 13,
    )
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "calculate_spin_result", lambda *_args: (10.0, 2))

    async def reset_instead_of_wait(_duration):
        await main.admin_reset("admin")

    monkeypatch.setattr(main.asyncio, "sleep", reset_instead_of_wait)

    asyncio.run(main.admin_spin("admin"))

    assert state["game"]["phase"] == PHASE_PRE_ROUND
    assert state["game"]["used_questions"] == []
    assert state["wheel"]["is_spinning"] is False
    assert any(event == "stop_sound" for event, _, _ in fake_sio.events)


def test_pending_player_stays_pending_after_restore(monkeypatch):
    fake_sio = FakeSio()
    player = {
        "sid": "old",
        "name": "Pending Player, Second Player",
        "role": "player",
        "token": "player-token",
        "group_id": "group-1",
        "participants": [
            {"id": "participant-1", "name": "Pending Player"},
            {"id": "participant-2", "name": "Second Player"},
        ],
        "online": False,
        "pending": True,
    }
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "app_state", create_initial_app_state(phase=PHASE_PRE_ROUND))
    monkeypatch.setattr(main, "players_list", [player])

    asyncio.run(main.restore_session("new", {"player_token": "player-token"}))

    restored_events = [
        event
        for event, _, _ in fake_sio.events
        if event in ("join_pending", "join_success")
    ]
    assert restored_events == ["join_pending"]
    assert player["sid"] == "new"
    assert player["pending"] is True
    pending_payload = next(
        data for event, data, _kwargs in fake_sio.events if event == "join_pending"
    )
    assert pending_payload["group_id"] == "group-1"
    assert [item["name"] for item in pending_payload["participants"]] == [
        "Pending Player",
        "Second Player",
    ]


def test_player_restore_during_spin_receives_authoritative_timeline(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(
        phase=PHASE_PRE_ROUND,
        question_types=["normal"] * 13,
    )
    main.transition_start_spin(
        state,
        raw_angle=210.0,
        raw_sector=5,
        duration=10.0,
        now_ms=10_000,
    )
    player = {
        "sid": "old",
        "name": "Игрок",
        "role": "player",
        "token": "player-token",
        "group_id": "group-1",
        "participants": [{"id": "participant-1", "name": "Игрок"}],
        "online": False,
        "pending": False,
    }
    serialize = main.public_game_state
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "players_list", [player])
    monkeypatch.setattr(
        main,
        "public_game_state",
        lambda current: serialize(current, now_ms=14_000),
    )

    asyncio.run(main.restore_session("reconnected", {"player_token": "player-token"}))

    payload = next(
        data for event, data, kwargs in fake_sio.events
        if event == "state_update" and kwargs == {"to": "reconnected"}
    )
    assert payload["is_spinning"] is True
    assert payload["spin_started_at_ms"] == 10_000
    assert payload["spin_server_now_ms"] == 14_000
    assert payload["spin_start_angle"] == pytest.approx(360 / 13)
    assert payload["spin_id"] == 1


def test_missing_player_token_is_explicitly_invalidated_on_restore(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "players_list", [])

    asyncio.run(main.restore_session("reconnected", {"player_token": "stale-token"}))

    assert fake_sio.sessions["reconnected"] == {"role": "player"}
    assert any(
        event == "session_ended"
        and data == {
            "message": "Сессия игрока недействительна. Введите участников заново."
        }
        and kwargs == {"to": "reconnected"}
        for event, data, kwargs in fake_sio.events
    )


def test_participant_group_join_approval_roster_and_kick_are_atomic(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    admin = _authorized_admin(monkeypatch, fake_sio)
    generated = iter(("player-token", "group-1", "participant-1", "participant-2"))
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", create_initial_app_state(phase=PHASE_PRE_ROUND))
    monkeypatch.setattr(main, "players_list", [admin])
    monkeypatch.setattr(main.secrets, "token_urlsafe", lambda _length: next(generated))

    async def run():
        await main.join_game(
            "group-browser",
            {"participants": ["Иван", " Мария "]},
        )
        group = main.players_list[1]
        assert group["pending"] is True
        assert group["group_id"] == "group-1"
        assert group["participants"] == [
            {"id": "participant-1", "name": "Иван"},
            {"id": "participant-2", "name": "Мария"},
        ]
        await main.join_game(
            "group-browser",
            {"participants": ["Иван", "Мария"]},
        )
        assert len(main.players_list) == 2
        await main.admin_approve("admin", {"group_id": "group-1"})
        assert group["pending"] is False
        await main.admin_kick("admin", {"group_id": "group-1"})

    asyncio.run(run())

    roster = next(
        data["players"]
        for event, data, _kwargs in fake_sio.events
        if event == "players_update" and len(data["players"]) == 2
    )
    public_group = roster[1]
    assert public_group["group_id"] == "group-1"
    assert [item["name"] for item in public_group["participants"]] == ["Иван", "Мария"]
    assert [record["role"] for record in main.players_list] == ["admin"]
    assert any(event == "join_pending" for event, _data, _kwargs in fake_sio.events)
    assert any(event == "join_success" for event, _data, _kwargs in fake_sio.events)
    assert any(event == "kicked" for event, _data, _kwargs in fake_sio.events)


def test_participant_group_join_validates_the_complete_name_list(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "players_list", [])

    async def run():
        await main.join_game("empty", {"participants": ["Иван", " "]})
        await main.join_game(
            "too-many",
            {"participants": [f"Игрок {index}" for index in range(13)]},
        )
        await main.join_game("too-long", {"participants": ["x" * 51]})

    asyncio.run(run())

    assert main.players_list == []
    messages = [
        data["message"]
        for event, data, _kwargs in fake_sio.events
        if event == "join_failed"
    ]
    assert messages == [
        "Имя участника не может быть пустым",
        "Укажите от 1 до 12 участников",
        "Имя участника слишком длинное",
    ]


def test_select_respondent_broadcasts_and_enriches_question_history(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    pack = parse_question_pack(SAMPLE_PACK)
    state = create_initial_app_state(phase=PHASE_TEAM_ANSWER)
    state["game"]["round"] = {"kind": "normal", "sector": 1}
    group = {
        "sid": "group-browser",
        "name": "Иван, Мария",
        "role": "player",
        "token": "player-token",
        "group_id": "group-1",
        "participants": [
            {"id": "participant-1", "name": "Иван"},
            {"id": "participant-2", "name": "Мария"},
        ],
        "online": False,
        "pending": False,
    }
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "players_list", [group])
    opened = game_event(
        "question_opened",
        "Открыт вопрос",
        sector=1,
        kind="normal",
        part_index=None,
    )
    main.game_journal.record_event(
        opened.event_type,
        opened.message,
        main._journal_payload(opened),
    )

    response = asyncio.run(
        main.admin_select_respondent(
            "admin",
            {"participant_id": "participant-2"},
        )
    )

    assert response == {"ok": True}
    assert state["game"]["round"]["respondent"] == {
        "participant_id": "participant-2",
        "group_id": "group-1",
        "name": "Мария",
    }
    state_payload = next(
        data for event, data, _kwargs in reversed(fake_sio.events) if event == "state_update"
    )
    assert state_payload["round"]["respondent"]["name"] == "Мария"
    session_id = main.game_journal.list_sessions()[0]["id"]
    detail = main.game_journal.get_session(session_id)
    assert detail["opened_questions"][0]["respondent"] == {
        "participant_id": "participant-2",
        "group_id": "group-1",
        "name": "Мария",
    }


def test_captain_action_is_bound_to_current_group_socket_and_journal_context(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    pack = parse_question_pack(SAMPLE_PACK)
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["game"]["round"] = {"kind": "normal", "sector": 1}
    state["game"]["team"]["captain"] = _respondent()
    main.transition_start_discussion(
        state,
        started_at_ms=10_000,
        deadline_ms=70_000,
    )
    group = {
        "sid": "captain-browser",
        "name": "Иван, Мария",
        "role": "player",
        "token": "player-token",
        "group_id": "group-1",
        "participants": [
            {"id": "participant-1", "name": "Иван"},
            {"id": "participant-2", "name": "Мария"},
        ],
        "online": True,
        "pending": False,
    }
    fake_sio.sessions.update(
        {
            "captain-browser": {"role": "player", "player_group_id": "group-1"},
            "stale-browser": {"role": "player", "player_group_id": "group-1"},
            "other-browser": {"role": "player", "player_group_id": "group-2"},
        }
    )
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "players_list", [group])
    monkeypatch.setattr(main, "_now_ms", lambda: 12_000)

    async def run():
        stale = await main.captain_early_answer(
            "stale-browser",
            {"timer_generation": state["timer"]["generation"]},
        )
        other = await main.captain_early_answer(
            "other-browser",
            {"timer_generation": state["timer"]["generation"]},
        )
        accepted = await main.captain_early_answer(
            "captain-browser",
            {"timer_generation": state["timer"]["generation"]},
        )
        approved = await main.admin_resolve_strategy_request(
            "admin",
            {"approve": True},
        )
        return stale, other, accepted, approved

    stale, other, accepted, approved = asyncio.run(run())

    assert stale["error"] == "not_captain"
    assert other["error"] == "not_captain"
    assert accepted == {"ok": True}
    assert approved == {"ok": True}
    assert state["game"]["phase"] == PHASE_TEAM_ANSWER
    request_event = next(
        event
        for event in main.game_journal.get_session(
            main.game_journal.list_sessions()[0]["id"]
        )["events"]
        if event["event_type"] == "early_answer_requested"
    )
    early_event = next(
        event
        for event in main.game_journal.get_session(
            main.game_journal.list_sessions()[0]["id"]
        )["events"]
        if event["event_type"] == "early_answer_declared"
    )
    assert request_event["payload"]["question_id"] == pack.get_by_sector(1).id
    assert early_event["payload"]["question_id"] == pack.get_by_sector(1).id
    assert early_event["payload"]["actor_group_id"] == "group-1"


def test_host_selects_captain_and_kick_clears_public_role(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_PRE_ROUND)
    group = {
        "sid": "group-browser",
        "name": "Иван",
        "role": "player",
        "token": "player-token",
        "group_id": "group-1",
        "participants": [{"id": "participant-1", "name": "Иван"}],
        "online": True,
        "pending": False,
    }
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "players_list", [group])

    async def run():
        selected = await main.admin_select_captain(
            "admin",
            {"participant_id": "participant-1"},
        )
        assert selected == {"ok": True}
        assert state["game"]["team"]["captain"]["name"] == "Иван"
        cleared = await main.admin_clear_captain("admin")
        assert cleared == {"ok": True}
        assert state["game"]["team"]["captain"] is None
        selected = await main.admin_select_captain(
            "admin",
            {"participant_id": "participant-1"},
        )
        assert selected == {"ok": True}
        await main.admin_kick("admin", {"group_id": "group-1"})

    asyncio.run(run())

    assert state["game"]["team"]["captain"] is None
    assert any("Капитан больше не выбран" in entry for entry in state["logs"])
    assert any(event == "state_update" for event, _data, _kwargs in fake_sio.events)


def test_captain_credit_request_waits_for_host_and_can_be_rejected(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    pack = parse_question_pack(SAMPLE_PACK)
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["game"]["score"] = {"znatoki": 2, "tv": 5}
    state["game"]["round"] = {"kind": "normal", "sector": 1}
    state["game"]["team"]["captain"] = _respondent()
    main.transition_start_discussion(state, started_at_ms=10_000, deadline_ms=70_000)
    main.transition_team_answer(state)
    group = {
        "sid": "captain-browser",
        "name": "Иван",
        "role": "player",
        "token": "player-token",
        "group_id": "group-1",
        "participants": [{"id": "participant-1", "name": "Иван"}],
        "online": True,
        "pending": False,
    }
    fake_sio.sessions["captain-browser"] = {
        "role": "player",
        "player_group_id": "group-1",
    }
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "players_list", [group])
    monkeypatch.setattr(main, "_now_ms", lambda: 20_000)

    async def run():
        requested = await main.captain_take_credit_minute(
            "captain-browser",
            {"timer_generation": state["timer"]["generation"]},
        )
        rejected = await main.admin_resolve_strategy_request(
            "admin",
            {"approve": False},
        )
        return requested, rejected

    requested, rejected = asyncio.run(run())

    assert requested == {"ok": True}
    assert rejected == {"ok": True}
    assert state["game"]["phase"] == PHASE_TEAM_ANSWER
    assert state["game"]["team"]["credit"]["used"] is False
    assert "strategy_request" not in state["game"]["round"]
    events = main.game_journal.get_session(
        main.game_journal.list_sessions()[0]["id"]
    )["events"]
    request_event = next(
        event for event in events if event["event_type"] == "credit_minute_requested"
    )
    assert request_event["payload"]["question_id"] == pack.get_by_sector(1).id


def test_captain_repayment_request_waits_for_host_and_is_journaled(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_PRE_ROUND)
    state["game"]["team"]["captain"] = _respondent()
    state["game"]["team"]["credit"].update({"used": True, "debt": True})
    group = {
        "sid": "captain-browser",
        "name": "Иван",
        "role": "player",
        "token": "player-token",
        "group_id": "group-1",
        "participants": [{"id": "participant-1", "name": "Иван"}],
        "online": True,
        "pending": False,
    }
    fake_sio.sessions["captain-browser"] = {
        "role": "player",
        "player_group_id": "group-1",
    }
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", None)
    monkeypatch.setattr(main, "players_list", [group])
    monkeypatch.setattr(main, "_now_ms", lambda: 20_000)

    async def run():
        requested = await main.captain_schedule_credit_repayment("captain-browser")
        approved = await main.admin_resolve_strategy_request(
            "admin",
            {"approve": True},
        )
        return requested, approved

    requested, approved = asyncio.run(run())

    assert requested == {"ok": True}
    assert approved == {"ok": True}
    assert state["game"]["team"]["credit"]["repayment_scheduled"] is True
    assert "repayment_request" not in state["game"]["team"]["credit"]
    events = main.game_journal.get_session(
        main.game_journal.list_sessions()[0]["id"]
    )["events"]
    assert [
        event["event_type"]
        for event in events
        if event["event_type"] in {
            "credit_repayment_requested",
            "strategy_request_approved",
            "credit_repayment_scheduled",
        }
    ] == [
        "credit_repayment_requested",
        "strategy_request_approved",
        "credit_repayment_scheduled",
    ]
    approval = next(
        event for event in events if event["event_type"] == "strategy_request_approved"
    )
    assert approval["payload"]["request_type"] == "repayment"
    assert approval["payload"]["requested_by_group_id"] == "group-1"


def test_admin_login_replaces_previous_token_and_session(monkeypatch):
    now = [100.0]
    tokens = iter(("old-admin-token", "new-admin-token"))
    store = AdminTokenStore(
        60,
        clock=lambda: now[0],
        token_factory=lambda: next(tokens),
    )
    old_token = store.issue()
    fake_sio = FakeSio(yield_on_emit=False)
    fake_sio.sessions["old-admin"] = {
        "role": "admin",
        "admin_token": old_token,
    }
    old_record = {
        "sid": "old-admin",
        "name": main.ADMIN_NAME,
        "role": "admin",
        "token": old_token,
        "online": True,
    }
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "admin_tokens", store)
    monkeypatch.setattr(main, "players_list", [old_record])
    monkeypatch.setattr(
        main,
        "APP_CONFIG",
        replace(main.APP_CONFIG, admin_password="correct-password"),
    )

    asyncio.run(
        main.authenticate_admin("new-admin", {"password": "correct-password"})
    )

    assert store.validate(old_token) is False
    assert store.validate("new-admin-token") is True
    assert fake_sio.sessions["old-admin"] == {"role": "player"}
    assert fake_sio.sessions["new-admin"] == {
        "role": "admin",
        "admin_token": "new-admin-token",
    }
    assert main.players_list == [
        {
            "sid": "new-admin",
            "name": main.ADMIN_NAME,
            "role": "admin",
            "token": "new-admin-token",
            "online": True,
        }
    ]
    success = next(
        data for event, data, _kwargs in fake_sio.events if event == "auth_success"
    )
    assert success == {
        "token": "new-admin-token",
        "expires_at_ms": 160_000,
    }
    assert any(
        event == "auth_expired" and kwargs == {"to": "old-admin"}
        for event, _data, kwargs in fake_sio.events
    )


def test_history_login_is_authorized_without_creating_a_game_session(monkeypatch):
    store = AdminTokenStore(
        60,
        clock=lambda: 100.0,
        token_factory=lambda: "history-admin-token",
    )
    fake_sio = FakeSio(yield_on_emit=False)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "admin_tokens", store)
    monkeypatch.setattr(main, "players_list", [])
    monkeypatch.setattr(
        main,
        "APP_CONFIG",
        replace(main.APP_CONFIG, admin_password="correct-password"),
    )

    asyncio.run(
        main.authenticate_admin(
            "history",
            {
                "password": "correct-password",
                "client_kind": main.HISTORY_CLIENT_KIND,
            },
        )
    )

    assert fake_sio.sessions["history"] == {
        "role": "admin",
        "admin_token": "history-admin-token",
        "client_kind": main.HISTORY_CLIENT_KIND,
    }
    assert main.players_list == []
    assert main.game_journal.list_sessions() == []
    assert [event for event, _data, _kwargs in fake_sio.events] == [
        "auth_success",
        "role_update",
    ]


def test_history_restore_does_not_take_over_the_game_admin_record(monkeypatch):
    store = AdminTokenStore(
        60,
        clock=lambda: 100.0,
        token_factory=lambda: "shared-admin-token",
    )
    token = store.issue()
    fake_sio = FakeSio(yield_on_emit=False)
    game_admin = {
        "sid": "game-admin",
        "name": main.ADMIN_NAME,
        "role": "admin",
        "token": token,
        "online": True,
    }
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "admin_tokens", store)
    monkeypatch.setattr(main, "players_list", [game_admin])

    asyncio.run(
        main.restore_session(
            "history",
            {"token": token, "client_kind": main.HISTORY_CLIENT_KIND},
        )
    )

    assert fake_sio.sessions["history"] == {
        "role": "admin",
        "admin_token": token,
        "client_kind": main.HISTORY_CLIENT_KIND,
    }
    assert main.players_list == [game_admin]
    assert main.game_journal.list_sessions() == []
    assert [event for event, _data, _kwargs in fake_sio.events] == [
        "role_update",
        "auth_restored",
    ]


def test_admin_password_comparison_supports_unicode(monkeypatch):
    monkeypatch.setattr(
        main,
        "APP_CONFIG",
        replace(main.APP_CONFIG, admin_password="надёжный-пароль"),
    )

    assert main._admin_password_matches("надёжный-пароль") is True
    assert main._admin_password_matches("другой-пароль") is False
    assert main._admin_password_matches(None) is False


def test_expired_admin_token_denies_action_and_downgrades_socket(monkeypatch):
    now = [100.0]
    store = AdminTokenStore(
        60,
        clock=lambda: now[0],
        token_factory=lambda: "admin-token",
    )
    token = store.issue()
    fake_sio = FakeSio(yield_on_emit=False)
    fake_sio.sessions["admin"] = {
        "role": "admin",
        "admin_token": token,
    }
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "admin_tokens", store)
    monkeypatch.setattr(
        main,
        "players_list",
        [
            {
                "sid": "admin",
                "name": main.ADMIN_NAME,
                "role": "admin",
                "token": token,
                "online": True,
            }
        ],
    )
    now[0] = 160.0

    allowed = asyncio.run(main.require_admin("admin"))

    assert allowed is False
    assert fake_sio.sessions["admin"] == {"role": "player"}
    assert main.players_list == []
    assert any(event == "auth_expired" for event, _data, _kwargs in fake_sio.events)


def test_restore_rejects_revoked_admin_token(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    store = AdminTokenStore(60)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "admin_tokens", store)
    monkeypatch.setattr(main, "players_list", [])

    asyncio.run(main.restore_session("browser", {"token": "revoked-token"}))

    assert fake_sio.sessions["browser"] == {"role": "player"}
    assert any(event == "auth_expired" for event, _data, _kwargs in fake_sio.events)


def test_restore_reports_the_original_admin_expiry(monkeypatch):
    now = [100.0]
    store = AdminTokenStore(
        60,
        clock=lambda: now[0],
        token_factory=lambda: "admin-token",
    )
    token = store.issue()
    now[0] = 120.0
    fake_sio = FakeSio(yield_on_emit=False)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "admin_tokens", store)
    monkeypatch.setattr(main, "players_list", [])

    asyncio.run(main.restore_session("browser", {"token": token}))

    restored = next(
        data for event, data, _kwargs in fake_sio.events if event == "auth_restored"
    )
    assert restored == {"expires_at_ms": 160_000}
    assert fake_sio.sessions["browser"] == {
        "role": "admin",
        "admin_token": token,
    }


def test_admin_logout_revokes_token(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    admin = _authorized_admin(monkeypatch, fake_sio)
    store = main.admin_tokens
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "players_list", [admin])

    asyncio.run(main.leave_game("admin"))

    assert store.validate(admin["token"]) is False
    assert fake_sio.sessions["admin"] == {"role": "player"}
    assert main.players_list == []


def test_audio_resolve_share_play_pause_stop_and_http_context(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["game"]["round"] = {"kind": "normal", "sector": 3}
    state["wheel"]["spin_id"] = 7
    pack = parse_question_pack(SAMPLE_PACK)
    now = [100.0]

    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "media_tokens", {})
    monkeypatch.setattr(
        main,
        "players_list",
        [_authorized_admin(monkeypatch, fake_sio)],
    )
    monkeypatch.setattr(main.time, "time", lambda: now[0])

    descriptor = next(iter(main._get_current_media_catalog().values()))

    async def run_flow():
        await main._emit_current_question_to_admins()
        question_payload = next(
            data
            for event, data, _kwargs in fake_sio.events
            if event == "admin_question"
        )
        assert question_payload["media"] == [descriptor.public_descriptor()]
        assert "path" not in question_payload["media"][0]

        legacy = await main.admin_resolve_media(
            "admin",
            {"media_type": "audio", "media_path": "media/melody.mp3"},
        )
        assert legacy == {"ok": False, "error": "missing_media_ref"}

        resolved = await main.admin_resolve_media(
            "admin",
            {"media_ref": descriptor.media_ref},
        )
        assert resolved["ok"] is True
        assert resolved["type"] == "audio"
        assert resolved["section"] == "question"
        assert resolved["name"] == "melody.mp3"

        media_id = resolved["media_id"]
        response = await main.get_media(media_id)
        assert Path(response.path).name == "melody.mp3"

        await main.admin_share_media("admin", {"media_id": media_id})
        shared = state["presentation"]["shared_media"]
        assert shared["playback_state"] == "stopped"

        await main.admin_play_media("admin")
        assert shared["playback_state"] == "playing"
        assert shared["started_at_ms"] == 100_000

        now[0] = 102.5
        await main.admin_pause_media("admin")
        assert shared["playback_state"] == "paused"
        assert shared["position_ms"] == 2_500

        await main.admin_stop_media("admin")
        assert shared["playback_state"] == "stopped"
        assert shared["position_ms"] == 0

        state["wheel"]["spin_id"] = 8
        with pytest.raises(main.HTTPException) as error:
            await main.get_media(media_id)
        assert error.value.status_code == 404
        assert error.value.detail == "Медиа не найдено"
        assert media_id not in main.media_tokens

    asyncio.run(run_flow())


def test_author_is_pre_resolved_shared_reconnect_safe_and_reusable_after_hide(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["game"]["round"] = {"kind": "normal", "sector": 3}
    state["wheel"]["spin_id"] = 7
    pack = parse_question_pack(SAMPLE_PACK)

    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "media_tokens", {})
    monkeypatch.setattr(
        main,
        "players_list",
        [_authorized_admin(monkeypatch, fake_sio)],
    )

    async def run_flow():
        await main._emit_current_question_to_admins()
        question_payload = next(
            data
            for event, data, _kwargs in fake_sio.events
            if event == "admin_question"
        )
        author = question_payload["author_media"]
        author_id = author["media_id"]

        assert author == {
            "media_id": author_id,
            "media_ref": f"author:{pack.get_by_sector(3).id}",
            "type": "image",
            "section": "author",
            "name": "Андрей Козлов",
            "presentation_kind": "author",
            "author_name": "Андрей Козлов",
            "author_city": "Казань",
            "author_asset": "photo",
            "has_photo": True,
        }
        assert "path" not in author
        assert set(main.media_tokens) == {author_id}

        response = await main.get_media(author_id)
        assert Path(response.path).name == "author.jpg"

        assert await main.admin_share_media(
            "admin",
            {"media_id": author_id},
        ) == {"ok": True}
        assert state["presentation"]["shared_media"] == {
            "media_id": author_id,
            "media_ref": f"author:{pack.get_by_sector(3).id}",
            "type": "image",
            "section": "author",
            "name": "Андрей Козлов",
            "playback_state": "stopped",
            "position_ms": 0,
            "started_at_ms": None,
            "playback_generation": 0,
            "has_next": False,
            "presentation_kind": "author",
            "author_name": "Андрей Козлов",
            "author_city": "Казань",
            "author_asset": "photo",
            "has_photo": True,
        }
        public_shared = next(
            data["shared_media"]
            for event, data, _kwargs in reversed(fake_sio.events)
            if event == "state_update"
        )
        assert public_shared["author_name"] == "Андрей Козлов"
        assert public_shared["author_city"] == "Казань"
        assert "media_ref" not in public_shared
        assert "name" not in public_shared
        assert not any(event == "play_sound" for event, _, _ in fake_sio.events)

        assert await main.admin_hide_media("admin") == {"ok": True}
        assert state["presentation"]["shared_media"] is None
        assert author_id in main.media_tokens
        assert Path((await main.get_media(author_id)).path).name == "author.jpg"

        assert await main.admin_share_media(
            "admin",
            {"media_id": author_id},
        ) == {"ok": True}
        assert await main.admin_hide_media("admin") == {"ok": True}
        state["game"]["phase"] = PHASE_DISCUSSION
        assert await main.admin_share_media(
            "admin",
            {"media_id": author_id},
        ) == {
            "ok": False,
            "error": "author_bad_phase",
            "message": "Автора можно показывать только во время чтения вопроса",
        }
        await main._emit_current_question_to_admins()
        latest_question = next(
            data
            for event, data, _kwargs in reversed(fake_sio.events)
            if event == "admin_question"
        )
        assert "author_media" not in latest_question

        monkeypatch.setattr(main, "require_admin", _deny_admin)
        assert await main.admin_share_media(
            "player",
            {"media_id": author_id},
        ) == {"ok": False, "error": "not_admin"}

    asyncio.run(run_flow())


def test_sector13_music_follows_first_public_card_only_even_on_double_click(monkeypatch):
    fake_sio = FakeSio()
    pack = parse_question_pack(SAMPLE_PACK)
    state = create_initial_app_state(
        phase=PHASE_PRE_ROUND,
        question_types=[question.type.value for question in pack.questions],
    )
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "media_tokens", {})
    monkeypatch.setattr(main, "players_list", [_authorized_admin(monkeypatch, fake_sio)])

    def sounds():
        return [(data, kwargs) for event, data, kwargs in fake_sio.events if event == "play_sound"]

    async def run():
        started = main.transition_start_spin(
            state, raw_angle=0.0, raw_sector=13, duration=5.0, now_ms=1_000,
        )
        await main._apply_transition_effects(started)
        await main._apply_transition_effects(
            main.transition_complete_spin(state, spin_id=started.spin_id)
        )
        card = next(
            data["author_media"] for event, data, _ in fake_sio.events if event == "admin_question"
        )
        assert card["author_asset"] == "sector13"
        assert not sounds()
        assert not (await main.admin_share_media("admin", {"media_id": "expired"}))["ok"]
        assert not sounds()
        control = main.global_settings["sound_control"]
        begin_fade(control, now_ms=1_000)
        share = {"media_id": card["media_id"]}
        await asyncio.gather(
            main.admin_share_media("admin", share),
            main.admin_share_media("admin", share),
        )
        assert control["mode"] == "normal"
        assert sounds() == [({"sound": "sector13"}, {})]
        first_card = next(
            i for i, (event, data, _) in enumerate(fake_sio.events)
            if event == "state_update" and data["shared_media"]
        )
        assert first_card < next(
            i for i, (event, _, _) in enumerate(fake_sio.events) if event == "play_sound"
        )
        await main.emit_state_update(to="reconnected-player")
        await main._emit_current_question_to_admins()
        await main.admin_hide_media("admin")
        await main.admin_share_media("admin", share)
        assert len(sounds()) == 1

        # A fresh round opened via recovery can reuse the previous spin ID.
        await main._apply_transition_effects(main.live_ops_open_round(state, sector=13))
        new_card = main._store_current_author_media_token()
        assert len(sounds()) == 1
        await main.admin_share_media("admin", {"media_id": new_card["media_id"]})
        assert sounds() == [({"sound": "sector13"}, {})] * 2

    asyncio.run(run())


def test_concurrent_stop_suppresses_late_sector13_music(monkeypatch):
    fake_sio = FakeSio()
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["game"]["round"] = {"kind": "normal", "sector": 13}
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", parse_question_pack(SAMPLE_PACK))
    monkeypatch.setattr(main, "media_tokens", {})

    async def run():
        card = main._store_current_author_media_token()
        await asyncio.gather(
            main.admin_share_media("admin", {"media_id": card["media_id"]}),
            main.admin_stop_sounds("admin"),
        )

    asyncio.run(run())
    assert main.global_settings["sound_control"]["mode"] == "stopped"
    assert not any(event == "play_sound" for event, _, _ in fake_sio.events)


def test_author_token_from_previous_blitz_part_cannot_be_shared(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["game"]["round"] = {"kind": "blitz", "sector": 4, "part_index": 0}
    state["wheel"]["spin_id"] = 9
    pack = parse_question_pack(SAMPLE_PACK)

    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "media_tokens", {})
    monkeypatch.setattr(
        main,
        "players_list",
        [_authorized_admin(monkeypatch, fake_sio)],
    )

    async def run_flow():
        await main._emit_current_question_to_admins()
        old_author_id = next(
            data["author_media"]["media_id"]
            for event, data, _kwargs in fake_sio.events
            if event == "admin_question"
        )
        state["game"]["round"]["part_index"] = 1

        response = await main.admin_share_media(
            "admin",
            {"media_id": old_author_id},
        )

        assert response == {"ok": False, "error": "media_not_current"}
        assert old_author_id not in main.media_tokens
        assert state["presentation"]["shared_media"] is None

    asyncio.run(run_flow())


def test_selected_round_prefetch_token_is_reused_by_admin_and_cacheable(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_PRE_ROUND)
    state["wheel"].update(
        {
            "spin_id": 12,
            "is_spinning": True,
            "playing_sector": 2,
        }
    )
    pack = parse_question_pack(SAMPLE_PACK)

    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "media_tokens", {})
    monkeypatch.setattr(main, "players_list", [])

    payload = main._round_prefetch_payload(2, 12)
    assert payload["spin_id"] == 12
    assert len(payload["assets"]) == 3
    assert all(set(asset) == {"media_id", "type", "bytes"} for asset in payload["assets"])
    assert "question_html" not in repr(payload)
    token_by_ref = {
        info["media_ref"]: media_id
        for media_id, info in main.media_tokens.items()
    }

    async def run_flow():
        prefetched = await main.get_media(payload["assets"][0]["media_id"])
        assert prefetched.headers["cache-control"] == "private, max-age=600, immutable"

        state["wheel"]["is_spinning"] = False
        state["game"]["phase"] = PHASE_QUESTION_READING
        state["game"]["round"] = {"kind": "normal", "sector": 2}
        descriptor = next(iter(main._get_current_media_catalog().values()))
        resolved = await main.admin_resolve_media(
            "admin",
            {"media_ref": descriptor.media_ref},
        )
        assert resolved["media_id"] == token_by_ref[descriptor.media_ref]

        state["wheel"]["spin_id"] = 13
        with pytest.raises(main.HTTPException) as error:
            await main.get_media(resolved["media_id"])
        assert error.value.status_code == 404

    asyncio.run(run_flow())


def test_video_resolve_share_play_and_natural_end(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["game"]["round"] = {"kind": "normal", "sector": 6}
    state["wheel"]["spin_id"] = 11
    pack = parse_question_pack(SAMPLE_PACK)
    now = [100.0]

    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "media_tokens", {})
    monkeypatch.setattr(main, "players_list", [])
    monkeypatch.setattr(main.time, "time", lambda: now[0])

    descriptor = next(iter(main._get_current_media_catalog().values()))

    async def run_flow():
        resolved = await main.admin_resolve_media(
            "admin",
            {"media_ref": descriptor.media_ref},
        )
        assert resolved["type"] == "video"

        assert await main.admin_share_media(
            "admin",
            {"media_id": resolved["media_id"]},
        ) == {"ok": True}
        shared = state["presentation"]["shared_media"]
        assert shared["type"] == "video"
        assert shared["playback_generation"] == 0

        await main.admin_play_media("admin")
        assert shared["playback_state"] == "playing"
        assert shared["playback_generation"] == 1

        stale = await main.admin_media_ended(
            "admin",
            {
                "media_id": resolved["media_id"],
                "playback_generation": 0,
            },
        )
        assert stale == {"ok": False, "error": "stale_playback"}
        assert shared["playback_state"] == "playing"

        ended = await main.admin_media_ended(
            "admin",
            {
                "media_id": resolved["media_id"],
                "playback_generation": 1,
            },
        )
        assert ended == {"ok": True}
        assert shared["playback_state"] == "stopped"
        assert shared["position_ms"] == 0
        assert shared["playback_generation"] == 2

    asyncio.run(run_flow())


def test_next_media_replaces_shared_item_inside_question_section(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["game"]["round"] = {"kind": "normal", "sector": 2}
    state["wheel"]["spin_id"] = 5
    pack = parse_question_pack(SAMPLE_PACK)

    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "media_tokens", {})
    monkeypatch.setattr(main, "players_list", [])

    catalog = main._get_current_media_catalog()
    question_media = sorted(
        (media for media in catalog.values() if media.section == "question"),
        key=lambda media: media.order,
    )

    async def run_flow():
        first = await main.admin_resolve_media(
            "admin",
            {"media_ref": question_media[0].media_ref},
        )
        await main.admin_share_media("admin", {"media_id": first["media_id"]})
        assert state["presentation"]["shared_media"]["has_next"] is True

        response = await main.admin_share_next_media(
            "admin",
            {"expected_media_id": first["media_id"]},
        )
        assert response["ok"] is True
        assert response["media_ref"] == question_media[1].media_ref
        assert response["section"] == "question"
        assert state["presentation"]["shared_media"]["media_ref"] == question_media[1].media_ref
        assert state["presentation"]["shared_media"]["playback_state"] == "stopped"
        assert state["presentation"]["shared_media"]["has_next"] is False
        assert first["media_id"] not in main.media_tokens

        no_next = await main.admin_share_next_media(
            "admin",
            {"expected_media_id": response["media_id"]},
        )
        assert no_next == {"ok": False, "error": "no_next_media"}

        stale = await main.admin_share_next_media(
            "admin",
            {"expected_media_id": first["media_id"]},
        )
        assert stale == {"ok": False, "error": "stale_current_media"}

    asyncio.run(run_flow())


def test_shared_token_outlives_private_ttl_until_hide(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["game"]["round"] = {"kind": "normal", "sector": 3}
    pack = parse_question_pack(SAMPLE_PACK)
    now = [100.0]

    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "media_tokens", {})
    monkeypatch.setattr(main, "players_list", [])
    monkeypatch.setattr(main.time, "time", lambda: now[0])

    descriptor = next(iter(main._get_current_media_catalog().values()))

    async def run_flow():
        resolved = await main.admin_resolve_media(
            "admin",
            {"media_ref": descriptor.media_ref},
        )
        media_id = resolved["media_id"]
        await main.admin_share_media("admin", {"media_id": media_id})

        now[0] += main.MEDIA_TOKEN_TTL_SECONDS + 1
        response = await main.get_media(media_id)
        assert Path(response.path).name == "melody.mp3"
        assert media_id in main.media_tokens

        assert await main.admin_hide_media("admin") == {"ok": True}
        assert media_id not in main.media_tokens
        with pytest.raises(main.HTTPException) as error:
            await main.get_media(media_id)
        assert error.value.status_code == 404

    asyncio.run(run_flow())


def test_image_resolves_by_ref_and_preserves_share_behavior(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["game"]["round"] = {"kind": "normal", "sector": 2}
    state["wheel"]["spin_id"] = 3
    pack = parse_question_pack(SAMPLE_PACK)

    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "media_tokens", {})
    monkeypatch.setattr(main, "players_list", [])

    descriptor = next(iter(main._get_current_media_catalog().values()))

    async def run_flow():
        resolved = await main.admin_resolve_media(
            "admin",
            {"media_ref": descriptor.media_ref},
        )
        assert resolved["type"] == "image"

        await main.admin_share_media("admin", {"media_id": resolved["media_id"]})

    asyncio.run(run_flow())

    assert state["presentation"]["shared_media"]["type"] == "image"
    assert state["presentation"]["shared_media"]["media_ref"] == descriptor.media_ref


def test_live_ops_handlers_apply_authoritative_state_and_reject_invalid_input(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_PRE_ROUND)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "players_list", [])

    async def run_flow():
        score_response = await main.admin_set_score(
            "admin",
            {"znatoki": 4, "tv": 2},
        )
        assert score_response == {"ok": True}

        sector_response = await main.admin_set_sector_used(
            "admin",
            {"sector": 3, "used": True},
        )
        assert sector_response == {"ok": True}

        invalid_response = await main.admin_set_score(
            "admin",
            {"znatoki": 7, "tv": 0},
        )
        assert invalid_response["ok"] is False
        assert invalid_response["error"] == "invalid_score"

    asyncio.run(run_flow())

    assert state["game"]["score"] == {"znatoki": 4, "tv": 2}
    assert state["game"]["used_questions"] == [3]
    assert sum(event == "state_update" for event, _, _ in fake_sio.events) == 2
    assert any(event == "admin_notification" for event, _, _ in fake_sio.events)
    assert any("Восстановление: счёт" in entry for entry in state["logs"])


def test_live_ops_open_round_force_phase_timer_and_clear_question(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_PRE_ROUND)
    pack = parse_question_pack(SAMPLE_PACK)
    state["pack"]["question_types"] = [question.type.value for question in pack.questions]
    state["presentation"]["shared_media"] = {
        "type": "image",
        "media_id": "old-media",
        "media_ref": "old-ref",
        "section": "question",
        "name": "old.jpg",
        "playback_state": "stopped",
        "position_ms": 0,
        "started_at_ms": None,
    }
    now = [100.0]

    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(main, "media_tokens", {"old-media": {"expires_at": 999.0}})
    monkeypatch.setattr(
        main,
        "players_list",
        [_authorized_admin(monkeypatch, fake_sio)],
    )
    monkeypatch.setattr(main.time, "time", lambda: now[0])

    async def run_flow():
        opened = await main.admin_open_round("admin", {"sector": 3})
        assert opened == {"ok": True}
        assert state["game"]["phase"] == PHASE_QUESTION_READING
        assert state["game"]["round"] == {"kind": "normal", "sector": 3}
        assert len(main.media_tokens) == 1
        author_token = next(iter(main.media_tokens.values()))
        assert author_token["presentation_kind"] == "author"
        assert author_token["round_key"] == (3, "normal", 0)

        discussion = await main.admin_force_phase(
            "admin",
            {"phase": PHASE_DISCUSSION},
        )
        assert discussion == {"ok": True}
        assert state["timer"]["discussion_deadline_ms"] == 160_000

        timer = await main.admin_set_timer("admin", {"seconds": 20})
        assert timer == {"ok": True}
        assert state["timer"]["discussion_deadline_ms"] == 120_000

        pre_round = await main.admin_force_phase(
            "admin",
            {"phase": PHASE_PRE_ROUND},
        )
        assert pre_round == {"ok": True}

    asyncio.run(run_flow())

    question_events = [
        data for event, data, _kwargs in fake_sio.events if event == "admin_question"
    ]
    assert question_events[0]["sector"] == 3
    assert question_events[-1] is None
    assert any(event == "stop_sound" for event, _, _ in fake_sio.events)
    assert state["game"]["phase"] == PHASE_PRE_ROUND
    assert state["game"]["round"] is None
    session_id = main.game_journal.list_sessions()[0]["id"]
    opened = main.game_journal.get_session(session_id)["opened_questions"]
    assert opened == [
        {
            "author": pack.get_by_sector(3).author,
            "city": pack.get_by_sector(3).city,
            "kind": "normal",
            "live_ops": True,
            "pack_fingerprint": pack.fingerprint,
            "parent_question_id": pack.get_by_sector(3).id,
            "part_index": None,
            "question_id": pack.get_by_sector(3).id,
            "sector": 3,
            "title": pack.get_by_sector(3).title,
            "opened_at": opened[0]["opened_at"],
            "open_count": 1,
            "last_opened_at": opened[0]["last_opened_at"],
        }
    ]


def test_resending_current_question_does_not_journal_another_open(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    pack = parse_question_pack(SAMPLE_PACK)
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["game"]["round"] = {"kind": "blitz", "sector": 4, "part_index": 1}
    state["pack"]["question_types"] = [q.type.value for q in pack.questions]
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "loaded_pack", pack)
    monkeypatch.setattr(
        main,
        "players_list",
        [_authorized_admin(monkeypatch, fake_sio)],
    )
    main.game_journal.mark_started()
    main.game_journal.record_event(
        "question_opened",
        "Открыта часть блица",
        {
            "question_id": pack.get_by_sector(4).parts[1].id,
            "title": pack.get_by_sector(4).parts[1].title,
            "sector": 4,
            "part_index": 1,
        },
    )
    session_id = main.game_journal.list_sessions()[0]["id"]

    asyncio.run(main._emit_current_question_to_admins())

    detail = main.game_journal.get_session(session_id)
    assert len(detail["events"]) == 1
    assert detail["opened_questions"][0]["question_id"] == pack.get_by_sector(4).parts[1].id


def test_game_history_handlers_are_admin_only_and_can_reclassify(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(
        main,
        "players_list",
        [_authorized_admin(monkeypatch, fake_sio)],
    )
    main.game_journal.record_event("player_joined", "Игрок присоединился", {})
    session_id = main.game_journal.list_sessions()[0]["id"]

    async def run():
        current_mode = await main.admin_get_current_game_mode("admin")
        assert current_mode == {"ok": True, "mode": MODE_DEBUG}

        set_current = await main.admin_set_current_game_mode(
            "admin",
            {"mode": MODE_REGULAR},
        )
        assert set_current == {"ok": True, "mode": MODE_REGULAR}
        assert any(
            event == "admin_game_mode_update"
            and data == {"mode": MODE_REGULAR}
            and kwargs == {"to": "admin"}
            for event, data, kwargs in fake_sio.events
        )

        await main.admin_set_current_game_mode("admin", {"mode": MODE_DEBUG})
        history = await main.admin_get_game_history("admin")
        assert history["ok"] is True
        assert history["history"]["current_mode"] == MODE_DEBUG
        assert history["history"]["sessions"] == []

        debug_history = await main.admin_get_game_history(
            "admin",
            {"mode": MODE_DEBUG},
        )
        assert [
            session["id"] for session in debug_history["history"]["sessions"]
        ] == [session_id]

        all_history = await main.admin_get_game_history(
            "admin",
            {"mode": "all"},
        )
        assert [
            session["id"] for session in all_history["history"]["sessions"]
        ] == [session_id]

        changed = await main.admin_set_game_session_mode(
            "admin",
            {"session_id": session_id, "mode": MODE_REGULAR},
        )
        assert changed["ok"] is True
        assert changed["history"]["sessions"][0]["mode"] == MODE_REGULAR

        regular_history = await main.admin_get_game_history("admin")
        assert regular_history["history"]["sessions"][0]["id"] == session_id

        detail = await main.admin_get_game_session(
            "admin",
            {"session_id": session_id},
        )
        assert detail["ok"] is True
        assert detail["detail"]["events"][0]["event_type"] == "player_joined"

        invalid = await main.admin_set_current_game_mode(
            "admin",
            {"mode": "production"},
        )
        assert invalid["ok"] is False

        invalid_filter = await main.admin_get_game_history(
            "admin",
            {"mode": "production"},
        )
        assert invalid_filter["ok"] is False

        monkeypatch.setattr(main, "require_admin", _deny_admin)
        denied = await main.admin_get_game_history("player")
        assert denied == {"ok": False, "error": "not_admin"}
        denied_mode = await main.admin_get_current_game_mode("player")
        assert denied_mode == {"ok": False, "error": "not_admin"}

    asyncio.run(run())


def test_game_history_api_pages_filtered_sessions_without_truncating_details(monkeypatch):
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    for index in range(56):
        if index:
            main.game_journal.rotate_after_reset({"znatoki": 0, "tv": 0})
        main.game_journal.set_current_mode(MODE_REGULAR if index < 51 else MODE_DEBUG)
        main.game_journal.record_event("note", f"Запись {index}", {})
    expected = main.game_journal.list_sessions(limit=200, mode=MODE_REGULAR)

    async def run():
        first = await main.admin_get_game_history("admin", {"limit": 1000})
        second = await main.admin_get_game_history("admin", {"page": 2})
        assert first["ok"] is second["ok"] is True
        assert len(first["history"]["sessions"]) == 50
        assert second["history"]["sessions"] == expected[50:]
        assert first["history"]["sessions"] + second["history"]["sessions"] == expected
        assert second["history"]["pagination"] == {
            "page": 2, "page_size": 50, "total": 51, "total_pages": 2,
        }
        detail = await main.admin_get_game_session("admin", {"session_id": expected[-1]["id"]})
        assert detail["ok"] is True
        assert detail["detail"]["events"][0]["event_type"] == "note"
        debug = await main.admin_get_game_history("admin", {"mode": "debug", "page": 2})
        assert debug["history"]["pagination"] == {
            "page": 1, "page_size": 50, "total": 5, "total_pages": 1,
        }
        all_games = await main.admin_get_game_history("admin", {"mode": "all", "page": 2})
        assert len(all_games["history"]["sessions"]) == 6
        assert all_games["history"]["pagination"]["total"] == 56

        invalid = await main.admin_get_game_history("admin", {"page": -1})
        assert invalid["ok"] is False
        monkeypatch.setattr(main, "require_admin", _deny_admin)
        denied = await main.admin_get_game_history("player", {"page": 2})
        assert denied == {"ok": False, "error": "not_admin"}

    asyncio.run(run())


def test_live_ops_reset_to_intro_stops_audio_and_waits_for_manual_music(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_POST_ROUND)
    state["game"]["score"] = {"znatoki": 5, "tv": 4}
    state["game"]["used_questions"] = [1, 3, 5]
    state["game"]["round"] = {"kind": "normal", "sector": 5}
    media_tokens = {"old": {"expires_at": 999.0}}
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "media_tokens", media_tokens)
    monkeypatch.setattr(main, "_now_ms", lambda: 50_000)
    monkeypatch.setattr(
        main,
        "players_list",
        [_authorized_admin(monkeypatch, fake_sio)],
    )
    main.game_journal.set_current_mode(MODE_REGULAR)

    response = asyncio.run(main.admin_reset_to_intro("admin"))

    assert response == {"ok": True}
    assert state["game"]["phase"] == PHASE_INTRO
    assert state["game"]["score"] == {"znatoki": 0, "tv": 0}
    assert state["game"]["used_questions"] == []
    assert state["presentation"]["intro"]["slide_index"] == 0
    assert state["presentation"]["intro"]["started_at_ms"] is None
    assert media_tokens == {}
    event_names = [event for event, _data, _kwargs in fake_sio.events]
    stop_index = event_names.index("stop_sound")
    state_index = next(
        index
        for index, (event, data, _kwargs) in enumerate(fake_sio.events)
        if event == "state_update" and data["phase"] == PHASE_INTRO
    )
    assert stop_index < state_index
    assert any(
        event == "admin_game_mode_update"
        and data == {"mode": MODE_DEBUG}
        and kwargs == {"to": "admin"}
        for event, data, kwargs in fake_sio.events
    )
    assert not any(
        event == "play_sound" and data == {"sound": "intro"}
        for event, data, _kwargs in fake_sio.events
    )
    assert any(
        event == "admin_question" and data is None
        for event, data, _kwargs in fake_sio.events
    )


def test_end_meeting_revokes_every_session_and_persists_unfinished_score(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(
        phase=PHASE_DISCUSSION,
        question_types=["normal"] * 13,
    )
    state["game"]["score"] = {"znatoki": 3, "tv": 2}
    state["game"]["award"]["mode"] = "none"
    state["game"]["award"]["locked"] = True
    state["game"]["round"] = {"kind": "normal", "sector": 2}
    state["wheel"].update(
        {"target_angle": 42.0, "playing_sector": 2, "is_spinning": True, "spin_id": 7}
    )
    state["timer"].update(
        {
            "discussion_deadline_ms": 90_000,
            "segment": "base",
            "started_at_ms": 30_000,
            "generation": 4,
        }
    )
    state["presentation"]["shared_media"] = {
        "type": "audio",
        "media_id": "media-token",
        "media_ref": "question:audio",
        "section": "question",
        "name": "audio.mp3",
        "playback_state": "playing",
        "position_ms": 0,
        "started_at_ms": 30_000,
        "playback_generation": 2,
        "has_next": False,
    }
    admin = _authorized_admin(monkeypatch, fake_sio)
    player = {
        "sid": "player",
        "name": "Иван",
        "role": "player",
        "token": "player-token",
        "group_id": "group-1",
        "participants": [_respondent()],
        "online": True,
        "pending": False,
    }
    fake_sio.sessions.update(
        {
            "player": {"role": "player", "player_group_id": "group-1"},
            "history": {
                "role": "admin",
                "admin_token": admin["token"],
                "client_kind": main.HISTORY_CLIENT_KIND,
            },
        }
    )
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "players_list", [admin, player])
    monkeypatch.setattr(main, "media_tokens", {"media-token": {"expires_at": 999.0}})
    monkeypatch.setattr(
        main,
        "personal_question_meeting_marks",
        {
            "first-memory": {
                "participant_id": "participant-1",
                "group_id": "group-1",
                "name": "Иван",
            }
        },
    )
    main.game_journal.mark_started()

    response = asyncio.run(main.admin_end_meeting("admin"))

    assert response == {"ok": True}
    assert state["game"]["phase"] == PHASE_LOGIN
    assert state["wheel"]["is_spinning"] is False
    assert state["timer"]["discussion_deadline_ms"] is None
    assert state["presentation"]["shared_media"] is None
    assert state["game"]["award"] == create_initial_app_state()["game"]["award"]
    assert main.media_tokens == {}
    assert main.personal_question_meeting_marks == {}
    assert main.players_list == []
    assert main.admin_tokens.validate(admin["token"]) is False
    history = main.game_journal.list_sessions()
    assert history[0]["status"] == STATUS_ENDED
    assert history[0]["score"] == {"znatoki": 3, "tv": 2}
    detail = main.game_journal.get_session(history[0]["id"])
    assert detail["events"][-1]["event_type"] == "meeting_ended"
    assert any(
        event == "state_update" and data["phase"] == PHASE_LOGIN
        for event, data, _kwargs in fake_sio.events
    )
    assert any(
        event == "session_ended" and kwargs == {}
        for event, _data, kwargs in fake_sio.events
    )
    assert any(event == "stop_sound" for event, _data, _kwargs in fake_sio.events)

    repeated = asyncio.run(main.admin_end_meeting("admin"))
    assert repeated == {"ok": False, "error": "not_admin"}
    assert len(main.game_journal.list_sessions()) == 1


def test_end_meeting_keeps_completed_history_status(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_GAME_OVER)
    state["game"]["score"] = {"znatoki": 6, "tv": 4}
    admin = _authorized_admin(monkeypatch, fake_sio)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "players_list", [admin])
    monkeypatch.setattr(main, "media_tokens", {})
    main.game_journal.mark_started()
    main.game_journal.complete_current(state["game"]["score"])

    response = asyncio.run(main.admin_end_meeting("admin"))

    assert response == {"ok": True}
    session = main.game_journal.list_sessions()[0]
    assert session["status"] == STATUS_COMPLETED
    assert session["score"] == {"znatoki": 6, "tv": 4}


def test_live_ops_cancel_spin_prevents_sleeping_handler_completion(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(
        phase=PHASE_PRE_ROUND,
        question_types=["normal"] * 13,
    )
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main, "players_list", [])
    monkeypatch.setattr(main, "media_tokens", {"old": {"expires_at": 999.0}})
    monkeypatch.setattr(main, "calculate_spin_result", lambda *_args: (10.0, 2))

    async def cancel_instead_of_wait(_duration):
        response = await main.admin_cancel_spin("admin")
        assert response == {"ok": True}

    monkeypatch.setattr(main.asyncio, "sleep", cancel_instead_of_wait)

    asyncio.run(main.admin_spin("admin"))

    assert state["game"]["phase"] == PHASE_PRE_ROUND
    assert state["game"]["used_questions"] == []
    assert state["wheel"]["is_spinning"] is False
    assert main.media_tokens == {}
    assert any(event == "stop_sound" for event, _, _ in fake_sio.events)


def test_live_ops_handlers_require_admin(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_PRE_ROUND)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _deny_admin)
    monkeypatch.setattr(main, "app_state", state)

    response = asyncio.run(
        main.admin_set_score("player", {"znatoki": 1, "tv": 0})
    )

    assert response == {"ok": False, "error": "not_admin"}
    assert state["game"]["score"] == {"znatoki": 0, "tv": 0}
    assert fake_sio.events == []


def test_volume_settings_update_independent_channels_and_sync_on_reconnect(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    _authorized_admin(monkeypatch, fake_sio)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "app_state", create_initial_app_state())

    async def run():
        await main.admin_volume("admin", {"volume": 0.05})
        await main.admin_media_volume("admin", {"volume": 0.8})
        await main.connect("reconnected", {})

    asyncio.run(run())

    settings = [
        (payload["volume"], payload["media_volume"], kwargs.get("to"))
        for event, payload, kwargs in fake_sio.events
        if event == "settings_update"
    ]
    assert settings == [
        (0.05, 1.0, None),
        (0.05, 0.8, None),
        (0.05, 0.8, "reconnected"),
    ]


@pytest.mark.parametrize("setting, handler", [
    ("volume", main.admin_volume),
    ("media_volume", main.admin_media_volume),
])
def test_volume_settings_validate_payload_and_require_admin(monkeypatch, setting, handler):
    fake_sio = FakeSio(yield_on_emit=False)
    _authorized_admin(monkeypatch, fake_sio)
    monkeypatch.setattr(main, "sio", fake_sio)

    async def run():
        await handler("player", {"volume": 0.4})
        await handler("admin")
        for payload in ({}, [], {"volume": None}, {"volume": True},
                        {"volume": "loud"}, {"volume": float("nan")},
                        {"volume": float("inf")}):
            await handler("admin", payload)
        assert main.global_settings[setting] == 1.0
        assert not fake_sio.events

        await handler("admin", {"volume": -0.5})
        await handler("admin", {"volume": 1.5})

    asyncio.run(run())

    assert [payload[setting] for _event, payload, _kwargs in fake_sio.events] == [0.0, 1.0]


def test_sound_fade_stops_shared_audio_and_preserves_channel_volumes(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["presentation"]["shared_media"] = {
        "type": "audio",
        "media_id": "audio-token",
        "media_ref": "audio-ref",
        "section": "question",
        "name": "melody.mp3",
        "playback_state": "playing",
        "position_ms": 0,
        "started_at_ms": 1_000,
    }
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main.time, "time", lambda: 1.0)

    async def update_media_gain_during_fade(_duration):
        await main.admin_media_volume("admin", {"volume": 0.4})

    monkeypatch.setattr(main.asyncio, "sleep", update_media_gain_during_fade)

    async def run():
        await main.admin_volume("admin", {"volume": 0.05})
        return await main.admin_fade_sounds("admin")

    response = asyncio.run(run())

    assert response == {"ok": True, "completed": True}
    assert state["presentation"]["shared_media"]["playback_state"] == "stopped"
    assert state["presentation"]["shared_media"]["position_ms"] == 0
    assert main.global_settings["sound_control"]["mode"] == "stopped"
    settings = [
        data for event, data, _kwargs in fake_sio.events if event == "settings_update"
    ]
    assert [
        (payload["volume"], payload["media_volume"], payload["sound_control"]["mode"])
        for payload in settings
    ] == [
        (0.05, 1.0, "normal"),
        (0.05, 1.0, "fading"),
        (0.05, 0.4, "fading"),
        (0.05, 0.4, "stopped"),
    ]
    assert sum(event == "stop_sound" for event, _, _ in fake_sio.events) == 1
    assert any("Затухание звука" in entry for entry in state["logs"])


def test_later_effect_supersedes_sleeping_fade_completion(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_PRE_ROUND)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)

    async def play_effect_instead_of_wait(_duration):
        await main.admin_sound("admin", {"sound": "gong1"})

    monkeypatch.setattr(main.asyncio, "sleep", play_effect_instead_of_wait)

    response = asyncio.run(main.admin_fade_sounds("admin"))

    assert response == {"ok": True, "completed": False}
    assert main.global_settings["sound_control"]["mode"] == "normal"
    assert any(event == "play_sound" for event, _, _ in fake_sio.events)
    assert not any(event == "stop_sound" for event, _, _ in fake_sio.events)


def test_explicit_media_stop_supersedes_fade_when_media_is_already_stopped(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["presentation"]["shared_media"] = {
        "type": "audio",
        "media_id": "audio-token",
        "media_ref": "audio-ref",
        "section": "question",
        "name": "melody.mp3",
        "playback_state": "stopped",
        "position_ms": 0,
        "started_at_ms": None,
    }
    generation = begin_fade(main.global_settings["sound_control"], now_ms=1_000)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(
        main,
        "_get_current_shared_media_token_info",
        lambda: {"name": "melody.mp3"},
    )

    asyncio.run(main.admin_stop_media("admin"))

    assert main.global_settings["sound_control"]["mode"] == "normal"
    assert main.complete_fade(
        main.global_settings["sound_control"],
        generation=generation,
    ) is False
    settings = [
        data for event, data, _kwargs in fake_sio.events if event == "settings_update"
    ]
    assert settings[-1]["sound_control"]["mode"] == "normal"


def test_later_silence_supersedes_fade_without_duplicate_stop(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_PRE_ROUND)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)

    async def silence_instead_of_wait(_duration):
        await main.admin_stop_sounds("admin")

    monkeypatch.setattr(main.asyncio, "sleep", silence_instead_of_wait)

    response = asyncio.run(main.admin_fade_sounds("admin"))

    assert response == {"ok": True, "completed": False}
    assert main.global_settings["sound_control"]["mode"] == "stopped"
    assert sum(event == "stop_sound" for event, _, _ in fake_sio.events) == 1


def test_later_spin_supersedes_fade_and_keeps_wheel_sound_enabled(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(
        phase=PHASE_PRE_ROUND,
        question_types=["normal"] * 13,
    )
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _allow_admin)
    monkeypatch.setattr(main, "app_state", state)

    async def start_spin_instead_of_wait(_duration):
        effects = main.transition_start_spin(
            state,
            raw_angle=20.0,
            raw_sector=2,
            duration=5.0,
            now_ms=1_000,
        )
        await main._apply_transition_effects(effects)

    monkeypatch.setattr(main.asyncio, "sleep", start_spin_instead_of_wait)

    response = asyncio.run(main.admin_fade_sounds("admin"))

    assert response == {"ok": True, "completed": False}
    assert state["wheel"]["is_spinning"] is True
    assert main.global_settings["sound_control"]["mode"] == "normal"
    assert not any(event == "stop_sound" for event, _, _ in fake_sio.events)


def test_connect_receives_current_fade_snapshot_before_game_state(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    state = create_initial_app_state(phase=PHASE_PRE_ROUND)
    begin_fade(main.global_settings["sound_control"], now_ms=1_000)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "app_state", state)
    monkeypatch.setattr(main.time, "time", lambda: 2.5)

    asyncio.run(main.connect("player", {}))

    assert [event for event, _, _ in fake_sio.events[:3]] == [
        "settings_update",
        "state_update",
        "role_update",
    ]
    sound_control = fake_sio.events[0][1]["sound_control"]
    assert sound_control["mode"] == "fading"
    assert sound_control["server_now_ms"] == 2_500


def test_sound_fade_requires_admin(monkeypatch):
    fake_sio = FakeSio(yield_on_emit=False)
    monkeypatch.setattr(main, "sio", fake_sio)
    monkeypatch.setattr(main, "require_admin", _deny_admin)

    response = asyncio.run(main.admin_fade_sounds("player"))

    assert response == {"ok": False, "error": "not_admin"}
    assert main.global_settings["sound_control"] == create_sound_control_state()
    assert fake_sio.events == []
