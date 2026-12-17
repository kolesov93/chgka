import socketio
import random
import asyncio
import hashlib
import hmac
import logging
import math
import secrets
import os
import time
from dataclasses import replace
from pathlib import Path
from typing import Callable, Mapping, Optional
from contextlib import asynccontextmanager
from datetime import datetime
from fastapi import FastAPI
from fastapi import HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from auth import AdminLoginLimiter, AdminTokenStore, admin_login_source
from award_voting import (
    AwardVotingError,
    admin_award_snapshot,
    finalize_award_voting,
    lock_award_mode,
    record_award_vote,
    register_eligible_participant,
    set_award_mode,
    start_award_voting,
)
from config import load_app_config
from game_events import GameEvent, game_event
from game_journal import (
    MODE_DEBUG,
    MODE_REGULAR,
    GameJournal,
    JournalError,
)
from live_ops import (
    live_ops_cancel_spin,
    live_ops_force_phase,
    live_ops_open_round,
    live_ops_reset_to_intro,
    live_ops_set_score,
    live_ops_set_sector_used,
    live_ops_set_team_resources,
    live_ops_set_timer,
)
from media import (
    MediaPlaybackError,
    complete_shared_media,
    create_author_media_token_info,
    create_media_token_info,
    create_shared_media,
    current_author_media,
    current_round_key,
    current_media_catalog as build_current_media_catalog,
    media_catalog_for_round,
    media_token_is_current,
    next_media_in_section,
    pause_shared_media,
    play_shared_media,
    stop_shared_media,
)
from questions import parse_question_pack, QuestionParseError, QuestionPack
from sound_control import (
    FADE_DURATION_MS,
    begin_fade,
    complete_fade,
    create_sound_control_state,
    public_sound_control,
    supersede_fade,
)
from state import (
    PHASE_INTRO,
    PHASE_GAME_OVER,
    PHASE_LOGIN,
    PHASE_PRE_ROUND,
    PHASE_QUESTION_READING,
    PHASE_DISCUSSION,
    PHASE_TEAM_ANSWER,
    PHASE_POST_ROUND,
    create_initial_app_state,
    public_game_state,
)
from transitions import (
    TransitionEffects,
    TransitionError,
    claim_sector13_cue,
    clear_blackbox_presentation,
    transition_complete_spin,
    transition_advance_intro,
    transition_end_round,
    transition_early_answer,
    transition_end_meeting,
    transition_reset,
    transition_repayment_answer,
    transition_request_credit_minute,
    transition_request_credit_repayment,
    transition_request_early_answer,
    transition_resolve_strategy_request,
    transition_schedule_credit_repayment,
    transition_select_captain,
    transition_select_respondent,
    transition_clear_captain,
    transition_end_blackbox,
    transition_score,
    transition_skip_intro,
    transition_start_discussion,
    transition_start_blackbox,
    transition_start_game,
    transition_start_intro_music,
    transition_start_spin,
    transition_spend_earned_minute,
    transition_take_credit_minute,
    transition_team_answer,
    transition_ten_seconds,
    validate_spin_start,
)
from ui_text import media_display_name, sound_label

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

APP_CONFIG = load_app_config()
DEBUG = APP_CONFIG.is_development
game_journal = GameJournal(
    APP_CONFIG.database_path,
    default_mode=MODE_DEBUG if DEBUG else MODE_REGULAR,
)
SPIN_RANGES = {"short": (5.0, 10.0), "tv": (34.0, 42.0)}
DEFAULT_SPIN_MODE = "short" if DEBUG else "tv"
SECTORS_COUNT = 13
ANGLE_STEP = 360 / SECTORS_COUNT
ADMIN_NAME = 'Господин Ведущий'
NORMAL_DISCUSSION_SECONDS = 60
BLITZ_DISCUSSION_SECONDS = 20
TEN_SECONDS = 10
HISTORY_CLIENT_KIND = "history"
MAX_PARTICIPANTS_PER_GROUP = 12

# Media access
MEDIA_TOKEN_TTL_SECONDS = 10 * 60  # 10 minutes

