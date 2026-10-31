from datetime import datetime, timedelta, timezone
import sqlite3

import pytest

from game_journal import (
    MODE_DEBUG,
    MODE_REGULAR,
    STATUS_COMPLETED,
    STATUS_ENDED,
    STATUS_INTERRUPTED,
    STATUS_RESET,
    GameJournal,
    JournalError,
)


class Clock:
    def __init__(self):
        self.value = datetime(2026, 8, 9, 12, 0, tzinfo=timezone.utc)

    def __call__(self):
        current = self.value
        self.value += timedelta(seconds=1)
        return current


def _journal(tmp_path, *, mode=MODE_DEBUG, id_factory=None):
    journal = GameJournal(
        tmp_path / "journal.sqlite3",
        default_mode=mode,
        clock=Clock(),
        id_factory=id_factory or (lambda: "session-1"),
    )
    journal.initialize()
    journal.configure_pack(
        fingerprint="pack-fingerprint",
        name="sample_questions",
        path=tmp_path / "pack",
    )
    return journal


@pytest.fixture
def journal_factory(tmp_path):
    journals = []

    def create(*, mode=MODE_DEBUG, id_factory=None):
        journal = _journal(tmp_path, mode=mode, id_factory=id_factory)
        journals.append(journal)
        return journal

    yield create

    for journal in reversed(journals):
        journal.close()


def _opened(question_id, *, title, sector, part_index=None):
    return {
        "question_id": question_id,
        "title": title,
        "author": "Автор",
        "sector": sector,
        "kind": "blitz" if part_index is not None else "normal",
        "part_index": part_index,
    }


def test_journal_persists_ordered_full_log_and_part_level_questions(journal_factory):
    journal = journal_factory()
    journal.record_event("player_joined", "Игрок присоединился", {"name": "Иван"})
    journal.mark_started()
    journal.record_event(
        "question_opened",
        "Открыта часть 1",
        _opened("part-1", title="Первый вопрос", sector=4, part_index=0),
    )
    journal.record_event(
        "question_opened",
        "Открыта часть 1 повторно",
        _opened("part-1", title="Первый вопрос", sector=4, part_index=0),
    )
    journal.record_event(
        "question_opened",
        "Открыта часть 2",
        _opened("part-2", title="Второй вопрос", sector=4, part_index=1),
    )
    journal.record_event("answer_scored", "Очко знатокам", {"winner": "znatoki"})
    journal.complete_current({"znatoki": 6, "tv": 3})

    snapshot = journal.snapshot()
    assert snapshot["current_mode"] == MODE_DEBUG
    assert snapshot["sessions"][0]["status"] == STATUS_COMPLETED
    assert snapshot["sessions"][0]["score"] == {"znatoki": 6, "tv": 3}
    assert snapshot["sessions"][0]["opened_questions"] == 2

    detail = journal.get_session("session-1")
    assert [event["sequence_number"] for event in detail["events"]] == [1, 2, 3, 4, 5]
    assert [item["question_id"] for item in detail["opened_questions"]] == [
        "part-1",
        "part-2",
    ]
    assert detail["opened_questions"][0]["open_count"] == 2
    assert snapshot["used_questions"] == []


def test_session_detail_links_structured_respondent_to_exact_question_part(journal_factory):
    journal = journal_factory()
    journal.record_event(
        "question_opened",
        "Открыта часть 2",
        _opened("part-2", title="Второй вопрос", sector=4, part_index=1),
    )
    journal.record_event(
        "respondent_selected",
        "Отвечает: Мария",
        {
            "question_id": "part-2",
            "participant_id": "participant-2",
            "group_id": "group-1",
            "name": "Мария",
        },
    )

    detail = journal.get_session("session-1")

    assert detail["opened_questions"][0]["respondent"] == {
        "participant_id": "participant-2",
        "group_id": "group-1",
        "name": "Мария",
    }
    assert detail["events"][1]["payload"]["participant_id"] == "participant-2"


