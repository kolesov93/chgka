import pytest

from award_voting import (
    AwardVotingError,
    admin_award_snapshot,
    finalize_award_voting,
    record_award_vote,
    register_eligible_participant,
    register_tv_question,
    set_award_mode,
    start_award_voting,
)
from state import (
    PHASE_GAME_OVER,
    PHASE_INTRO,
    PHASE_TEAM_ANSWER,
    create_initial_app_state,
    public_game_state,
)
from transitions import transition_end_round, transition_score, transition_start_game


PARTICIPANTS = [
    {"participant_id": "p1", "group_id": "g1", "name": "Анна"},
    {"participant_id": "p2", "group_id": "g1", "name": "Борис"},
    {"participant_id": "p3", "group_id": "g2", "name": "Вера"},
]


def _completed_state(winner="znatoki"):
    state = create_initial_app_state()
    transition_start_game(state, award_participants=PARTICIPANTS)
    state["game"]["phase"] = PHASE_GAME_OVER
    state["game"]["award"]["game_winner"] = winner
    return state


def test_award_mode_defaults_to_best_and_locks_after_start():
    state = create_initial_app_state()

    events = set_award_mode(state, "none")
    assert state["game"]["award"]["mode"] == "none"
    assert events[0].event_type == "award_mode_changed"

    started = transition_start_game(state, award_participants=PARTICIPANTS)
    assert state["game"]["phase"] == PHASE_INTRO
    assert state["game"]["award"]["locked"] is True
    assert state["game"]["award"]["eligible_participants"] == PARTICIPANTS
    assert started.events[0].payload["award_mode"] == "none"

    with pytest.raises(AwardVotingError) as exc_info:
        set_award_mode(state, "best")
    assert exc_info.value.code == "award_mode_locked"


def test_experts_candidates_include_later_admitted_and_removed_participant_snapshots():
    state = _completed_state("znatoki")
    register_eligible_participant(
        state,
        {"participant_id": "p4", "group_id": "g3", "name": "Глеб"},
    )

    events = start_award_voting(state)

    assert events[0].event_type == "award_voting_started"
    assert [candidate["title"] for candidate in state["game"]["award"]["candidates"]] == [
        "Анна",
        "Борис",
        "Вера",
        "Глеб",
    ]


def test_duplicate_participant_names_are_disambiguated_by_connection():
    state = _completed_state("znatoki")
    register_eligible_participant(
        state,
        {"participant_id": "p4", "group_id": "g3", "name": "Анна"},
    )

    start_award_voting(state)
    admin = admin_award_snapshot(state)

    assert [voter["label"] for voter in admin["voters"]] == [
        "Анна · подключение 1",
        "Борис",
        "Вера",
        "Анна · подключение 3",
    ]
    assert [candidate["title"] for candidate in admin["candidates"]][::3] == [
        "Анна · подключение 1",
        "Анна · подключение 3",
    ]


def test_viewers_candidates_are_exact_lost_questions_and_blitz_parts():
    state = _completed_state("tv")
    register_tv_question(
        state,
        {
            "question_id": "normal-1",
            "title": "Обычный вопрос",
            "author": "Автор Один",
            "sector": 1,
            "kind": "normal",
            "part_index": None,
        },
    )
    register_tv_question(
        state,
        {
            "question_id": "blitz-2",
            "title": "Вторая часть блица",
            "author": "Автор Два",
            "sector": 4,
            "kind": "blitz",
            "part_index": 1,
        },
    )

    start_award_voting(state)

    candidates = state["game"]["award"]["candidates"]
    assert [candidate["question_id"] for candidate in candidates] == ["normal-1", "blitz-2"]
    assert candidates[1]["part_index"] == 1
    assert candidates[1]["title"] == "Вторая часть блица"