sio = socketio.AsyncServer(
    async_mode="asgi",
    cors_allowed_origins=list(APP_CONFIG.allowed_origins),
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    game_journal.initialize()
    recovered = game_journal.recover_interrupted_sessions()
    if recovered:
        logger.info("Marked %s unfinished game session(s) as interrupted", recovered)
    # Load question pack once when the app starts.
    _load_question_pack_on_startup()
    try:
        yield
    finally:
        game_journal.close()


fastapi_app = FastAPI(lifespan=lifespan)

fastapi_app.add_middleware(
    CORSMiddleware,
    allow_origins=list(APP_CONFIG.allowed_origins),
    allow_credentials=False,
    allow_methods=["GET"],
    allow_headers=["Content-Type"],
)

app = socketio.ASGIApp(sio, other_asgi_app=fastapi_app)

# --- СИСТЕМА АВТОРИЗАЦИИ ---
# Хранилище единственного активного admin token (в памяти).
admin_tokens = AdminTokenStore(APP_CONFIG.admin_token_ttl_seconds)
admin_login_limiter = AdminLoginLimiter()

def generate_admin_token():
    """Генерирует безопасный токен для админа"""
    token = admin_tokens.issue()
    logger.info(f"Generated admin token (total active: {len(admin_tokens)})")
    return token

def validate_admin_token(token):
    """Проверяет, валиден ли токен"""
    return admin_tokens.validate(token)


def revoke_admin_token(token) -> None:
    admin_tokens.revoke(token)


def _admin_password_matches(password: object) -> bool:
    if not isinstance(password, str):
        return False
    try:
        password_bytes = password.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return hmac.compare_digest(
        password_bytes,
        APP_CONFIG.admin_password.encode("utf-8"),
    )


async def _emit_admin_login_cooldown(sid: str, retry_after: int) -> None:
    await sio.emit(
        "auth_failed",
        {
            "message": f"Слишком много неверных попыток. Повторите через {retry_after} с.",
            "retry_after_seconds": retry_after,
        },
        to=sid,
    )


def _admin_record_is_authorized(player: dict) -> bool:
    return (
        player.get("role") == "admin"
        and player.get("online", False)
        and validate_admin_token(player.get("token"))
    )

async def get_client_role(sid):
    """Получает роль клиента из сессии Socket.IO"""
    try:
        session = await sio.get_session(sid)
    except Exception:
        return 'player'
    role = session.get("role", "player")
    if role == "admin" and not validate_admin_token(session.get("admin_token")):
        return "player"
    return role


async def _expire_admin_session(sid: str, token: object) -> None:
    """Downgrade an expired/revoked admin socket and clear its public record."""
    global players_list

    revoke_admin_token(token)
    players_list = [
        player
        for player in players_list
        if not (player.get("role") == "admin" and player.get("sid") == sid)
    ]
    try:
        await sio.save_session(sid, {"role": "player"})
    except Exception:
        pass
    await sio.emit("role_update", {"role": "player"}, to=sid)
    await sio.emit(
        "auth_expired",
        {"message": "Сессия ведущего истекла. Введите пароль ещё раз."},
        to=sid,
    )
    await broadcast_players()

async def require_admin(sid):
    """Validate role plus the non-expired token for every privileged action."""
    try:
        session = await sio.get_session(sid)
    except Exception:
        session = {"role": "player"}
    role = session.get("role", "player")
    token = session.get("admin_token")
    if role == "admin" and validate_admin_token(token):
        return True
    if role == "admin":
        await _expire_admin_session(sid, token)
    logger.warning(f"Unauthorized admin action attempt from {sid} (role: {role})")
    return False


async def _captain_actor_for_sid(sid: str) -> Optional[dict[str, str]]:
    """Return the current captain actor only for their active admitted group socket."""

    try:
        session = await sio.get_session(sid)
    except Exception:
        return None
    group_id = session.get("player_group_id")
    captain = app_state["game"]["team"].get("captain")
    if not captain or captain.get("group_id") != group_id:
        return None
    group = next(
        (
            record
            for record in players_list
            if record.get("role") == "player"
            and record.get("group_id") == group_id
            and not record.get("pending", False)
            and record.get("online", False)
            and record.get("sid") == sid
        ),
        None,
    )
    if group is None:
        return None
    return {
        "role": "captain",
        "participant_id": captain["participant_id"],
        "group_id": captain["group_id"],
        "name": captain["name"],
    }

global_settings = {
    "spin_mode": DEFAULT_SPIN_MODE,
    "volume": 1.0,
    "media_volume": 1.0,
    "sound_control": create_sound_control_state(),
}


def _now_ms() -> int:
    return int(time.time() * 1000)


def _public_settings(*, now_ms: Optional[int] = None) -> dict:
    timestamp_ms = _now_ms() if now_ms is None else now_ms
    return {
        "spin_mode": global_settings["spin_mode"],
        "volume": global_settings["volume"],
        "media_volume": global_settings["media_volume"],
        "sound_control": public_sound_control(
            global_settings["sound_control"],
            now_ms=timestamp_ms,
        ),
    }


async def emit_settings_update(to: Optional[str] = None) -> None:
    payload = _public_settings()
    if to is None:
        await sio.emit("settings_update", payload)
    else:
        await sio.emit("settings_update", payload, to=to)


def _supersede_sound_fade(*, mode: str) -> int:
    """Synchronously invalidate pending fade completion before network awaits."""
    return supersede_fade(global_settings["sound_control"], mode=mode)

# In-memory connection roster. Player records own a stable participant group;
# admin records intentionally keep their smaller role/token shape.
players_list = []


def _participant_group_name(participants: list[dict]) -> str:
    return ", ".join(participant["name"] for participant in participants)


def _normalize_participant_names(data: object) -> list[str]:
    payload = data if isinstance(data, dict) else {}
    raw_names = payload.get("participants")
    if not isinstance(raw_names, list) or not 1 <= len(raw_names) <= MAX_PARTICIPANTS_PER_GROUP:
        raise ValueError(
            f"Укажите от 1 до {MAX_PARTICIPANTS_PER_GROUP} участников"
        )

    names: list[str] = []
    for value in raw_names:
        if not isinstance(value, str) or not value.strip():
            raise ValueError("Имя участника не может быть пустым")
        name = value.strip()
        if len(name) > 50:
            raise ValueError("Имя участника слишком длинное")
        names.append(name)
    return names


def _public_roster_record(record: dict) -> dict:
    public = {
        "name": record["name"],
        "role": record["role"],
        "online": record.get("online", False),
        "pending": record.get("pending", False),
    }
    if record.get("role") == "player":
        public.update(
            {
                "group_id": record["group_id"],
                "participants": [dict(item) for item in record["participants"]],
            }
        )
    return public


def _player_join_payload(record: dict, *, include_token: bool = False) -> dict:
    payload = {
        "name": record["name"],
        "group_id": record["group_id"],
        "participants": [dict(item) for item in record["participants"]],
    }
    if include_token:
        payload["token"] = record["token"]
    return payload


def _find_approved_participant(participant_id: object) -> Optional[tuple[dict, dict]]:
    if not isinstance(participant_id, str) or not participant_id:
        return None
    for group in players_list:
        if group.get("role") != "player" or group.get("pending", False):
            continue
        for participant in group.get("participants", []):
            if participant.get("id") == participant_id:
                return group, participant
    return None


def _award_participants_from_roster() -> list[dict[str, str]]:
    """Snapshot every physical participant admitted when the game starts."""
    return [
        {
            "participant_id": participant["id"],
            "group_id": group["group_id"],
            "name": participant["name"],
        }
        for group in players_list
        if group.get("role") == "player" and not group.get("pending", False)
        for participant in group.get("participants", [])
    ]


def _restore_award_for_same_roster(*, mode: str) -> None:
    """Keep meeting-level award choice while a game resets without relogin."""
    app_state["game"]["award"]["mode"] = mode
    lock_award_mode(app_state, _award_participants_from_roster())


def _append_award_mode_event(effects: TransitionEffects) -> TransitionEffects:
    mode = app_state["game"]["award"]["mode"]
    label = "Лучший игрок/вопрос" if mode == "best" else "Без голосования"
    return replace(
        effects,
        events=(
            *effects.events,
            game_event(
                "award_mode_locked",
                f"Режим награды: {label}",
                award_mode=mode,
            ),
        ),
    )


def _reset_to_intro_with_award() -> TransitionEffects:
    mode = app_state["game"]["award"]["mode"]
    effects = live_ops_reset_to_intro(app_state)
    _restore_award_for_same_roster(mode=mode)
    return _append_award_mode_event(effects)


def _reset_game_with_award() -> TransitionEffects:
    mode = app_state["game"]["award"]["mode"]
    effects = transition_reset(app_state)
    _restore_award_for_same_roster(mode=mode)
    return _append_award_mode_event(effects)

# Хранилище состояния игры
app_state = create_initial_app_state()

# Loaded question pack (kept on server; admin UI may request more details later)
loaded_pack: Optional[QuestionPack] = None

# Admin-only pack info (safe subset to send over socket)
pack_admin_info: dict = {}

# Personal-question assignments belong to one physical meeting, not to one
# score/game session. Live Ops reset-to-intro rotates the journal session but
# intentionally keeps these marks. A full meeting-end flow must call
# ``clear_personal_question_meeting_state``.
personal_question_meeting_marks: dict[str, dict] = {}

# Temporary media tokens (media_id -> info)
# Stored only in-memory; safe enough for development.
media_tokens: dict = {}

# Content-addressed author photos are safe to expose and cache because the
# intro intentionally presents them to every admitted player.
author_photo_assets: dict[str, Path] = {}
author_photo_asset_ids: dict[Path, str] = {}


def _register_author_photo(path: Optional[Path]) -> Optional[str]:
    if path is None:
        return None
    resolved = path.resolve()
    existing = author_photo_asset_ids.get(resolved)
    if existing is not None:
        return existing
    asset_id = hashlib.sha256(resolved.read_bytes()).hexdigest()
    author_photo_assets[asset_id] = resolved
    author_photo_asset_ids[resolved] = asset_id
    return asset_id


def _author_photo_asset_id(path: Optional[Path]) -> Optional[str]:
    if path is None:
        return None
    return author_photo_asset_ids.get(path.resolve())

def _get_round_ctx_and_sector() -> Optional[tuple[dict, int]]:
    """
    Common validation helper: ensure we have a loaded pack, an active round context,
    and a valid sector (1..SECTORS_COUNT). Returns (round_ctx, sector) or None.
    """
    if loaded_pack is None:
        return None
    round_ctx = app_state["game"]["round"]
    if not round_ctx:
        return None
    sector = round_ctx.get("sector")
    if not isinstance(sector, int) or not (1 <= sector <= SECTORS_COUNT):
        return None
    return round_ctx, sector

def _get_round_kind_and_part_index(round_ctx: dict) -> tuple[str, int]:
    kind = round_ctx.get("kind", "normal")
    part_index = int(round_ctx.get("part_index", 0)) if kind in ("blitz", "superblitz") else 0
    return kind, part_index


def _effective_blackbox(question, round_ctx: dict) -> bool:
    """Return the pack-backed black-box flag for the active question/part."""
    kind, part_index = _get_round_kind_and_part_index(round_ctx)
    if kind in ("blitz", "superblitz"):
        part = (
            question.parts[part_index]
            if 0 <= part_index < len(question.parts)
            else None
        )
        return bool(question.blackbox or (part is not None and part.blackbox))
    return bool(question.blackbox)


def _cleanup_expired_media_tokens(now_ts: Optional[float] = None) -> None:
    now = now_ts if now_ts is not None else time.time()
    shared_media = app_state["presentation"].get("shared_media")
    active_shared_id = shared_media.get("media_id") if shared_media else None
    expired = [
        mid
        for mid, info in media_tokens.items()
        if mid != active_shared_id and info.get("expires_at", 0) <= now
    ]
    for mid in expired:
        media_tokens.pop(mid, None)


def _clear_all_media_tokens() -> None:
    media_tokens.clear()


def _get_current_media_catalog() -> dict:
    return build_current_media_catalog(loaded_pack, app_state)


def _media_token_is_current(
    info: dict,
    now_ts: Optional[float] = None,
    *,
    allow_expired: bool = False,
) -> bool:
    return media_token_is_current(
        info,
        loaded_pack,
        app_state,
        now_ts=now_ts if now_ts is not None else time.time(),
        allow_expired=allow_expired,
    )

def _load_question_pack_on_startup() -> None:
    """
    Load questions pack once at startup and expose per-sector question types via app_state.
    """
    env_path = os.getenv("QUESTIONS_PACK_PATH")
    if not env_path:
        raise RuntimeError("QUESTIONS_PACK_PATH is required (path to pack folder with 01..13).")

    pack_path = Path(env_path).resolve()
    if not pack_path.exists():
        raise RuntimeError(f"QUESTIONS_PACK_PATH does not exist: {pack_path}")
    global loaded_pack
    global pack_admin_info
    try:
        pack = parse_question_pack(pack_path)
    except QuestionParseError as e:
        logger.error(f"Failed to load question pack from {pack_path}: {e}")
        raise

    types = [q.type.value for q in pack.questions]
    if len(types) != SECTORS_COUNT:
        raise RuntimeError(f"Question pack must contain {SECTORS_COUNT} questions, got {len(types)}")

    author_photo_assets.clear()
    author_photo_asset_ids.clear()
    app_state["pack"]["question_types"] = types
    app_state["pack"]["intro_authors"] = [
        [
            {
                "sector": sector,
                "slot": slot,
                "name": author_question.author,
                "city": author_question.city,
                "has_photo": author_question.author_photo is not None,
                "photo_asset_id": _register_author_photo(
                    author_question.author_photo
                ),
            }
            for slot, author_question in enumerate(
                question.parts or [question],
                start=1,
            )
        ]
        for sector, question in enumerate(pack.questions[:12], start=1)
    ]
    loaded_pack = pack
    game_journal.configure_pack(
        fingerprint=pack.fingerprint,
        name=pack.path.name,
        path=pack.path,
    )
    pack_admin_info = {
        "path": str(pack.path),
        "question_titles": [q.title for q in pack.questions],
        "question_types": types,
        "question_blackbox": [
            {
                "question": question.blackbox,
                "parts": [part.blackbox for part in question.parts],
            }
            for question in pack.questions
        ],
        "intro_html": pack.intro_html,
    }
    logger.info(f"Loaded question pack: {pack.path} ({len(types)} questions)")

async def _emit_pack_info_to_admin(sid: str) -> None:
    """Send question titles (and types) to admin only."""
    role = await get_client_role(sid)
    if role != "admin":
        return
    await sio.emit(
        "pack_info",
        {"pack": pack_admin_info},
        to=sid,
    )


def _author_prefetch_payload() -> dict:
    return {
        "assets": [
            {"asset_id": asset_id, "bytes": path.stat().st_size}
            for asset_id, path in sorted(author_photo_assets.items())
        ]
    }


async def _emit_to_active_game_clients(event: str, payload: dict) -> None:
    for player in players_list:
        if not player.get("online", False) or player.get("pending", False):
            continue
        if player.get("role") == "admin" and not _admin_record_is_authorized(player):
            continue
        await sio.emit(event, payload, to=player["sid"])


async def _emit_author_prefetch_manifest() -> None:
    payload = _author_prefetch_payload()
    if payload["assets"]:
        await _emit_to_active_game_clients("author_media_prefetch", payload)


def clear_personal_question_meeting_state() -> None:
    """Clear assignments and balance at the full-meeting lifecycle boundary."""

    personal_question_meeting_marks.clear()


def _personal_questions_payload() -> dict:
    history = {
        item["question_id"]: item
        for item in game_journal.personal_question_history()
    }
    questions = []
    if loaded_pack is not None:
        for question in loaded_pack.personal_questions:
            current = personal_question_meeting_marks.get(question.id)
            historical = history.get(question.id)
            assignment = current or historical
            questions.append(
                {
                    "id": question.id,
                    "text": question.text,
                    "asked": assignment is not None,
                    "historically_asked": historical is not None,
                    "can_unmark": current is not None,
                    "assignment": (
                        {
                            "participant_id": assignment.get("participant_id"),
                            "group_id": assignment.get("group_id"),
                            "name": assignment.get("name"),
                            "asked_at": assignment.get("asked_at"),
                            "source": "current" if current is not None else "history",
                        }
                        if assignment is not None
                        else None
                    ),
                }
            )

    counts: dict[str, int] = {}
    for mark in personal_question_meeting_marks.values():
        participant_id = mark.get("participant_id")
        if isinstance(participant_id, str):
            counts[participant_id] = counts.get(participant_id, 0) + 1

    participants = []
    for group in players_list:
        if group.get("role") != "player" or group.get("pending", False):
            continue
        for participant in group.get("participants", []):
            participants.append(
                {
                    "participant_id": participant["id"],
                    "group_id": group["group_id"],
                    "name": participant["name"],
                    "online": bool(group.get("online", False)),
                    "asked_count": counts.get(participant["id"], 0),
                }
            )
    return {"questions": questions, "participants": participants}


async def _emit_personal_questions_to_admins(target_sid: Optional[str] = None) -> None:
    payload = _personal_questions_payload()
    if target_sid is not None:
        if await get_client_role(target_sid) == "admin":
            await sio.emit("personal_questions_update", payload, to=target_sid)
        return
    for player in players_list:
        if _admin_record_is_authorized(player):
            await sio.emit(
                "personal_questions_update",
                payload,
                to=player["sid"],
            )


async def _emit_current_question_to_admins() -> None:
    """Send current question content to all online admins (admin-only)."""
    res = _get_round_ctx_and_sector()
    if not res:
        return
    round_ctx, sector = res

    try:
        q = loaded_pack.get_by_sector(sector)
    except Exception:
        return

    kind, _part_index_norm = _get_round_kind_and_part_index(round_ctx)
    payload = {
        "sector": sector,
        "kind": kind,
        "phase": app_state["game"]["phase"],
        "blackbox": _effective_blackbox(q, round_ctx),
    }

    if kind in ("blitz", "superblitz"):
        part_index = int(round_ctx.get("part_index", 0))
        part = q.parts[part_index] if 0 <= part_index < len(q.parts) else None
        payload.update(
            {
                "round_title": q.title,
                "part_index": part_index,
                "round_lead_in_html": q.lead_in_html,
                "intro_html": q.question_html,
            }
        )
        if part is not None:
            payload.update(
                {
                    "title": part.title,
                    "author": part.author,
                    "lead_in_html": part.lead_in_html,
                    "question_html": part.question_html,
                    "answer_html": part.answer_html,
                    "comment_html": part.comment_html,
                    "sources_html": part.sources_html,
                }
            )
    else:
        payload.update(
            {
                "title": q.title,
                "author": q.author,
                "lead_in_html": q.lead_in_html,
                "question_html": q.question_html,
                "answer_html": q.answer_html,
                "comment_html": q.comment_html,
                "sources_html": q.sources_html,
            }
        )

    payload["media"] = [
        media.public_descriptor()
        for media in _get_current_media_catalog().values()
    ]
    if app_state["game"]["phase"] == PHASE_QUESTION_READING:
        payload["author_media"] = _store_current_author_media_token()

    for p in players_list:
        if _admin_record_is_authorized(p):
            await sio.emit("admin_question", payload, to=p["sid"])


async def _clear_admin_question_for_admins() -> None:
    """Remove stale admin-only question content after recovery clears a round."""
    for player in players_list:
        if _admin_record_is_authorized(player):
            await sio.emit("admin_question", None, to=player["sid"])


async def _emit_current_game_mode_to_admins() -> None:
    """Keep the live host UI synchronized with journal mode changes."""
    payload = {"mode": game_journal.current_mode()}
    for player in players_list:
        if _admin_record_is_authorized(player):
            await sio.emit("admin_game_mode_update", payload, to=player["sid"])


async def _emit_admin_award_update(to: Optional[str] = None) -> None:
    """Send votes and tally only to authorized host sockets."""
    payload = admin_award_snapshot(app_state)
    if to is not None:
        if await get_client_role(to) == "admin":
            await sio.emit("admin_award_update", payload, to=to)
        return
    for player in players_list:
        if _admin_record_is_authorized(player):
            await sio.emit("admin_award_update", payload, to=player["sid"])


def _current_award_question_candidate() -> Optional[dict[str, object]]:
    """Resolve the exact current question or blitz part for a viewers' point."""
    current = _get_round_ctx_and_sector()
    if current is None or loaded_pack is None:
        return None
    round_ctx, sector = current
    parent = loaded_pack.get_by_sector(sector)
    kind, part_index = _get_round_kind_and_part_index(round_ctx)
    question = parent.parts[part_index] if kind in ("blitz", "superblitz") else parent
    return {
        "question_id": question.id,
        "title": question.title,
        "author": question.author,
        "sector": sector,
        "kind": kind,
        "part_index": part_index if kind in ("blitz", "superblitz") else None,
    }


def _journal_payload(event: GameEvent) -> dict[str, object]:
    """Enrich question and respondent events with immutable pack metadata."""
    payload = dict(event.payload)
    question_context_events = {
        "question_opened",
        "respondent_selected",
        "early_answer_declared",
        "early_answer_requested",
        "early_answer_request_rejected",
        "strategy_request_approved",
        "earned_minute_awarded",
        "earned_minute_spent",
        "credit_minute_requested",
        "credit_minute_request_rejected",
        "credit_minute_taken",
        "credit_debt_created",
        "credit_round_lost",
        "credit_repayment_answered",
        "credit_repayment_completed",
        "credit_repayment_terminated",
    }
    if (
        event.event_type not in question_context_events
        or (
            event.event_type == "strategy_request_approved"
            and payload.get("request_type") == "repayment"
        )
    ):
        return payload
    if loaded_pack is None:
        raise JournalError("Question pack is unavailable for question event")

    sector = payload.get("sector")
    if not isinstance(sector, int) or isinstance(sector, bool) or not 1 <= sector <= 13:
        raise JournalError("Question-open event has an invalid sector")
    parent = loaded_pack.get_by_sector(sector)
    kind = payload.get("kind", parent.type.value)
    part_index = payload.get("part_index")
    if kind in ("blitz", "superblitz"):
        if (
            not isinstance(part_index, int)
            or isinstance(part_index, bool)
            or not 0 <= part_index < len(parent.parts)
        ):
            raise JournalError("Question-open event has an invalid blitz part")
        question = parent.parts[part_index]
    else:
        question = parent
        part_index = None

    payload.update(
        {
            "pack_fingerprint": loaded_pack.fingerprint,
            "parent_question_id": parent.id,
            "question_id": question.id,
            "title": question.title,
            "author": question.author,
            "city": question.city,
            "sector": sector,
            "kind": kind,
            "part_index": part_index,
        }
    )
    return payload


def add_log(
    message: str,
    *,
    event_type: str = "admin_note",
    payload: Optional[Mapping[str, object]] = None,
):
    game_journal.record_event(event_type, message, payload)
    time_str = datetime.now().strftime("%H:%M:%S")
    log_entry = f"[{time_str}] {message}"
    app_state["logs"].insert(0, log_entry) # Новые сверху
    # Ограничим размер лога
    if len(app_state["logs"]) > 50:
        app_state["logs"] = app_state["logs"][:50]
    return log_entry


async def emit_state_update(to: Optional[str] = None) -> None:
    payload = public_game_state(app_state)
    if to is None:
        await sio.emit("state_update", payload)
    else:
        await sio.emit("state_update", payload, to=to)


async def _emit_transition_error(sid: str, error: TransitionError) -> None:
    logger.warning("Rejected transition %s for %s: %s", error.code, sid, error.message)
    await sio.emit(
        "admin_notification",
        {"type": "warning", "message": error.message},
        to=sid,
    )


async def _apply_transition_effects(effects: TransitionEffects) -> None:
    """Deliver side effects after a transition has atomically mutated state."""
    game_mode_changed = False
    if effects.clear_media_tokens:
        _clear_all_media_tokens()
    if any(
        event.event_type in ("game_started", "spin_started", "question_opened")
        for event in effects.events
    ):
        game_journal.mark_started()
    for event in effects.events:
        payload = _journal_payload(event)
        if event.event_type in ("award_vote_recorded", "award_vote_changed"):
            # Individual votes are intentionally absent from the public flat
            # state/log payload; only the host receives their live snapshot.
            game_journal.record_event(event.event_type, event.message, payload)
        else:
            add_log(event.message, event_type=event.event_type, payload=payload)
        if event.event_type == "game_completed":
            game_journal.complete_current(payload.get("score", {}))
        elif event.event_type == "game_reset":
            game_journal.rotate_after_reset(payload.get("score", {}))
            game_mode_changed = True
    if effects.stop_sounds:
        _supersede_sound_fade(mode="stopped")
        await emit_settings_update()
        await sio.emit("stop_sound")
    if effects.start_sound_output or effects.sounds:
        _supersede_sound_fade(mode="normal")
        await emit_settings_update()
    for sound in effects.sounds:
        await sio.emit("play_sound", {"sound": sound})
    await emit_state_update()
    await _emit_admin_award_update()
    if game_mode_changed:
        await _emit_current_game_mode_to_admins()
    if effects.clear_admin_question:
        await _clear_admin_question_for_admins()
    elif effects.refresh_admin_question:
        await _emit_current_question_to_admins()


async def _apply_live_ops_action(
    sid: str,
    action: Callable[[], TransitionEffects],
) -> dict:
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    try:
        effects = action()
    except TransitionError as error:
        await _emit_transition_error(sid, error)
        return {"ok": False, "error": error.code, "message": error.message}
    await _apply_transition_effects(effects)
    return {"ok": True}


async def _apply_strategy_action(
    sid: str,
    action: Callable[[], TransitionEffects],
) -> dict:
    try:
        effects = action()
    except TransitionError as error:
        await _emit_transition_error(sid, error)
        return {"ok": False, "error": error.code, "message": error.message}
    await _apply_transition_effects(effects)
    return {"ok": True}


def get_sector_from_angle(angle):
    # В GameTable: angleDeg = 90 + (i * angleStep)
    best_sector = 1
    min_diff = 360
    
    for i in range(1, SECTORS_COUNT + 1):
        sector_angle = (90 + i * ANGLE_STEP) % 360
        diff = abs(angle - sector_angle)
        if diff > 180: diff = 360 - diff 
        
        if diff < min_diff:
            min_diff = diff
            best_sector = i
            
    return best_sector

# --- ЛОГИКА ВЫБОРА УГЛА ---
def calculate_spin_result(force_sector=None, used_questions=None):
    used_questions = used_questions or []
    if force_sector:
        good_sectors = [force_sector]
        current_sector = SECTORS_COUNT if force_sector == 1 else force_sector - 1
        while current_sector in used_questions and current_sector != force_sector:
            good_sectors.append(current_sector)
            current_sector = SECTORS_COUNT if current_sector == 1 else current_sector - 1
        
        logging.info(f"Good sectors: {good_sectors}")
        chosen_sector = random.choice(good_sectors)
        center_angle = (90 + chosen_sector * ANGLE_STEP) % 360
        raw_angle = random.uniform(center_angle - ANGLE_STEP / 2, center_angle + ANGLE_STEP / 2)
    else:
        raw_angle = random.uniform(0, 360)

    return raw_angle, get_sector_from_angle(raw_angle)


async def broadcast_players(target_sid=None):
    """Рассылает список игроков. Админам полный, остальным - ничего (или кол-во)"""
    
    public_list = [_public_roster_record(record) for record in players_list]
    
    # Если нужно послать конкретному клиенту
    if target_sid:
        role = await get_client_role(target_sid)
        if role == 'admin':
            await sio.emit('players_update', {'players': public_list}, to=target_sid)
            await _emit_personal_questions_to_admins(target_sid)
    else:
        # Рассылаем всем админам
        for p in players_list:
            if _admin_record_is_authorized(p):
                await sio.emit('players_update', {'players': public_list}, to=p['sid'])
        await _emit_personal_questions_to_admins()

@fastapi_app.get("/")
async def root():
    return {"message": "Сервер игры «Что? Где? Когда?» работает"}


@fastapi_app.get("/media/{media_id}")
async def get_media(media_id: str):
    _cleanup_expired_media_tokens()
    info = media_tokens.get(media_id)
    shared_media = app_state["presentation"].get("shared_media")
    is_active_shared = bool(
        shared_media and shared_media.get("media_id") == media_id
    )
    if not info or not _media_token_is_current(
        info,
        allow_expired=is_active_shared,
    ):
        media_tokens.pop(media_id, None)
        raise HTTPException(status_code=404, detail="Медиа не найдено")
    path = info.get("path")
    if not path:
        raise HTTPException(status_code=404, detail="Медиа не найдено")
    p = Path(path)
    if not p.exists() or not p.is_file():
        raise HTTPException(status_code=404, detail="Медиа не найдено")
    # Inline display
    return FileResponse(
        str(p),
        headers={"Cache-Control": "private, max-age=600, immutable"},
    )


@fastapi_app.get("/author-assets/{asset_id}")
async def get_author_asset(asset_id: str):
    path = author_photo_assets.get(asset_id)
    if path is None or not path.is_file():
        raise HTTPException(status_code=404, detail="Фото автора не найдено")
    return FileResponse(
        str(path),
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )


@fastapi_app.get("/intro/author-photo/{sector}/{slot}")
async def get_intro_author_photo(sector: int, slot: int):
    if loaded_pack is None or not 1 <= sector <= 12:
        raise HTTPException(status_code=404, detail="Фото автора не найдено")
    intro = app_state["presentation"]["intro"]
    if app_state["game"]["phase"] != PHASE_INTRO or intro is None:
        raise HTTPException(status_code=404, detail="Фото автора не найдено")
    if intro["slide_index"] != sector:
        raise HTTPException(status_code=404, detail="Фото автора не найдено")

    question = loaded_pack.get_by_sector(sector)
    author_questions = question.parts or [question]
    if not 1 <= slot <= len(author_questions):
        raise HTTPException(status_code=404, detail="Фото автора не найдено")

    photo_path = author_questions[slot - 1].author_photo
    if photo_path is None or not photo_path.is_file():
        raise HTTPException(status_code=404, detail="Фото автора не найдено")
    return FileResponse(
        str(photo_path),
        headers={"Cache-Control": "no-store"},
    )

@sio.event
async def connect(sid, environ):
    logger.info(f"Client connected: {sid}")
    
    await sio.save_session(sid, {'role': 'player'})
    
    # Settings go first so a reconnecting client knows whether sound is fading
    # or stopped before a spinning wheel/shared audio is rendered from state.
    await emit_settings_update(to=sid)
    await emit_state_update(to=sid)
    await sio.emit('role_update', {'role': 'player'}, to=sid)

@sio.event
async def restore_session(sid, data):
    """Клиент отправляет токен администратора или игрока при переподключении"""
    payload = data if isinstance(data, dict) else {}
    admin_token = payload.get('token')
    player_token = payload.get('player_token')
    history_only = payload.get("client_kind") == HISTORY_CLIENT_KIND
    
    session_data = {'role': 'player'}
    
    # 1. Проверка админа
    if admin_token and validate_admin_token(admin_token):
        session_data['role'] = 'admin'
        session_data['admin_token'] = admin_token
        if history_only:
            session_data["client_kind"] = HISTORY_CLIENT_KIND
        await sio.save_session(sid, session_data)
        logger.info(f"Session restored for {sid}: admin")

        if history_only:
            await sio.emit('role_update', {'role': 'admin'}, to=sid)
            expires_at = admin_tokens.expires_at(admin_token)
            await sio.emit(
                'auth_restored',
                {
                    'expires_at_ms': int(expires_at * 1000) if expires_at is not None else None,
                },
                to=sid,
            )
            return
        
        # Ищем админа в списке игроков
        admin_record = next((p for p in players_list if p['role'] == 'admin'), None)
        
        if not admin_record:
            # Если админа не было в списке, добавляем
            players_list.append({'sid': sid, 'name': ADMIN_NAME, 'role': 'admin', 'token': admin_token, 'online': True})
        else:
            # Если был - обновляем SID (перехват сессии)
            if admin_record['sid'] != sid:
                logger.info(f"Admin reconnected from new SID: {sid} (old: {admin_record['sid']})")
                admin_record['sid'] = sid
            admin_record['online'] = True

        await sio.emit('role_update', {'role': 'admin'}, to=sid)
        await emit_state_update(to=sid)
        await _emit_pack_info_to_admin(sid)
        await _emit_current_question_to_admins()
        await _emit_admin_award_update(to=sid)
        expires_at = admin_tokens.expires_at(admin_token)
        await sio.emit(
            'auth_restored',
            {
                'expires_at_ms': int(expires_at * 1000) if expires_at is not None else None,
            },
            to=sid,
        )
        await broadcast_players()
        return
    if admin_token:
        await sio.save_session(sid, session_data)
        await sio.emit('role_update', {'role': 'player'}, to=sid)
        await sio.emit(
            'auth_expired',
            {'message': 'Сессия ведущего недействительна. Введите пароль ещё раз.'},
            to=sid,
        )
        return
    
    # 2. Проверка игрока по токену
    if player_token:
        # Ищем игрока с таким токеном
        player_record = next((p for p in players_list if p.get('token') == player_token), None)
        
        if player_record:
            # Игрок найден - восстанавливаем сессию
            session_data['player_group_id'] = player_record['group_id']
            await sio.save_session(sid, session_data)
            
            # Обновляем SID (перехват)
            if player_record['sid'] != sid:
                 logger.info(f"Player {player_record['name']} reconnected from new SID: {sid} (old: {player_record['sid']})")
                 player_record['sid'] = sid
            player_record['online'] = True

            await sio.emit('role_update', {'role': 'player'}, to=sid)
            await emit_state_update(to=sid)
            if player_record.get('pending', False):
                await sio.emit('join_pending', _player_join_payload(player_record), to=sid)
            else:
                await sio.emit('join_success', _player_join_payload(player_record), to=sid)
            # Уведомляем админов об изменении статуса
            await broadcast_players()
            return

        # The browser may have missed the meeting-wide broadcast while it was
        # offline. Explicitly invalidate its stale local token on reconnect;
        # a plain LOGIN state update is not enough because the client still
        # considers the old participant group joined.
        await sio.save_session(sid, session_data)
        await sio.emit('role_update', {'role': 'player'}, to=sid)
        await sio.emit(
            'session_ended',
            {'message': 'Сессия игрока недействительна. Введите участников заново.'},
            to=sid,
        )
        return
    
    # Если ничего не подошло - остаемся гостем
    await sio.emit('role_update', {'role': 'player'}, to=sid)
    await emit_state_update(to=sid)

@sio.event
async def authenticate_admin(sid, data):
    """Проверка пароля и выдача токена"""
    global players_list

    payload = data if isinstance(data, dict) else {}
    password = payload.get('password')
    history_only = payload.get("client_kind") == HISTORY_CLIENT_KIND
    source = admin_login_source(
        sid,
        sio.get_environ(sid) or {},
        production=not APP_CONFIG.is_development,
    )
    retry_after = admin_login_limiter.retry_after(source)
    if retry_after:
        await _emit_admin_login_cooldown(sid, retry_after)
        return

    if _admin_password_matches(password):
        admin_login_limiter.reset(source)
        previous_admins = [
            player.copy()
            for player in players_list
            if player.get('role') == 'admin'
        ]
        token = generate_admin_token()
        await sio.save_session(
            sid,
            {
                'role': 'admin',
                'admin_token': token,
                **(
                    {"client_kind": HISTORY_CLIENT_KIND}
                    if history_only
                    else {}
                ),
            },
        )
        logger.info(f"Admin authenticated: {sid}")

        for previous in previous_admins:
            previous_sid = previous.get('sid')
            if previous_sid and previous_sid != sid and previous.get('online', False):
                try:
                    await sio.save_session(previous_sid, {'role': 'player'})
                except Exception:
                    pass
                await sio.emit('role_update', {'role': 'player'}, to=previous_sid)
                await sio.emit(
                    'auth_expired',
                    {'message': 'Выполнен новый вход ведущего. Войдите повторно при необходимости.'},
                    to=previous_sid,
                )

        if history_only:
            players_list = [
                player for player in players_list if player.get("role") != "admin"
            ]
            expires_at = admin_tokens.expires_at(token)
            await sio.emit(
                'auth_success',
                {
                    'token': token,
                    'expires_at_ms': int(expires_at * 1000) if expires_at is not None else None,
                },
                to=sid,
            )
            await sio.emit('role_update', {'role': 'admin'}, to=sid)
            return
        
        # Добавляем/обновляем админа
        admin_record = next((p for p in players_list if p['role'] == 'admin'), None)
        if not admin_record:
            players_list.append({'sid': sid, 'name': ADMIN_NAME, 'role': 'admin', 'token': token, 'online': True})
            add_log("Ведущий присоединился", event_type="host_joined")
        else:
             admin_record['sid'] = sid
             admin_record['token'] = token
             admin_record['online'] = True

        await broadcast_players()
        
        expires_at = admin_tokens.expires_at(token)
        await sio.emit(
            'auth_success',
            {
                'token': token,
                'expires_at_ms': int(expires_at * 1000) if expires_at is not None else None,
            },
            to=sid,
        )
        
        await sio.emit('role_update', {'role': 'admin'}, to=sid)
        await emit_state_update(to=sid)
        await _emit_pack_info_to_admin(sid)
        await _emit_current_question_to_admins()
        await _emit_admin_award_update(to=sid)
    else:
        retry_after = admin_login_limiter.record_failure(source)
        logger.warning(f"Failed admin auth attempt from {sid}")
        if retry_after:
            await _emit_admin_login_cooldown(sid, retry_after)
        else:
            await sio.emit('auth_failed', {'message': 'Неверный пароль'}, to=sid)

@sio.event
async def join_game(sid, data):
    """Create one immutable participant group for this browser login."""
    try:
        participant_names = _normalize_participant_names(data)
    except ValueError as error:
        await sio.emit('join_failed', {'message': str(error)}, to=sid)
        return

    existing_group = next(
        (
            record for record in players_list
            if record.get("role") == "player" and record.get("sid") == sid
        ),
        None,
    )
    if existing_group is not None:
        event = "join_pending" if existing_group.get("pending", False) else "join_success"
        await sio.emit(
            event,
            _player_join_payload(existing_group, include_token=True),
            to=sid,
        )
        return

    player_token = secrets.token_urlsafe(16)
    group_id = secrets.token_urlsafe(12)
    participants = [
        {"id": secrets.token_urlsafe(12), "name": name}
        for name in participant_names
    ]
    group_name = _participant_group_name(participants)

    session = await sio.get_session(sid)
    session['player_group_id'] = group_id
    await sio.save_session(sid, session)
    
    # Если игра уже началась (не LOGIN), требуется одобрение админа
    needs_approval = app_state["game"]["phase"] != PHASE_LOGIN
    
    # Добавляем нового игрока
    group = {
        'sid': sid, 
        'name': group_name,
        'role': 'player', 
        'token': player_token, 
        'group_id': group_id,
        'participants': participants,
        'online': True,
        'pending': needs_approval  # Ожидает одобрения
    }
    players_list.append(group)

    journal_payload = {
        "group_id": group_id,
        "participants": [dict(item) for item in participants],
    }
    
    if needs_approval:
        add_log(
            f"{group_name} ожидают одобрения",
            event_type="player_waiting",
            payload=journal_payload,
        )
        await broadcast_players()
        # Уведомляем админа о новом игроке
        await notify_admin(
            'player_waiting',
            {"name": group_name, "group_id": group_id},
        )
        # Игроку сообщаем, что он ждёт одобрения
        await sio.emit(
            'join_pending',
            _player_join_payload(group, include_token=True),
            to=sid,
        )
    else:
        add_log(
            f"{group_name} присоединились к игре",
            event_type="player_joined",
            payload=journal_payload,
        )
        await broadcast_players()
        # Отправляем успех клиенту вместе с токеном
        await sio.emit(
            'join_success',
            _player_join_payload(group, include_token=True),
            to=sid,
        )

async def notify_admin(event_type, data):
    """Отправляет уведомление всем онлайн админам"""
    for p in players_list:
        if _admin_record_is_authorized(p):
            await sio.emit('admin_notification', {'type': event_type, **data}, to=p['sid'])

@sio.event
async def admin_approve(sid, data):
    """Approve an entire pending participant group."""
    if not await require_admin(sid):
        return
    
    payload = data if isinstance(data, dict) else {}
    group_id = payload.get('group_id')
    if not group_id:
        return
    
    # Ищем pending игрока
    group = next(
        (
            record for record in players_list
            if record.get('group_id') == group_id and record.get('pending')
        ),
        None,
    )
    if not group:
        return
    
    # Одобряем
    group['pending'] = False
    if app_state["game"]["phase"] not in (PHASE_LOGIN, PHASE_GAME_OVER):
        for participant in group["participants"]:
            register_eligible_participant(
                app_state,
                {
                    "participant_id": participant["id"],
                    "group_id": group_id,
                    "name": participant["name"],
                },
            )
    add_log(
        f"{group['name']} допущены к игре",
        event_type="player_approved",
        payload={
            "group_id": group_id,
            "participants": [dict(item) for item in group["participants"]],
        },
    )
    
    await broadcast_players()
    
    # Уведомляем игрока
    await sio.emit('join_success', _player_join_payload(group), to=group['sid'])

@sio.event
async def start_game(sid):
    """Админ запускает intro перед первым раундом."""
    if not await require_admin(sid):
        return
    
    try:
        effects = transition_start_game(
            app_state,
            award_participants=_award_participants_from_roster(),
        )
    except TransitionError as error:
        await _emit_transition_error(sid, error)
        return
    await _apply_transition_effects(effects)
    await _emit_author_prefetch_manifest()


@sio.event
async def admin_start_intro_music(sid):
    """Один раз запустить общий intro-трек по команде ведущего."""
    if not await require_admin(sid):
        return

    try:
        effects = transition_start_intro_music(app_state, now_ms=_now_ms())
    except TransitionError as error:
        await _emit_transition_error(sid, error)
        return
    await _apply_transition_effects(effects)


@sio.event
async def admin_advance_intro(sid, data):
    """Переключить ровно один intro-слайд или перейти к первому раунду."""
    if not await require_admin(sid):
        return

    payload = data if isinstance(data, dict) else {}
    try:
        effects = transition_advance_intro(
            app_state,
            expected_slide=payload.get("expected_slide"),
        )
    except TransitionError as error:
        await _emit_transition_error(sid, error)
        return
    await _apply_transition_effects(effects)


@sio.event
async def admin_skip_intro(sid, data=None):
    """Сразу завершить intro и перейти к ожиданию первого вращения."""
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}

    payload = data if isinstance(data, dict) else {}
    try:
        effects = transition_skip_intro(
            app_state,
            expected_slide=payload.get("expected_slide"),
        )
    except TransitionError as error:
        await _emit_transition_error(sid, error)
        return {"ok": False, "error": error.code, "message": error.message}
    await _apply_transition_effects(effects)
    return {"ok": True}