def test_regular_mode_is_the_only_question_history_filter(journal_factory):
    ids = iter(("debug-session", "regular-session"))
    journal = journal_factory(id_factory=lambda: next(ids))
    journal.mark_started()
    journal.record_event(
        "question_opened",
        "Отладочный вопрос",
        _opened("debug-question", title="Отладочный", sector=1),
    )
    journal.rotate_after_reset({"znatoki": 0, "tv": 0})
    journal.set_current_mode(MODE_REGULAR)
    assert journal.current_mode() == MODE_REGULAR
    journal.record_event(
        "question_opened",
        "Обычный вопрос",
        _opened("regular-question", title="Настоящий", sector=2),
    )

    assert [item["id"] for item in journal.list_sessions(mode=MODE_REGULAR)] == [
        "regular-session"
    ]
    assert [item["id"] for item in journal.list_sessions(mode=MODE_DEBUG)] == [
        "debug-session"
    ]
    debug_snapshot = journal.snapshot(mode=MODE_DEBUG)
    assert debug_snapshot["current_session"]["id"] == "regular-session"
    assert [item["id"] for item in debug_snapshot["sessions"]] == [
        "debug-session"
    ]

    assert [item["question_id"] for item in journal.used_questions()] == [
        "regular-question"
    ]

    journal.set_session_mode("debug-session", MODE_REGULAR)
    assert {item["question_id"] for item in journal.used_questions()} == {
        "debug-question",
        "regular-question",
    }
    journal.set_session_mode("regular-session", MODE_DEBUG)
    assert journal.current_mode() == MODE_DEBUG
    assert [item["question_id"] for item in journal.used_questions()] == [
        "debug-question"
    ]


def test_personal_question_history_uses_only_net_regular_session_marks(journal_factory):
    ids = iter(("old-regular", "current-regular", "debug-session"))
    journal = journal_factory(id_factory=lambda: next(ids))
    journal.set_current_mode(MODE_REGULAR)
    journal.record_event(
        "personal_question_asked",
        "Задан Марии",
        {
            "question_id": "old-question",
            "text": "Old?",
            "participant_id": "participant-old",
            "group_id": "group-old",
            "name": "Мария",
        },
    )
    journal.rotate_after_reset({"znatoki": 0, "tv": 0})
    journal.set_current_mode(MODE_REGULAR)
    journal.record_event(
        "personal_question_asked",
        "Ошибочная отметка",
        {
            "question_id": "temporary-question",
            "text": "Temporary?",
            "participant_id": "participant-1",
            "group_id": "group-1",
            "name": "Иван",
        },
    )
    journal.record_event(
        "personal_question_unasked",
        "Отметка отменена",
        {
            "question_id": "temporary-question",
            "text": "Temporary?",
            "participant_id": "participant-1",
            "group_id": "group-1",
            "name": "Иван",
        },
    )
    # An unmark in a later session cannot erase the old regular fact.
    journal.record_event(
        "personal_question_unasked",
        "Старая отметка не затронута",
        {
            "question_id": "old-question",
            "text": "Old?",
            "participant_id": "participant-old",
            "group_id": "group-old",
            "name": "Мария",
        },
    )
    journal.rotate_after_reset({"znatoki": 0, "tv": 0})
    journal.set_current_mode(MODE_DEBUG)
    journal.record_event(
        "personal_question_asked",
        "Отладочный вопрос",
        {
            "question_id": "debug-question",
            "text": "Debug?",
            "participant_id": "participant-debug",
            "group_id": "group-debug",
            "name": "Пётр",
        },
    )

    history = journal.personal_question_history()

    assert [item["question_id"] for item in history] == ["old-question"]
    assert history[0]["name"] == "Мария"
    assert history[0]["ask_count"] == 1
    assert journal.snapshot()["personal_questions"] == history


def test_personal_history_follows_editable_session_mode(journal_factory):
    journal = journal_factory()
    journal.record_event(
        "personal_question_asked",
        "Вопрос",
        {
            "question_id": "question-1",
            "text": "Question?",
            "participant_id": "participant-1",
            "group_id": "group-1",
            "name": "Иван",
        },
    )
    session_id = journal.list_sessions()[0]["id"]
    assert journal.personal_question_history() == []

    journal.set_session_mode(session_id, MODE_REGULAR)
    assert [item["question_id"] for item in journal.personal_question_history()] == [
        "question-1"
    ]

    journal.set_session_mode(session_id, MODE_DEBUG)
    assert journal.personal_question_history() == []


def test_regular_personal_question_history_survives_process_restart(tmp_path):
    journal = _journal(tmp_path, mode=MODE_REGULAR)
    journal.record_event(
        "personal_question_asked",
        "Вопрос задан",
        {
            "question_id": "persistent-question",
            "text": "Persistent?",
            "participant_id": "participant-1",
            "group_id": "group-1",
            "name": "Мария",
        },
    )
    journal.close()

    restarted = _journal(tmp_path, mode=MODE_DEBUG)
    restarted.recover_interrupted_sessions()
    try:
        history = restarted.personal_question_history()
        assert [item["question_id"] for item in history] == [
            "persistent-question"
        ]
        assert history[0]["name"] == "Мария"
    finally:
        restarted.close()