def test_scoring_and_normal_round_end_feed_the_real_viewers_voting_flow():
    state = create_initial_app_state(phase=PHASE_TEAM_ANSWER)
    state["game"]["score"] = {"znatoki": 2, "tv": 5}
    state["game"]["award"].update(
        {
            "locked": True,
            "eligible_participants": PARTICIPANTS,
        }
    )
    state["game"]["round"] = {
        "kind": "superblitz",
        "sector": 7,
        "part_index": 1,
        "respondent": {
            "participant_id": "p1",
            "group_id": "g1",
            "name": "Анна",
        },
    }
    candidate = {
        "question_id": "superblitz-part-2",
        "title": "Вторая часть суперблица",
        "author": "Автор",
        "sector": 7,
        "kind": "superblitz",
        "part_index": 1,
    }

    transition_score(
        state,
        winner="tv",
        correct_sound="yes1",
        incorrect_sound="no1",
        tv_award_candidate=candidate,
    )
    completed = transition_end_round(state, gong_sound="gong1")

    assert state["game"]["phase"] == PHASE_GAME_OVER
    assert state["game"]["award"]["game_winner"] == "tv"
    assert state["game"]["award"]["tv_questions"] == [candidate]
    assert completed.events[0].event_type == "game_completed"
    start_award_voting(state)
    assert state["game"]["award"]["candidates"][0]["question_id"] == "superblitz-part-2"


def test_votes_can_change_self_vote_is_rejected_and_private_snapshot_has_tally():
    state = _completed_state("znatoki")
    start_award_voting(state)
    anna, boris, vera = state["game"]["award"]["candidates"]

    with pytest.raises(AwardVotingError) as exc_info:
        record_award_vote(state, voter_id="p1", candidate_id=anna["candidate_id"])
    assert exc_info.value.code == "award_self_vote"

    first = record_award_vote(state, voter_id="p1", candidate_id=boris["candidate_id"])
    repeated = record_award_vote(state, voter_id="p1", candidate_id=boris["candidate_id"])
    changed = record_award_vote(state, voter_id="p1", candidate_id=vera["candidate_id"])
    assert first[0].event_type == "award_vote_recorded"
    assert repeated == ()
    assert changed[0].event_type == "award_vote_changed"

    admin = admin_award_snapshot(state)
    assert admin["votes"] == {"p1": vera["candidate_id"]}
    assert admin["tally"][boris["candidate_id"]] == 0
    assert admin["tally"][vera["candidate_id"]] == 1

    public = public_game_state(state)["award"]
    assert "votes" not in public
    assert "tally" not in public


def test_host_must_break_a_tie_among_leaders_and_can_finish_without_every_vote():
    state = _completed_state("znatoki")
    start_award_voting(state)
    anna, boris, vera = state["game"]["award"]["candidates"]
    record_award_vote(state, voter_id="p1", candidate_id=boris["candidate_id"])
    record_award_vote(state, voter_id="p2", candidate_id=anna["candidate_id"])

    with pytest.raises(AwardVotingError) as exc_info:
        finalize_award_voting(state)
    assert exc_info.value.code == "award_tie_requires_winner"
    with pytest.raises(AwardVotingError) as exc_info:
        finalize_award_voting(state, winner_candidate_id=vera["candidate_id"])
    assert exc_info.value.code == "award_tie_requires_winner"

    events = finalize_award_voting(state, winner_candidate_id=anna["candidate_id"])
    assert state["game"]["award"]["status"] == "finalized"
    assert state["game"]["award"]["winner"] == anna
    assert events[0].payload["tie_broken"] is True
    assert events[0].payload["votes_recorded"] == 2
    assert events[0].payload["voters_total"] == 3


def test_voting_requires_enabled_mode_game_over_winner_and_candidates():
    state = create_initial_app_state()
    with pytest.raises(AwardVotingError) as exc_info:
        start_award_voting(state)
    assert exc_info.value.code == "award_bad_phase"

    state["game"]["phase"] = PHASE_GAME_OVER
    with pytest.raises(AwardVotingError) as exc_info:
        start_award_voting(state)
    assert exc_info.value.code == "award_no_winner"

    state["game"]["award"]["game_winner"] = "tv"
    with pytest.raises(AwardVotingError) as exc_info:
        start_award_voting(state)
    assert exc_info.value.code == "award_no_candidates"

    state["game"]["award"]["mode"] = "none"
    with pytest.raises(AwardVotingError) as exc_info:
        start_award_voting(state)
    assert exc_info.value.code == "award_disabled"