@sio.event
async def leave_game(sid):
    """Явный выход игрока (кнопка Выход). Освобождает имя."""
    global players_list

    try:
        session = await sio.get_session(sid)
    except Exception:
        session = {}
    session_admin_token = session.get("admin_token")

    player = next((p for p in players_list if p['sid'] == sid), None)
    if player:
        captain_effects = TransitionEffects()
        player_name = player['name']
        player_role = player['role']
        
        # Удаляем из списка
        players_list = [p for p in players_list if p['sid'] != sid]
        
        if player_role == 'admin':
            add_log("Ведущий вышел", event_type="host_left")
            revoke_admin_token(player.get('token'))
        else:
            add_log(
                f"{player_name} вышел из игры",
                event_type="player_left",
                payload={
                    "group_id": player.get("group_id"),
                    "participants": [
                        dict(item) for item in player.get("participants", [])
                    ],
                },
            )
            captain_effects = transition_clear_captain(
                app_state,
                expected_group_id=player.get("group_id"),
                reason="player_left",
            )
        
        logger.info(f"Player {player_name} left the game (explicit logout)")
        await broadcast_players()
        if captain_effects.events:
            await _apply_transition_effects(captain_effects)
        else:
            await emit_state_update()
    revoke_admin_token(session_admin_token)
    try:
        await sio.save_session(sid, {"role": "player"})
    except Exception:
        pass