def test_session_mode_filter_is_applied_before_limit(journal_factory):
    ids = iter(("regular-session", "newer-debug-session"))
    journal = journal_factory(id_factory=lambda: next(ids))
    journal.set_current_mode(MODE_REGULAR)
    journal.mark_started()
    journal.rotate_after_reset({"znatoki": 0, "tv": 0})

    assert [
        item["id"] for item in journal.list_sessions(limit=1, mode=MODE_REGULAR)
    ] == ["regular-session"]
    assert [
        item["id"] for item in journal.list_sessions(limit=1, mode=MODE_DEBUG)
    ] == ["newer-debug-session"]
    assert [item["id"] for item in journal.list_sessions(limit=1)] == [
        "newer-debug-session"
    ]


def test_history_pages_keep_stable_order_full_details_and_global_questions(journal_factory):
    ids = iter(f"session-{index:03d}" for index in range(56))
    journal = journal_factory(id_factory=lambda: next(ids))
    # Identical timestamps exercise the deterministic id tie-breaker.
    journal._clock = lambda: datetime(2026, 10, 31, tzinfo=timezone.utc)
    for index in range(56):
        if index:
            journal.rotate_after_reset({"znatoki": 0, "tv": 0})
        journal.set_current_mode(MODE_REGULAR if index < 51 else MODE_DEBUG)
        journal.record_event("player_joined", "Игрок присоединился", {})
        if index == 0:
            journal.record_event(
                "question_opened", "Открыт вопрос",
                _opened("old-question", title="Старый вопрос", sector=1),
            )
            journal.record_event(
                "personal_question_asked", "Задан личный вопрос",
                {"question_id": "old-personal", "text": "Вопрос", "name": "Мария"},
            )
            for _ in range(60):
                journal.record_event("note", "Запись журнала", {})

    first = journal.snapshot(mode=MODE_REGULAR)
    second = journal.snapshot(mode=MODE_REGULAR, page=2)
    assert first["pagination"] == {
        "page": 1, "page_size": 50, "total": 51, "total_pages": 2,
    }
    assert [session["id"] for session in first["sessions"]] == [
        f"session-{index:03d}" for index in range(50, 0, -1)
    ]
    assert [session["id"] for session in second["sessions"]] == ["session-000"]
    for snapshot in (first, second):
        assert snapshot["current_session"]["id"] == "session-055"
        assert snapshot["current_mode"] == MODE_DEBUG
        assert [question["question_id"] for question in snapshot["used_questions"]] == [
            "old-question"
        ]
        assert [question["question_id"] for question in snapshot["personal_questions"]] == [
            "old-personal"
        ]
    detail = journal.get_session("session-000")
    assert len(detail["events"]) == 63
    assert [event["sequence_number"] for event in detail["events"]] == list(range(1, 64))
    assert journal.snapshot(mode=MODE_DEBUG)["pagination"]["total"] == 5
    assert journal.snapshot()["pagination"]["total"] == 56

    journal.set_session_mode("session-000", MODE_DEBUG)
    corrected = journal.snapshot(mode=MODE_REGULAR, page=2)
    assert corrected["pagination"] == {
        "page": 1, "page_size": 50, "total": 50, "total_pages": 1,
    }
    assert len(corrected["sessions"]) == 50
    assert corrected["used_questions"] == []
    assert corrected["personal_questions"] == []


def test_history_empty_filter_and_large_page_are_clamped(journal_factory):
    journal = journal_factory()
    journal.mark_started()
    snapshot = journal.snapshot(mode=MODE_REGULAR, page=10**100)
    assert snapshot["sessions"] == []
    assert snapshot["pagination"] == {
        "page": 1, "page_size": 50, "total": 0, "total_pages": 1,
    }
    assert snapshot["current_session"]["id"] == "session-1"
    assert journal.snapshot(page=10**100)["pagination"]["page"] == 1


@pytest.mark.parametrize("page", [None, 0, -1, True, 1.5, "2", [], {}])
def test_history_rejects_invalid_page(journal_factory, page):
    with pytest.raises(JournalError, match="Session page"):
        journal_factory().snapshot(page=page)


