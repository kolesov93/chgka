"""Synchronous rules for host-recorded post-game award voting."""

from __future__ import annotations

from collections import Counter
from copy import deepcopy
from typing import Iterable, Mapping

from game_events import GameEvent, game_event
from state import AppState, PHASE_GAME_OVER, PHASE_LOGIN


AWARD_MODE_BEST = "best"
AWARD_MODE_NONE = "none"
AWARD_MODES = (AWARD_MODE_BEST, AWARD_MODE_NONE)


class AwardVotingError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _non_empty_string(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _participant_snapshot(value: Mapping[str, object]) -> dict[str, str]:
    participant_id = value.get("participant_id", value.get("id"))
    group_id = value.get("group_id")
    name = value.get("name")
    if not all(_non_empty_string(item) for item in (participant_id, group_id, name)):
        raise AwardVotingError("invalid_participant", "Некорректный участник голосования")
    return {
        "participant_id": str(participant_id),
        "group_id": str(group_id),
        "name": str(name).strip(),
    }


def set_award_mode(state: AppState, mode: object) -> tuple[GameEvent, ...]:
    award = state["game"]["award"]
    if state["game"]["phase"] != PHASE_LOGIN or award["locked"]:
        raise AwardVotingError(
            "award_mode_locked",
            "Режим голосования фиксируется после начала игры",
        )
    if mode not in AWARD_MODES:
        raise AwardVotingError("invalid_award_mode", "Некорректный режим голосования")
    normalized = str(mode)
    if award["mode"] == normalized:
        return ()
    award["mode"] = normalized
    label = "Лучший игрок/вопрос" if normalized == AWARD_MODE_BEST else "Без голосования"
    return (
        game_event(
            "award_mode_changed",
            f"Режим награды: {label}",
            award_mode=normalized,
        ),
    )


def register_eligible_participant(
    state: AppState,
    participant: Mapping[str, object],
) -> bool:
    snapshot = _participant_snapshot(participant)
    eligible = state["game"]["award"]["eligible_participants"]
    if any(item["participant_id"] == snapshot["participant_id"] for item in eligible):
        return False
    eligible.append(snapshot)
    return True


def lock_award_mode(
    state: AppState,
    participants: Iterable[Mapping[str, object]],
) -> None:
    award = state["game"]["award"]
    award["locked"] = True
    for participant in participants:
        register_eligible_participant(state, participant)


def register_tv_question(
    state: AppState,
    question: Mapping[str, object] | None,
) -> bool:
    if question is None:
        return False
    required = ("question_id", "title", "author", "sector", "kind")
    if not all(question.get(key) is not None for key in required):
        raise AwardVotingError(
            "invalid_award_question",
            "Не удалось определить вопрос для итогового голосования",
        )
    question_id = question.get("question_id")
    title = question.get("title")
    author = question.get("author")
    sector = question.get("sector")
    kind = question.get("kind")
    part_index = question.get("part_index")
    if (
        not _non_empty_string(question_id)
        or not _non_empty_string(title)
        or not _non_empty_string(author)
        or not isinstance(sector, int)
        or isinstance(sector, bool)
        or not 1 <= sector <= 13
        or kind not in ("normal", "blitz", "superblitz")
        or (
            kind in ("blitz", "superblitz")
            and (
                not isinstance(part_index, int)
                or isinstance(part_index, bool)
                or not 0 <= part_index <= 2
            )
        )
    ):
        raise AwardVotingError(
            "invalid_award_question",
            "Не удалось определить вопрос для итогового голосования",
        )
    snapshot = {
        "question_id": str(question_id),
        "title": str(title).strip(),
        "author": str(author).strip(),
        "sector": sector,
        "kind": kind,
        "part_index": part_index if kind in ("blitz", "superblitz") else None,
    }
    questions = state["game"]["award"]["tv_questions"]
    if any(item["question_id"] == snapshot["question_id"] for item in questions):
        return False
    questions.append(snapshot)
    return True


def mark_game_winner(state: AppState, winner: str) -> None:
    if winner not in ("znatoki", "tv"):
        raise AwardVotingError("invalid_game_winner", "Некорректный победитель игры")
    state["game"]["award"]["game_winner"] = winner


def _labeled_participants(participants: list[Mapping[str, object]]) -> list[dict[str, object]]:
    name_counts = Counter(str(participant["name"]) for participant in participants)
    group_numbers: dict[object, int] = {}
    for participant in participants:
        group_id = participant["group_id"]
        if group_id not in group_numbers:
            group_numbers[group_id] = len(group_numbers) + 1
    return [
        {
            **participant,
            "label": (
                participant["name"]
                if name_counts[str(participant["name"])] == 1
                else f"{participant['name']} · подключение {group_numbers[participant['group_id']]}"
            ),
        }
        for participant in participants
    ]


def _participant_candidate(participant: Mapping[str, object]) -> dict[str, object]:
    return {
        "candidate_id": f"participant:{participant['participant_id']}",
        "kind": "participant",
        "title": participant.get("label", participant["name"]),
        "author": None,
        "participant_id": participant["participant_id"],
        "group_id": participant["group_id"],
    }


def _question_candidate(question: Mapping[str, object]) -> dict[str, object]:
    return {
        "candidate_id": f"question:{question['question_id']}",
        "kind": "question",
        "title": question["title"],
        "author": question["author"],
        "question_id": question["question_id"],
        "sector": question["sector"],
        "question_kind": question["kind"],
        "part_index": question.get("part_index"),
    }


def start_award_voting(state: AppState) -> tuple[GameEvent, ...]:
    award = state["game"]["award"]
    if state["game"]["phase"] != PHASE_GAME_OVER:
        raise AwardVotingError(
            "award_bad_phase",
            "Голосование можно начать только после завершения игры",
        )
    if award["mode"] != AWARD_MODE_BEST:
        raise AwardVotingError("award_disabled", "Для этой игры голосование отключено")
    if award["status"] != "pending":
        raise AwardVotingError("award_already_started", "Голосование уже запущено")
    winner_side = award["game_winner"]
    voters = _labeled_participants(award["eligible_participants"])
    if winner_side == "znatoki":
        candidates = [
            _participant_candidate(participant)
            for participant in voters
        ]
        award_name = "лучшего игрока"
    elif winner_side == "tv":
        candidates = [
            _question_candidate(question)
            for question in award["tv_questions"]
        ]
        award_name = "лучшего вопроса"
    else:
        raise AwardVotingError(
            "award_no_winner",
            "Голосование доступно только после штатной победы одной из сторон",
        )
    if not candidates:
        raise AwardVotingError(
            "award_no_candidates",
            "Для голосования нет подходящих кандидатов",
        )
    award["candidates"] = candidates
    award["votes"] = {}
    award["winner"] = None
    award["status"] = "voting"
    return (
        game_event(
            "award_voting_started",
            f"Началось голосование за {award_name}",
            winner_side=winner_side,
            candidates=deepcopy(candidates),
            voters=deepcopy(voters),
        ),
    )


def record_award_vote(
    state: AppState,
    *,
    voter_id: object,
    candidate_id: object,
) -> tuple[GameEvent, ...]:
    award = state["game"]["award"]
    if state["game"]["phase"] != PHASE_GAME_OVER or award["status"] != "voting":
        raise AwardVotingError("award_not_voting", "Сейчас нет активного голосования")
    voter = next(
        (
            participant
            for participant in award["eligible_participants"]
            if participant["participant_id"] == voter_id
        ),
        None,
    )
    candidate = next(
        (
            item
            for item in award["candidates"]
            if item["candidate_id"] == candidate_id
        ),
        None,
    )
    if voter is None:
        raise AwardVotingError("invalid_award_voter", "Участник не может голосовать")
    if candidate is None:
        raise AwardVotingError("invalid_award_candidate", "Некорректный кандидат")
    if (
        candidate["kind"] == "participant"
        and candidate.get("participant_id") == voter["participant_id"]
    ):
        raise AwardVotingError("award_self_vote", "Нельзя голосовать за себя")

    previous_candidate_id = award["votes"].get(voter["participant_id"])
    if previous_candidate_id == candidate_id:
        return ()
    award["votes"][voter["participant_id"]] = str(candidate_id)
    changed = previous_candidate_id is not None
    message = (
        f"Изменение голоса: {voter['name']} → «{candidate['title']}»"
        if changed
        else f"Голос: {voter['name']} → «{candidate['title']}»"
    )
    return (
        game_event(
            "award_vote_changed" if changed else "award_vote_recorded",
            message,
            voter=deepcopy(voter),
            candidate=deepcopy(candidate),
            previous_candidate_id=previous_candidate_id,
        ),
    )


def award_tally(state: AppState) -> dict[str, int]:
    award = state["game"]["award"]
    counts = Counter(award["votes"].values())
    return {
        candidate["candidate_id"]: counts.get(candidate["candidate_id"], 0)
        for candidate in award["candidates"]
    }


def finalize_award_voting(
    state: AppState,
    *,
    winner_candidate_id: object = None,
) -> tuple[GameEvent, ...]:
    award = state["game"]["award"]
    if state["game"]["phase"] != PHASE_GAME_OVER or award["status"] != "voting":
        raise AwardVotingError("award_not_voting", "Сейчас нет активного голосования")
    tally = award_tally(state)
    highest = max(tally.values(), default=0)
    leader_ids = [candidate_id for candidate_id, count in tally.items() if count == highest]
    if len(leader_ids) == 1:
        selected_id = leader_ids[0]
        if winner_candidate_id not in (None, selected_id):
            raise AwardVotingError(
                "award_winner_not_leader",
                "Победитель должен иметь наибольшее число голосов",
            )
    else:
        if winner_candidate_id not in leader_ids:
            raise AwardVotingError(
                "award_tie_requires_winner",
                "При ничьей ведущий должен выбрать победителя среди лидеров",
            )
        selected_id = str(winner_candidate_id)

    winner = next(
        candidate
        for candidate in award["candidates"]
        if candidate["candidate_id"] == selected_id
    )
    award["winner"] = deepcopy(winner)
    award["status"] = "finalized"
    return (
        game_event(
            "award_voting_finalized",
            f"Итог голосования: «{winner['title']}»",
            winner=deepcopy(winner),
            tally=tally,
            votes_recorded=len(award["votes"]),
            voters_total=len(award["eligible_participants"]),
            tie_broken=len(leader_ids) > 1,
        ),
    )


def admin_award_snapshot(state: AppState) -> dict[str, object]:
    award = state["game"]["award"]
    return {
        "mode": award["mode"],
        "locked": award["locked"],
        "status": award["status"],
        "game_winner": award["game_winner"],
        "voters": deepcopy(_labeled_participants(award["eligible_participants"])),
        "candidates": deepcopy(award["candidates"]),
        "votes": dict(award["votes"]),
        "tally": award_tally(state),
        "winner": deepcopy(award["winner"]),
    }