@sio.event
async def disconnect(sid):
    logger.info(f"Client disconnected: {sid}")
    
    # Ставим offline, но НЕ удаляем (чтобы можно было переподключиться)
    player = next((p for p in players_list if p['sid'] == sid), None)
    if player:
        player['online'] = False
        await broadcast_players()

@sio.event
async def admin_set_spin_mode(sid, data=None):
    """Choose the time range for future spins, independently of journal mode."""
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    mode = data.get("mode") if isinstance(data, dict) else None
    if not isinstance(mode, str) or mode not in SPIN_RANGES:
        return {"ok": False, "error": "invalid_spin_mode"}
    if app_state["wheel"]["is_spinning"] or app_state["game"]["phase"] not in (
        PHASE_LOGIN, PHASE_PRE_ROUND,
    ):
        return {"ok": False, "error": "invalid_phase"}
    global_settings["spin_mode"] = mode
    await emit_settings_update()
    return {"ok": True, "mode": mode}


@sio.event
async def admin_spin(sid, data=None):
    if not await require_admin(sid):
        return

    force_sector = data.get('force_sector') if data else None
    try:
        validate_spin_start(app_state)
        if force_sector is not None:
            if (
                not isinstance(force_sector, int)
                or isinstance(force_sector, bool)
                or not 1 <= force_sector <= SECTORS_COUNT
            ):
                raise TransitionError("invalid_sector", f"Некорректный сектор: {force_sector}")
            if force_sector in app_state["game"]["used_questions"]:
                raise TransitionError("sector_used", f"Сектор {force_sector} уже сыгран")

        raw_angle, raw_sector = calculate_spin_result(
            force_sector,
            app_state["game"]["used_questions"],
        )
        duration = random.uniform(*SPIN_RANGES[global_settings["spin_mode"]])
        spin_deadline = time.monotonic() + duration
        effects = transition_start_spin(
            app_state,
            raw_angle=raw_angle,
            raw_sector=raw_sector,
            duration=duration,
            now_ms=_now_ms(),
            forced=force_sector is not None,
        )
    except TransitionError as error:
        await _emit_transition_error(sid, error)
        return

    spin_id = effects.spin_id
    await _apply_transition_effects(effects)
    await _emit_round_prefetch(effects.playing_sector, spin_id)
    await asyncio.sleep(max(0.0, spin_deadline - time.monotonic()))

    try:
        effects = transition_complete_spin(app_state, spin_id=spin_id)
    except TransitionError as error:
        if error.code != "stale_spin":
            await _emit_transition_error(sid, error)
        return
    await _apply_transition_effects(effects)