def test_reset_rotates_session_and_restart_marks_open_session_interrupted(journal_factory):
    ids = iter(("session-before-reset", "session-after-reset"))
    journal = journal_factory(id_factory=lambda: next(ids))
    journal.mark_started()
    journal.record_event("spin_started", "Вращение", {})
    new_session_id = journal.rotate_after_reset({"znatoki": 2, "tv": 1})

    assert new_session_id == "session-after-reset"
    sessions = {item["id"]: item for item in journal.list_sessions()}
    assert sessions["session-before-reset"]["status"] == STATUS_RESET
    assert sessions["session-before-reset"]["score"] == {"znatoki": 2, "tv": 1}
    assert sessions["session-after-reset"]["mode"] == MODE_DEBUG

    journal.close()
    restarted = journal_factory()
    assert restarted.recover_interrupted_sessions() == 1
    sessions = {item["id"]: item for item in restarted.list_sessions()}
    assert sessions["session-after-reset"]["status"] == STATUS_INTERRUPTED


def test_end_current_preserves_completed_status_and_ends_unfinished_session(journal_factory):
    ids = iter(("unfinished", "completed"))
    journal = journal_factory(id_factory=lambda: next(ids))
    journal.mark_started()
    journal.end_current({"znatoki": 3, "tv": 2})

    journal.mark_started()
    journal.complete_current({"znatoki": 6, "tv": 4})
    journal.end_current({"znatoki": 6, "tv": 4})

    sessions = {item["id"]: item for item in journal.list_sessions()}
    assert sessions["unfinished"]["status"] == STATUS_ENDED
    assert sessions["unfinished"]["score"] == {"znatoki": 3, "tv": 2}
    assert sessions["completed"]["status"] == STATUS_COMPLETED
    assert sessions["completed"]["score"] == {"znatoki": 6, "tv": 4}
    assert journal.snapshot()["current_session"] is None


def test_schema_v1_migrates_status_check_without_losing_events(tmp_path):
    database_path = tmp_path / "legacy-v1.sqlite3"
    connection = sqlite3.connect(database_path)
    connection.executescript(
        """
        CREATE TABLE game_sessions (
            id TEXT PRIMARY KEY,
            mode TEXT NOT NULL CHECK (mode IN ('regular', 'debug')),
            status TEXT NOT NULL CHECK (
                status IN ('lobby', 'active', 'completed', 'reset', 'interrupted')
            ),
            created_at TEXT NOT NULL,
            started_at TEXT,
            ended_at TEXT,
            pack_fingerprint TEXT NOT NULL,
            pack_name TEXT NOT NULL,
            pack_path TEXT NOT NULL,
            score_znatoki INTEGER,
            score_tv INTEGER
        );
        CREATE TABLE game_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL REFERENCES game_sessions(id),
            sequence_number INTEGER NOT NULL,
            occurred_at TEXT NOT NULL,
            event_type TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            display_message TEXT NOT NULL,
            UNIQUE(session_id, sequence_number)
        );
        CREATE INDEX game_events_session_order
            ON game_events(session_id, sequence_number);
        CREATE INDEX game_events_type ON game_events(event_type);
        INSERT INTO game_sessions (
            id, mode, status, created_at, pack_fingerprint, pack_name, pack_path
        ) VALUES ('legacy', 'regular', 'active', '2026-08-14', 'fp', 'pack', '/pack');
        INSERT INTO game_events (
            session_id, sequence_number, occurred_at,
            event_type, payload_json, display_message
        ) VALUES ('legacy', 1, '2026-08-14', 'spin_started', '{}', 'Вращение');
        PRAGMA user_version = 1;
        """
    )
    connection.commit()
    connection.close()

    journal = GameJournal(database_path, default_mode=MODE_REGULAR, clock=Clock())
    journal.initialize()
    journal.configure_pack(fingerprint="fp", name="pack", path=tmp_path / "pack")
    journal._current_session_id = "legacy"
    journal.end_current({"znatoki": 2, "tv": 1})

    detail = journal.get_session("legacy")
    assert detail["session"]["status"] == STATUS_ENDED
    assert detail["session"]["score"] == {"znatoki": 2, "tv": 1}
    assert [event["event_type"] for event in detail["events"]] == ["spin_started"]
    assert journal._db().execute("PRAGMA user_version").fetchone()[0] == 2
    assert journal._db().execute("PRAGMA foreign_key_check").fetchall() == []
    journal.close()