@sio.event
async def admin_score(sid, data):
    if not await require_admin(sid):
        return
    winner = data.get('winner')
    try:
        effects = transition_score(
            app_state,
            winner=winner,
            correct_sound=random.choice(["yes1", "yes2"]),
            incorrect_sound=random.choice(["no1", "no2"]),
            tv_award_candidate=(
                _current_award_question_candidate() if winner == "tv" else None
            ),
        )
    except (TransitionError, AwardVotingError) as error:
        await _emit_transition_error(sid, error)
        return
    await _apply_transition_effects(effects)


@sio.event
async def admin_set_score(sid, data):
    data = data if isinstance(data, dict) else {}
    return await _apply_live_ops_action(
        sid,
        lambda: live_ops_set_score(
            app_state,
            znatoki=data.get("znatoki"),
            tv=data.get("tv"),
        ),
    )


@sio.event
async def admin_set_team_resources(sid, data):
    data = data if isinstance(data, dict) else {}
    return await _apply_live_ops_action(
        sid,
        lambda: live_ops_set_team_resources(
            app_state,
            earned_minutes=data.get("earned_minutes"),
            credit_state=data.get("credit_state"),
        ),
    )


@sio.event
async def admin_set_sector_used(sid, data):
    data = data if isinstance(data, dict) else {}
    return await _apply_live_ops_action(
        sid,
        lambda: live_ops_set_sector_used(
            app_state,
            sector=data.get("sector"),
            used=data.get("used"),
        ),
    )


@sio.event
async def admin_open_round(sid, data):
    data = data if isinstance(data, dict) else {}
    return await _apply_live_ops_action(
        sid,
        lambda: live_ops_open_round(
            app_state,
            sector=data.get("sector"),
            part_index=data.get("part_index"),
        ),
    )


@sio.event
async def admin_force_phase(sid, data):
    data = data if isinstance(data, dict) else {}
    now_ms = int(time.time() * 1000)
    return await _apply_live_ops_action(
        sid,
        lambda: live_ops_force_phase(
            app_state,
            phase=data.get("phase"),
            now_ms=now_ms,
            normal_discussion_seconds=NORMAL_DISCUSSION_SECONDS,
            blitz_discussion_seconds=BLITZ_DISCUSSION_SECONDS,
        ),
    )


@sio.event
async def admin_reset_to_intro(sid, data=None):
    return await _apply_live_ops_action(
        sid,
        _reset_to_intro_with_award,
    )


@sio.event
async def admin_end_meeting(sid, data=None):
    """End the meeting, revoke every session and return every tab to login."""

    global players_list

    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    try:
        effects = transition_end_meeting(app_state)
    except TransitionError as error:
        await _emit_transition_error(sid, error)
        return {"ok": False, "error": error.code, "message": error.message}

    # Keep all authoritative mutations before the first network await. A late
    # spin/fade/media callback now sees a new generation or a revoked token.
    if effects.clear_media_tokens:
        _clear_all_media_tokens()
    for event in effects.events:
        add_log(
            event.message,
            event_type=event.event_type,
            payload=_journal_payload(event),
        )
    score = effects.events[0].payload.get("score", {}) if effects.events else {}
    game_journal.end_current(score)
    clear_personal_question_meeting_state()
    _supersede_sound_fade(mode="stopped")
    admin_tokens.clear()
    players_list = []

    await emit_settings_update()
    await sio.emit("stop_sound")
    await emit_state_update()
    await sio.emit(
        "session_ended",
        {"message": "Встреча завершена ведущим. Войдите заново для новой встречи."},
    )
    return {"ok": True}


@sio.event
async def admin_cancel_spin(sid, data=None):
    return await _apply_live_ops_action(
        sid,
        lambda: live_ops_cancel_spin(app_state),
    )


@sio.event
async def admin_set_timer(sid, data):
    data = data if isinstance(data, dict) else {}
    now_ms = int(time.time() * 1000)
    return await _apply_live_ops_action(
        sid,
        lambda: live_ops_set_timer(
            app_state,
            seconds=data.get("seconds"),
            now_ms=now_ms,
        ),
    )


@sio.event
async def admin_end_round(sid, data=None):
    """
    POST_ROUND handler.
    - Normal flow: POST_ROUND -> PRE_ROUND (end round), clears round context and shared media, plays gong.
    - Blitz flow: a correct intermediate answer advances to the next part with a gong.
    """
    if not await require_admin(sid):
        return
    try:
        effects = transition_end_round(
            app_state,
            gong_sound=random.choice(["gong1", "gong2", "gong3"]),
        )
    except TransitionError as error:
        await _emit_transition_error(sid, error)
        return
    await _apply_transition_effects(effects)


@sio.event
async def admin_start_blackbox(sid, data=None):
    """Start the static black-box presentation for the active pack question."""
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}

    current = _get_round_ctx_and_sector()
    if current is None:
        return {"ok": False, "error": "no_round"}
    round_ctx, sector = current
    try:
        question = loaded_pack.get_by_sector(sector)
        effects = transition_start_blackbox(
            app_state,
            enabled=_effective_blackbox(question, round_ctx),
            now_ms=_now_ms(),
        )
    except TransitionError as error:
        await _emit_transition_error(sid, error)
        return {"ok": False, "error": error.code, "message": error.message}

    await _apply_transition_effects(effects)
    return {"ok": True}


@sio.event
async def admin_stop_blackbox(sid, data=None):
    """Stop only the active black-box presentation."""
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    payload = data if isinstance(data, dict) else {}
    try:
        effects = transition_end_blackbox(
            app_state,
            expected_generation=payload.get("playback_generation"),
        )
    except TransitionError as error:
        await _emit_transition_error(sid, error)
        return {"ok": False, "error": error.code, "message": error.message}

    await _apply_transition_effects(effects)
    return {"ok": True}


@sio.event
async def admin_blackbox_ended(sid, data=None):
    """Accept natural music completion only from the current host generation."""
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    payload = data if isinstance(data, dict) else {}
    try:
        effects = transition_end_blackbox(
            app_state,
            expected_generation=payload.get("playback_generation"),
            natural=True,
        )
    except TransitionError as error:
        return {"ok": False, "error": error.code}

    await _apply_transition_effects(effects)
    return {"ok": True}


def _store_current_media_token(
    media,
    *,
    round_key=None,
    spin_id: Optional[int] = None,
) -> tuple[str, dict]:
    media_id = secrets.token_urlsafe(16)
    info = create_media_token_info(
        media,
        app_state,
        expires_at=time.time() + MEDIA_TOKEN_TTL_SECONDS,
        round_key=round_key,
        spin_id=spin_id,
    )
    media_tokens[media_id] = info
    return media_id, info


def _store_or_reuse_media_token(
    media,
    *,
    round_key=None,
    spin_id: Optional[int] = None,
) -> tuple[str, dict]:
    expected_round_key = round_key if round_key is not None else current_round_key(app_state)
    expected_spin_id = (
        spin_id if spin_id is not None else app_state["wheel"].get("spin_id", 0)
    )
    _cleanup_expired_media_tokens()
    for media_id, info in media_tokens.items():
        if all(
            (
                info.get("presentation_kind") != "author",
                info.get("media_ref") == media.media_ref,
                info.get("round_key") == expected_round_key,
                info.get("spin_id") == expected_spin_id,
                _media_token_is_current(info),
            )
        ):
            return media_id, info
    return _store_current_media_token(
        media,
        round_key=expected_round_key,
        spin_id=expected_spin_id,
    )


def _expected_round_key(sector: int) -> Optional[tuple[int, str, int]]:
    if loaded_pack is None:
        return None
    try:
        question = loaded_pack.get_by_sector(sector)
    except (IndexError, ValueError):
        return None
    return (sector, question.type.value, 0)


def _round_prefetch_payload(sector: int, spin_id: int) -> dict:
    round_key = _expected_round_key(sector)
    assets = []
    for media in media_catalog_for_round(loaded_pack, round_key).values():
        media_id, info = _store_or_reuse_media_token(
            media,
            round_key=round_key,
            spin_id=spin_id,
        )
        assets.append(
            {
                "media_id": media_id,
                "type": info["type"],
                "bytes": Path(info["path"]).stat().st_size,
            }
        )
    return {"spin_id": spin_id, "assets": assets}


async def _emit_round_prefetch(sector: int, spin_id: int) -> None:
    payload = _round_prefetch_payload(sector, spin_id)
    if payload["assets"]:
        await _emit_to_active_game_clients("round_media_prefetch", payload)


def _store_current_author_media_token() -> Optional[dict]:
    author = current_author_media(loaded_pack, app_state)
    if author is None:
        return None

    _cleanup_expired_media_tokens()
    for media_id, info in media_tokens.items():
        if (
            info.get("presentation_kind") == "author"
            and _media_token_is_current(info)
        ):
            payload = {
                "media_id": media_id,
                **author.public_descriptor(),
            }
            if info.get("author_photo_asset_id"):
                payload["author_photo_asset_id"] = info["author_photo_asset_id"]
            return payload

    media_id = secrets.token_urlsafe(16)
    info = create_author_media_token_info(
        author,
        app_state,
        expires_at=time.time() + MEDIA_TOKEN_TTL_SECONDS,
    )
    author_photo_asset_id = _author_photo_asset_id(author.path)
    if author_photo_asset_id:
        info["author_photo_asset_id"] = author_photo_asset_id
    media_tokens[media_id] = info
    payload = {
        "media_id": media_id,
        **author.public_descriptor(),
    }
    if author_photo_asset_id:
        payload["author_photo_asset_id"] = author_photo_asset_id
    return payload


def _create_current_shared_media(media_id: str, info: dict) -> dict:
    has_next = False
    if info.get("presentation_kind") != "author":
        catalog = _get_current_media_catalog()
        has_next = next_media_in_section(catalog, info["media_ref"]) is not None
    return create_shared_media(media_id, info, has_next=has_next)


@sio.event
async def admin_resolve_media(sid, data):
    """
    Resolve an admin-only opaque media_ref to a secure media_id.
    Returns acknowledgement payload to the caller (admin).
    """
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    data = data if isinstance(data, dict) else {}

    phase = app_state["game"]["phase"]
    if phase not in (PHASE_QUESTION_READING, PHASE_DISCUSSION, PHASE_TEAM_ANSWER, PHASE_POST_ROUND):
        return {"ok": False, "error": f"bad_phase:{phase}"}
    if app_state["wheel"]["is_spinning"]:
        return {"ok": False, "error": "spinning"}
    if not app_state["game"]["round"]:
        return {"ok": False, "error": "no_round"}

    media_ref = (data.get("media_ref") or "").strip()
    if not media_ref:
        return {"ok": False, "error": "missing_media_ref"}

    media = _get_current_media_catalog().get(media_ref)
    if media is None:
        return {"ok": False, "error": "media_not_allowed"}
    if media.type not in ("image", "audio", "video"):
        return {"ok": False, "error": "unsupported_media_type"}

    # Create token bound to the current round context.
    _cleanup_expired_media_tokens()
    media_id, _info = _store_or_reuse_media_token(media)
    return {
        "ok": True,
        "media_id": media_id,
        **media.public_descriptor(),
    }


@sio.event
async def admin_share_media(sid, data):
    """Share resolved media_id to all clients (rendered instead of the table)."""
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    data = data if isinstance(data, dict) else {}
    phase = app_state["game"]["phase"]
    if phase not in (PHASE_QUESTION_READING, PHASE_DISCUSSION, PHASE_TEAM_ANSWER, PHASE_POST_ROUND):
        return {"ok": False, "error": f"bad_phase:{phase}"}
    if app_state["wheel"]["is_spinning"]:
        return {"ok": False, "error": "spinning"}
    if app_state["presentation"].get("blackbox") is not None:
        return {"ok": False, "error": "blackbox_active"}
    if not app_state["game"]["round"]:
        return {"ok": False, "error": "no_round"}

    media_id = (data.get("media_id") or "").strip()
    if not media_id:
        return {"ok": False, "error": "missing_media_id"}

    _cleanup_expired_media_tokens()
    info = media_tokens.get(media_id)
    if not info:
        await sio.emit(
            "admin_notification",
            {"type": "warning", "message": "Медиа устарело. Нажми превью ещё раз."},
            to=sid,
        )
        return {"ok": False, "error": "media_expired"}

    if not _media_token_is_current(info):
        media_tokens.pop(media_id, None)
        await sio.emit(
            "admin_notification",
            {"type": "warning", "message": "Медиа больше не относится к текущему вопросу."},
            to=sid,
        )
        return {"ok": False, "error": "media_not_current"}

    is_author = info.get("presentation_kind") == "author"
    if is_author and phase != PHASE_QUESTION_READING:
        return {
            "ok": False,
            "error": "author_bad_phase",
            "message": "Автора можно показывать только во время чтения вопроса",
        }

    previous = app_state["presentation"].get("shared_media")
    previous_id = previous.get("media_id") if previous else None
    app_state["presentation"]["shared_media"] = _create_current_shared_media(media_id, info)
    if previous_id and previous_id != media_id:
        previous_info = media_tokens.get(previous_id)
        if previous_info is None or previous_info.get("presentation_kind") != "author":
            media_tokens.pop(previous_id, None)
    display_name = media_display_name(info)
    add_log(
        (
            f"Автор показан игрокам: {display_name}"
            if is_author
            else f"Медиа показано игрокам: {display_name}"
        ),
        event_type="author_shown" if is_author else "media_shared",
        payload={
            "media_ref": info.get("media_ref"),
            "media_type": info.get("type"),
            "name": info.get("name"),
            "section": info.get("section"),
            **(
                {
                    "author": info.get("author_name"),
                    "city": info.get("author_city"),
                    "asset": info.get("author_asset"),
                }
                if is_author
                else {}
            ),
        },
    )
    cue_generation = None
    if claim_sector13_cue(app_state):
        cue_generation = _supersede_sound_fade(mode="normal")
        await emit_settings_update()
    await emit_state_update()
    # A concurrent Stop or card replacement must not leave a late cue behind.
    if (
        cue_generation is not None
        and global_settings["sound_control"]["generation"] == cue_generation
        and (app_state["presentation"]["shared_media"] or {}).get("media_id") == media_id
    ):
        await sio.emit("play_sound", {"sound": "sector13"})
    return {"ok": True}


@sio.event
async def admin_share_next_media(sid, data=None):
    """Replace shared media with the next item in the same source section."""
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    data = data if isinstance(data, dict) else {}

    phase = app_state["game"]["phase"]
    if phase not in (PHASE_QUESTION_READING, PHASE_DISCUSSION, PHASE_TEAM_ANSWER, PHASE_POST_ROUND):
        return {"ok": False, "error": f"bad_phase:{phase}"}
    if app_state["wheel"]["is_spinning"]:
        return {"ok": False, "error": "spinning"}
    if app_state["presentation"].get("blackbox") is not None:
        return {"ok": False, "error": "blackbox_active"}

    shared_media = app_state["presentation"].get("shared_media")
    expected_media_id = data.get("expected_media_id")
    if not isinstance(expected_media_id, str) or not expected_media_id:
        return {"ok": False, "error": "missing_expected_media_id"}
    if shared_media is None or shared_media.get("media_id") != expected_media_id:
        return {"ok": False, "error": "stale_current_media"}
    info = _get_current_shared_media_token_info()
    if info is None:
        return {"ok": False, "error": "no_current_media"}

    catalog = _get_current_media_catalog()
    next_media = next_media_in_section(catalog, info["media_ref"])
    if next_media is None:
        shared_media["has_next"] = False
        return {"ok": False, "error": "no_next_media"}

    next_id, next_info = _store_or_reuse_media_token(next_media)
    previous_id = shared_media["media_id"]
    app_state["presentation"]["shared_media"] = _create_current_shared_media(
        next_id,
        next_info,
    )
    media_tokens.pop(previous_id, None)
    add_log(
        f"Следующее медиа показано игрокам: {next_info['name']}",
        event_type="media_shared",
        payload={
            "media_ref": next_info.get("media_ref"),
            "media_type": next_info.get("type"),
            "name": next_info.get("name"),
            "section": next_info.get("section"),
        },
    )
    await emit_state_update()
    return {
        "ok": True,
        "media_id": next_id,
        **next_media.public_descriptor(),
    }


def _get_current_shared_media_token_info() -> Optional[dict]:
    shared_media = app_state["presentation"].get("shared_media")
    if not shared_media:
        return None
    media_id = shared_media.get("media_id")
    info = media_tokens.get(media_id)
    if not info or not _media_token_is_current(info, allow_expired=True):
        return None
    if info.get("media_ref") != shared_media.get("media_ref"):
        return None
    return info


async def _admin_media_playback_action(sid: str, action: str) -> None:
    if not await require_admin(sid):
        return

    shared_media = app_state["presentation"].get("shared_media")
    info = _get_current_shared_media_token_info()
    if shared_media is None or info is None:
        app_state["presentation"]["shared_media"] = None
        await sio.emit(
            "admin_notification",
            {"type": "warning", "message": "Сначала покажи актуальное медиа игрокам."},
            to=sid,
        )
        await emit_state_update()
        return

    try:
        if action == "play":
            changed = play_shared_media(
                shared_media,
                now_ms=int(time.time() * 1000),
            )
        elif action == "pause":
            changed = pause_shared_media(
                shared_media,
                now_ms=int(time.time() * 1000),
            )
        elif action == "stop":
            changed = stop_shared_media(shared_media)
        else:
            raise ValueError(f"Unknown media playback action: {action}")
    except MediaPlaybackError:
        await sio.emit(
            "admin_notification",
            {"type": "warning", "message": "Это медиа нельзя воспроизводить."},
            to=sid,
        )
        return

    # Any valid explicit playback command supersedes an older global fade, even
    # when the requested media state was already active. A Play restores sound;
    # Pause/Stop cancel pending all-sound completion without globally muting
    # unrelated game sounds.
    _supersede_sound_fade(mode="normal")
    await emit_settings_update()
    if changed:
        labels = {"play": "запущено", "pause": "на паузе", "stop": "остановлено"}
        add_log(
            f"Медиа {labels[action]}: {media_display_name(info)}",
            event_type="media_playback_changed",
            payload={
                "action": action,
                "media_ref": info.get("media_ref"),
                "media_type": info.get("type"),
                "name": info.get("name"),
            },
        )
        await emit_state_update()


@sio.event
async def admin_play_media(sid, data=None):
    await _admin_media_playback_action(sid, "play")


@sio.event
async def admin_pause_media(sid, data=None):
    await _admin_media_playback_action(sid, "pause")


@sio.event
async def admin_stop_media(sid, data=None):
    await _admin_media_playback_action(sid, "stop")


@sio.event
async def admin_media_ended(sid, data):
    """Accept natural completion from the host for the current play generation."""
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    data = data if isinstance(data, dict) else {}

    media_id = data.get("media_id")
    generation = data.get("playback_generation")
    if not isinstance(media_id, str) or not media_id:
        return {"ok": False, "error": "missing_media_id"}
    if not isinstance(generation, int) or isinstance(generation, bool) or generation < 0:
        return {"ok": False, "error": "invalid_generation"}

    shared_media = app_state["presentation"].get("shared_media")
    if shared_media is None or shared_media.get("media_id") != media_id:
        return {"ok": False, "error": "stale_media"}
    info = _get_current_shared_media_token_info()
    if info is None:
        return {"ok": False, "error": "media_not_current"}

    try:
        changed = complete_shared_media(
            shared_media,
            expected_generation=generation,
        )
    except MediaPlaybackError:
        return {"ok": False, "error": "unsupported_media_type"}
    if not changed:
        return {"ok": False, "error": "stale_playback"}

    add_log(
        f"Медиа завершено: {media_display_name(info)}",
        event_type="media_completed",
        payload={
            "media_ref": info.get("media_ref"),
            "media_type": info.get("type"),
            "name": info.get("name"),
        },
    )
    await emit_state_update()
    return {"ok": True}


@sio.event
async def admin_hide_media(sid, data=None):
    """Hide shared media for all clients."""
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    shared_media = app_state["presentation"].get("shared_media")
    app_state["presentation"]["shared_media"] = None
    is_author = bool(
        shared_media and shared_media.get("presentation_kind") == "author"
    )
    if shared_media and not is_author:
        media_tokens.pop(shared_media.get("media_id"), None)
    add_log(
        "Автор скрыт" if is_author else "Медиа скрыто",
        event_type="author_hidden" if is_author else "media_hidden",
    )
    await emit_state_update()
    return {"ok": True}


@sio.event
async def admin_start_discussion(sid, data=None):
    """Переход QUESTION_READING -> DISCUSSION."""
    if not await require_admin(sid):
        return
    round_ctx = app_state["game"]["round"] or {}
    kind = round_ctx.get("kind", "normal")
    seconds = BLITZ_DISCUSSION_SECONDS if kind in ("blitz", "superblitz") else NORMAL_DISCUSSION_SECONDS
    started_at_ms = _now_ms()
    deadline_ms = started_at_ms + seconds * 1000
    try:
        effects = transition_start_discussion(
            app_state,
            started_at_ms=started_at_ms,
            deadline_ms=deadline_ms,
        )
    except TransitionError as error:
        await _emit_transition_error(sid, error)
        return
    await _apply_transition_effects(effects)


@sio.event
async def admin_early_answer(sid, data=None):
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    payload = data if isinstance(data, dict) else {}
    return await _apply_strategy_action(
        sid,
        lambda: transition_early_answer(
            app_state,
            now_ms=_now_ms(),
            actor={"role": "host"},
            expected_generation=payload.get("timer_generation"),
        ),
    )


@sio.event
async def captain_early_answer(sid, data=None):
    actor = await _captain_actor_for_sid(sid)
    if actor is None:
        error = TransitionError("not_captain", "Действие доступно только капитану")
        await _emit_transition_error(sid, error)
        return {"ok": False, "error": error.code, "message": error.message}
    payload = data if isinstance(data, dict) else {}
    return await _apply_strategy_action(
        sid,
        lambda: transition_request_early_answer(
            app_state,
            now_ms=_now_ms(),
            actor=actor,
            expected_generation=payload.get("timer_generation"),
        ),
    )


async def _strategic_minute_action(sid, data, *, action, admin: bool) -> dict:
    if admin:
        if not await require_admin(sid):
            return {"ok": False, "error": "not_admin"}
        actor = {"role": "host"}
    else:
        actor = await _captain_actor_for_sid(sid)
        if actor is None:
            error = TransitionError("not_captain", "Действие доступно только капитану")
            await _emit_transition_error(sid, error)
            return {"ok": False, "error": error.code, "message": error.message}
    payload = data if isinstance(data, dict) else {}
    return await _apply_strategy_action(
        sid,
        lambda: action(
            app_state,
            now_ms=_now_ms(),
            actor=actor,
            expected_generation=payload.get("timer_generation"),
        ),
    )


@sio.event
async def admin_spend_earned_minute(sid, data=None):
    return await _strategic_minute_action(
        sid,
        data,
        action=transition_spend_earned_minute,
        admin=True,
    )


@sio.event
async def captain_spend_earned_minute(sid, data=None):
    return await _strategic_minute_action(
        sid,
        data,
        action=transition_spend_earned_minute,
        admin=False,
    )


@sio.event
async def admin_take_credit_minute(sid, data=None):
    return await _strategic_minute_action(
        sid,
        data,
        action=transition_take_credit_minute,
        admin=True,
    )


@sio.event
async def captain_take_credit_minute(sid, data=None):
    actor = await _captain_actor_for_sid(sid)
    if actor is None:
        error = TransitionError("not_captain", "Действие доступно только капитану")
        await _emit_transition_error(sid, error)
        return {"ok": False, "error": error.code, "message": error.message}
    payload = data if isinstance(data, dict) else {}
    return await _apply_strategy_action(
        sid,
        lambda: transition_request_credit_minute(
            app_state,
            now_ms=_now_ms(),
            actor=actor,
            expected_generation=payload.get("timer_generation"),
        ),
    )


@sio.event
async def admin_resolve_strategy_request(sid, data=None):
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    payload = data if isinstance(data, dict) else {}
    return await _apply_strategy_action(
        sid,
        lambda: transition_resolve_strategy_request(
            app_state,
            approve=payload.get("approve"),
            now_ms=_now_ms(),
        ),
    )


async def _schedule_repayment_action(sid, *, admin: bool) -> dict:
    if admin:
        if not await require_admin(sid):
            return {"ok": False, "error": "not_admin"}
        actor = {"role": "host"}
    else:
        actor = await _captain_actor_for_sid(sid)
        if actor is None:
            error = TransitionError("not_captain", "Действие доступно только капитану")
            await _emit_transition_error(sid, error)
            return {"ok": False, "error": error.code, "message": error.message}
    if admin:
        return await _apply_strategy_action(
            sid,
            lambda: transition_schedule_credit_repayment(app_state, actor=actor),
        )
    return await _apply_strategy_action(
        sid,
        lambda: transition_request_credit_repayment(
            app_state,
            now_ms=_now_ms(),
            actor=actor,
        ),
    )


@sio.event
async def admin_schedule_credit_repayment(sid, data=None):
    return await _schedule_repayment_action(sid, admin=True)


@sio.event
async def captain_schedule_credit_repayment(sid, data=None):
    return await _schedule_repayment_action(sid, admin=False)


@sio.event
async def admin_repayment_answer(sid, data=None):
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    return await _apply_strategy_action(
        sid,
        lambda: transition_repayment_answer(app_state),
    )


@sio.event
async def admin_team_answer(sid, data=None):
    """Переход DISCUSSION -> TEAM_ANSWER."""
    if not await require_admin(sid):
        return
    try:
        effects = transition_team_answer(app_state)
    except TransitionError as error:
        await _emit_transition_error(sid, error)
        return
    await _apply_transition_effects(effects)


@sio.event
async def admin_select_captain(sid, data):
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    payload = data if isinstance(data, dict) else {}
    found = _find_approved_participant(payload.get("participant_id"))
    if found is None:
        error = TransitionError(
            "participant_unavailable",
            "Участник не найден или ещё не допущен в игру",
        )
        await _emit_transition_error(sid, error)
        return {"ok": False, "error": error.code, "message": error.message}
    group, participant = found
    return await _apply_strategy_action(
        sid,
        lambda: transition_select_captain(
            app_state,
            participant_id=participant["id"],
            group_id=group["group_id"],
            name=participant["name"],
        ),
    )


@sio.event
async def admin_clear_captain(sid, data=None):
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    return await _apply_strategy_action(
        sid,
        lambda: transition_clear_captain(app_state, reason="live_ops"),
    )


@sio.event
async def admin_select_respondent(sid, data):
    """Select one approved physical participant for the current question part."""
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    payload = data if isinstance(data, dict) else {}
    found = _find_approved_participant(payload.get("participant_id"))
    if found is None:
        error = TransitionError(
            "participant_unavailable",
            "Участник не найден или ещё не допущен к игре",
        )
        await _emit_transition_error(sid, error)
        return {"ok": False, "error": error.code, "message": error.message}

    group, participant = found
    try:
        effects = transition_select_respondent(
            app_state,
            participant_id=participant["id"],
            group_id=group["group_id"],
            name=participant["name"],
        )
    except TransitionError as error:
        await _emit_transition_error(sid, error)
        return {"ok": False, "error": error.code, "message": error.message}
    await _apply_transition_effects(effects)
    return {"ok": True}


@sio.event
async def admin_ten_seconds(sid, data=None):
    """
    Force 10 seconds left: play warning signal to everyone and reset timer to 10 seconds.
    Allowed only in DISCUSSION.
    """
    if not await require_admin(sid):
        return
    deadline_ms = int(time.time() * 1000) + TEN_SECONDS * 1000
    try:
        effects = transition_ten_seconds(app_state, deadline_ms=deadline_ms)
    except TransitionError as error:
        await _emit_transition_error(sid, error)
        return
    await _apply_transition_effects(effects)

@sio.event
async def admin_sound(sid, data):
    if not await require_admin(sid):
        return
    
    _supersede_sound_fade(mode="normal")
    add_log(
        f"Звук: {sound_label(data.get('sound'))}",
        event_type="sound_played",
        payload={"sound": data.get("sound")},
    )
    await emit_settings_update()
    await sio.emit('play_sound', data)

async def _update_volume(sid, data, *, setting: str):
    if not await require_admin(sid) or not isinstance(data, dict):
        return
    raw_volume = data.get("volume")
    if isinstance(raw_volume, bool):
        return
    try:
        volume = float(raw_volume)
    except (TypeError, ValueError, OverflowError):
        return
    if not math.isfinite(volume):
        return
    global_settings[setting] = max(0.0, min(1.0, volume))
    await emit_settings_update()


@sio.event
async def admin_volume(sid, data=None):
    await _update_volume(sid, data, setting="volume")


@sio.event
async def admin_media_volume(sid, data=None):
    await _update_volume(sid, data, setting="media_volume")

@sio.event
async def admin_stop_sounds(sid):
    if not await require_admin(sid):
        return

    media_stopped = False
    try:
        media_stopped = stop_shared_media(
            app_state["presentation"].get("shared_media")
        )
    except MediaPlaybackError:
        pass
    blackbox_stopped = clear_blackbox_presentation(app_state)

    _supersede_sound_fade(mode="stopped")
    add_log("Звук остановлен", event_type="sounds_stopped")
    await emit_settings_update()
    await sio.emit('stop_sound')
    if media_stopped or blackbox_stopped:
        await emit_state_update()


@sio.event
async def admin_fade_sounds(sid, data=None):
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}

    generation = begin_fade(
        global_settings["sound_control"],
        now_ms=_now_ms(),
        duration_ms=FADE_DURATION_MS,
    )
    add_log(
        "Затухание звука: 3 сек.",
        event_type="sounds_faded",
        payload={"duration_ms": FADE_DURATION_MS},
    )
    await emit_settings_update()
    await emit_state_update()
    await asyncio.sleep(FADE_DURATION_MS / 1000)

    # A later Play, Stop, Silence, spin, effect, or Fade advances generation.
    # The obsolete coroutine must not stop any sound from that later command.
    if not complete_fade(
        global_settings["sound_control"],
        generation=generation,
    ):
        return {"ok": True, "completed": False}

    media_stopped = False
    try:
        media_stopped = stop_shared_media(
            app_state["presentation"].get("shared_media")
        )
    except MediaPlaybackError:
        pass
    blackbox_stopped = clear_blackbox_presentation(app_state)

    await sio.emit("stop_sound")
    await emit_settings_update()
    if media_stopped or blackbox_stopped:
        await emit_state_update()
    return {"ok": True, "completed": True}

@sio.event
async def admin_kick(sid, data):
    """Disconnect and remove one entire participant group."""
    global players_list
    
    if not await require_admin(sid):
        return
    
    payload = data if isinstance(data, dict) else {}
    group_id = payload.get('group_id')
    if not group_id:
        return
    
    group = next(
        (
            record for record in players_list
            if record.get('group_id') == group_id and record.get('role') == 'player'
        ),
        None,
    )
    if not group:
        return
    
    player_sid = group['sid']
    
    # Удаляем из списка
    players_list = [
        record for record in players_list
        if record.get('group_id') != group_id
    ]
    
    add_log(
        f"{group['name']} отключены ведущим",
        event_type="player_kicked",
        payload={
            "group_id": group_id,
            "participants": [dict(item) for item in group["participants"]],
        },
    )
    logger.info("Participant group %s kicked by admin", group_id)
    captain_effects = transition_clear_captain(
        app_state,
        expected_group_id=group_id,
        reason="player_kicked",
    )
    
    # Отправляем игроку событие что его кикнули
    # Не отключаем сокет программно — пусть клиент сам переподключится
    await sio.emit('kicked', {'message': 'Вы были отключены ведущим'}, to=player_sid)
    
    await broadcast_players()
    if captain_effects.events:
        await _apply_transition_effects(captain_effects)

@sio.event
async def admin_log(sid, data):
    if not await require_admin(sid):
        return
    
    msg = data.get('message')
    if msg:
        add_log(msg, event_type="admin_note")
        await emit_state_update()


def _journal_error_payload(error: JournalError) -> dict:
    logger.warning("Rejected game journal action: %s", error)
    return {"ok": False, "error": "invalid_journal_action", "message": str(error)}


def _personal_question_by_id(question_id: object):
    if loaded_pack is None or not isinstance(question_id, str):
        return None
    return next(
        (
            question
            for question in loaded_pack.personal_questions
            if question.id == question_id
        ),
        None,
    )


async def _apply_award_action(
    sid: str,
    action: Callable[[], tuple[GameEvent, ...]],
) -> dict:
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    try:
        events = action()
    except AwardVotingError as error:
        await _emit_transition_error(sid, error)
        return {"ok": False, "error": error.code, "message": error.message}
    await _apply_transition_effects(TransitionEffects(events=events))
    return {"ok": True, "award": admin_award_snapshot(app_state)}


@sio.event
async def admin_set_award_mode(sid, data):
    payload = data if isinstance(data, dict) else {}
    return await _apply_award_action(
        sid,
        lambda: set_award_mode(app_state, payload.get("mode")),
    )


@sio.event
async def admin_mark_personal_question(sid, data):
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    if app_state["game"]["phase"] == PHASE_LOGIN:
        return {
            "ok": False,
            "error": "meeting_not_started",
            "message": "Сначала начните встречу",
        }

    payload = data if isinstance(data, dict) else {}
    question = _personal_question_by_id(payload.get("question_id"))
    if question is None:
        return {
            "ok": False,
            "error": "personal_question_not_found",
            "message": "Личный вопрос не найден",
        }
    if question.id in personal_question_meeting_marks:
        return {
            "ok": False,
            "error": "personal_question_already_marked",
            "message": "Этот вопрос уже отмечен заданным",
        }
    historical_ids = {
        item["question_id"] for item in game_journal.personal_question_history()
    }
    if question.id in historical_ids:
        return {
            "ok": False,
            "error": "personal_question_already_asked",
            "message": "Этот вопрос уже задавали в обычной игре",
        }

    found = _find_approved_participant(payload.get("participant_id"))
    if found is None:
        return {
            "ok": False,
            "error": "participant_unavailable",
            "message": "Участник не найден или ещё не допущен",
        }
    group, participant = found
    event_payload = {
        "question_id": question.id,
        "text": question.text,
        "participant_id": participant["id"],
        "group_id": group["group_id"],
        "name": participant["name"],
    }
    try:
        event = game_journal.record_event(
            "personal_question_asked",
            f"Личный вопрос задан: {participant['name']}",
            event_payload,
        )
    except JournalError as error:
        return _journal_error_payload(error)
    personal_question_meeting_marks[question.id] = {
        **event_payload,
        "asked_at": event["occurred_at"],
        "session_id": event["session_id"],
        "sequence_number": event["sequence_number"],
    }
    await _emit_personal_questions_to_admins()
    return {"ok": True, "personal_questions": _personal_questions_payload()}


@sio.event
async def admin_unmark_personal_question(sid, data):
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    if app_state["game"]["phase"] == PHASE_LOGIN:
        return {
            "ok": False,
            "error": "meeting_not_started",
            "message": "Сначала начните встречу",
        }

    payload = data if isinstance(data, dict) else {}
    question = _personal_question_by_id(payload.get("question_id"))
    if question is None:
        return {
            "ok": False,
            "error": "personal_question_not_found",
            "message": "Личный вопрос не найден",
        }
    mark = personal_question_meeting_marks.get(question.id)
    if mark is None:
        return {
            "ok": False,
            "error": "personal_question_not_marked",
            "message": "У вопроса нет отметки текущей встречи",
        }
    event_payload = {
        "question_id": question.id,
        "text": question.text,
        "participant_id": mark["participant_id"],
        "group_id": mark["group_id"],
        "name": mark["name"],
        "asked_session_id": mark["session_id"],
        "asked_sequence_number": mark["sequence_number"],
    }
    try:
        game_journal.record_event(
            "personal_question_unasked",
            f"Отметка личного вопроса отменена: {mark['name']}",
            event_payload,
        )
    except JournalError as error:
        return _journal_error_payload(error)
    personal_question_meeting_marks.pop(question.id, None)
    await _emit_personal_questions_to_admins()
    return {"ok": True, "personal_questions": _personal_questions_payload()}


@sio.event
async def admin_start_award_voting(sid, data=None):
    return await _apply_award_action(sid, lambda: start_award_voting(app_state))


@sio.event
async def admin_record_award_vote(sid, data):
    payload = data if isinstance(data, dict) else {}
    return await _apply_award_action(
        sid,
        lambda: record_award_vote(
            app_state,
            voter_id=payload.get("voter_id"),
            candidate_id=payload.get("candidate_id"),
        ),
    )


@sio.event
async def admin_finalize_award_voting(sid, data=None):
    payload = data if isinstance(data, dict) else {}
    return await _apply_award_action(
        sid,
        lambda: finalize_award_voting(
            app_state,
            winner_candidate_id=payload.get("winner_candidate_id"),
        ),
    )


@sio.event
async def admin_get_game_history(sid, data=None):
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    payload = data if isinstance(data, dict) else {}
    requested_mode = payload.get("mode", MODE_REGULAR)
    session_mode = None if requested_mode == "all" else requested_mode
    try:
        return {
            "ok": True,
            "history": game_journal.snapshot(
                mode=session_mode, page=payload.get("page", 1),
            ),
        }
    except JournalError as error:
        return _journal_error_payload(error)


@sio.event
async def admin_get_game_session(sid, data):
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    payload = data if isinstance(data, dict) else {}
    try:
        return {
            "ok": True,
            "detail": game_journal.get_session(payload.get("session_id")),
        }
    except JournalError as error:
        return _journal_error_payload(error)


@sio.event
async def admin_get_current_game_mode(sid, data=None):
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    return {"ok": True, "mode": game_journal.current_mode()}


@sio.event
async def admin_set_current_game_mode(sid, data):
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    payload = data if isinstance(data, dict) else {}
    try:
        mode = game_journal.set_current_mode(payload.get("mode"))
        await _emit_current_game_mode_to_admins()
        await _emit_personal_questions_to_admins()
        return {"ok": True, "mode": mode}
    except JournalError as error:
        return _journal_error_payload(error)


@sio.event
async def admin_set_game_session_mode(sid, data):
    if not await require_admin(sid):
        return {"ok": False, "error": "not_admin"}
    payload = data if isinstance(data, dict) else {}
    try:
        mode = game_journal.set_session_mode(
            payload.get("session_id"),
            payload.get("mode"),
        )
        await _emit_current_game_mode_to_admins()
        await _emit_personal_questions_to_admins()
        return {"ok": True, "mode": mode, "history": game_journal.snapshot()}
    except JournalError as error:
        return _journal_error_payload(error)

@sio.event
async def admin_reset(sid):
    if not await require_admin(sid):
        return

    effects = _reset_game_with_award()
    await _apply_transition_effects(effects)
