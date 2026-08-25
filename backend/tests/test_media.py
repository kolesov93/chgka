from pathlib import Path

import pytest

from media import (
    MediaPlaybackError,
    complete_shared_media,
    create_author_media_token_info,
    create_media_token_info,
    create_shared_media,
    current_author_media,
    current_media_catalog,
    media_catalog_for_round,
    media_token_is_current,
    next_media_in_section,
    pause_shared_media,
    play_shared_media,
    stop_shared_media,
)
from questions import Media, MediaType, Question, QuestionPack, QuestionType, parse_question_pack
from state import PHASE_PRE_ROUND, PHASE_QUESTION_READING, create_initial_app_state


SAMPLE_PACK = Path(__file__).parent.parent.parent / "fixtures" / "sample_questions"


def _active_state(*, sector=3, kind="normal", part_index=0, spin_id=4):
    state = create_initial_app_state(phase=PHASE_QUESTION_READING)
    state["game"]["round"] = {"sector": sector, "kind": kind}
    if kind in ("blitz", "superblitz"):
        state["game"]["round"]["part_index"] = part_index
    state["wheel"]["spin_id"] = spin_id
    return state


def _question(title, *, media=None, qtype=QuestionType.NORMAL, parts=None):
    return Question(
        id=title,
        title=title,
        question_html="question",
        answer_html="answer" if qtype == QuestionType.NORMAL else None,
        media=media or [],
        type=qtype,
        parts=parts or [],
    )


def _media(path, *, ref, section="question", order=0):
    return Media(
        type=MediaType.AUDIO,
        path=path,
        section=section,
        order=order,
        ref=ref,
    )


def test_sample_question_03_exposes_one_question_audio_descriptor():
    pack = parse_question_pack(SAMPLE_PACK)
    state = _active_state(sector=3)

    catalog = current_media_catalog(pack, state)

    assert len(catalog) == 1
    descriptor = next(iter(catalog.values()))
    assert descriptor.type == "audio"
    assert descriptor.section == "question"
    assert descriptor.scope == "round"
    assert descriptor.order == 0
    assert descriptor.name == "melody.mp3"


def test_normal_author_descriptor_uses_pack_photo_and_optional_city():
    pack = parse_question_pack(SAMPLE_PACK)
    state = _active_state(sector=3)

    author = current_author_media(pack, state)

    assert author is not None
    assert author.media_ref == f"author:{pack.get_by_sector(3).id}"
    assert author.path == pack.get_by_sector(3).author_photo
    assert author.scope == "round"
    assert author.name == "Андрей Козлов"
    assert author.city == "Казань"
    assert author.asset == "photo"
    assert author.media_ref not in current_media_catalog(pack, state)
    assert author.public_descriptor() == {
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


def test_blitz_author_is_bound_to_exact_part_and_missing_photo_uses_fallback():
    pack = parse_question_pack(SAMPLE_PACK)
    state = _active_state(sector=4, kind="blitz", part_index=0, spin_id=8)

    first = current_author_media(pack, state)
    token = create_author_media_token_info(first, state, expires_at=200.0)

    assert first is not None
    assert first.scope == "part"
    assert first.asset == "photo"
    assert media_token_is_current(token, pack, state, now_ts=100.0)

    state["game"]["round"]["part_index"] = 1
    second = current_author_media(pack, state)

    assert second is not None
    assert second.media_ref != first.media_ref
    assert second.scope == "part"
    assert second.name == "Ольга Петрова"
    assert second.path is None
    assert second.asset == "fallback"
    assert not media_token_is_current(token, pack, state, now_ts=100.0)


def test_author_token_rejects_expiry_and_new_spin():
    pack = parse_question_pack(SAMPLE_PACK)
    state = _active_state(sector=3, spin_id=4)
    author = current_author_media(pack, state)
    token = create_author_media_token_info(author, state, expires_at=200.0)

    assert media_token_is_current(token, pack, state, now_ts=199.0)
    assert not media_token_is_current(token, pack, state, now_ts=200.0)
    assert media_token_is_current(
        token,
        pack,
        state,
        now_ts=200.0,
        allow_expired=True,
    )

    state["wheel"]["spin_id"] = 5
    assert not media_token_is_current(token, pack, state, now_ts=100.0)


def test_sector_thirteen_uses_static_special_asset():
    pack = parse_question_pack(SAMPLE_PACK)
    state = _active_state(sector=13)

    author = current_author_media(pack, state)

    assert author is not None
    assert author.path is None
    assert author.name == "13-й сектор"
    assert author.city is None
    assert author.asset == "sector13"


def test_blitz_catalog_contains_intro_and_current_part_only(tmp_path):
    top_lead = _media(
        tmp_path / "top-lead.mp3",
        ref="top-lead",
        section="lead_in",
    )
    top = _media(tmp_path / "top.mp3", ref="top")
    part_lead = _media(
        tmp_path / "part-lead.mp3",
        ref="part-lead",
        section="lead_in",
    )
    part_zero = _media(tmp_path / "part-zero.mp3", ref="part-zero")
    part_one = _media(tmp_path / "part-one.mp3", ref="part-one")
    blitz = _question(
        "Blitz",
        media=[top_lead, top],
        qtype=QuestionType.BLITZ,
        parts=[
            _question("Part 1", media=[part_lead, part_zero]),
            _question("Part 2", media=[part_one]),
            _question("Part 3"),
        ],
    )
    pack = QuestionPack(
        questions=[_question(f"Q{i}") for i in range(1, 4)]
        + [blitz]
        + [_question(f"Q{i}") for i in range(5, 14)],
        path=tmp_path,
    )
    state = _active_state(sector=4, kind="blitz", part_index=0)

    catalog = current_media_catalog(pack, state)

    assert set(catalog) == {"top-lead", "top", "part-lead", "part-zero"}
    assert catalog["top-lead"].scope == "round"
    assert catalog["top-lead"].section == "round_lead_in"
    assert catalog["top"].scope == "round"
    assert catalog["top"].section == "intro"
    assert catalog["part-lead"].scope == "part"
    assert catalog["part-lead"].section == "lead_in"
    assert catalog["part-zero"].scope == "part"

    token = create_media_token_info(
        catalog["part-zero"],
        state,
        expires_at=200.0,
    )
    assert media_token_is_current(token, pack, state, now_ts=100.0)

    state["game"]["round"]["part_index"] = 1
    assert not media_token_is_current(token, pack, state, now_ts=100.0)


def test_token_rejects_expiry_and_reused_round_after_new_spin():
    pack = parse_question_pack(SAMPLE_PACK)
    state = _active_state(sector=3, spin_id=4)
    descriptor = next(iter(current_media_catalog(pack, state).values()))
    token = create_media_token_info(descriptor, state, expires_at=200.0)

    assert media_token_is_current(token, pack, state, now_ts=199.0)

    token["section"] = "answer"
    assert not media_token_is_current(token, pack, state, now_ts=100.0)
    token["section"] = "question"

    assert not media_token_is_current(token, pack, state, now_ts=200.0)
    assert media_token_is_current(
        token,
        pack,
        state,
        now_ts=200.0,
        allow_expired=True,
    )

    state["wheel"]["spin_id"] = 5
    assert not media_token_is_current(token, pack, state, now_ts=100.0)


def test_selected_spin_token_becomes_the_same_current_round_token():
    pack = parse_question_pack(SAMPLE_PACK)
    state = create_initial_app_state(phase=PHASE_PRE_ROUND)
    state["wheel"].update(
        {
            "spin_id": 9,
            "is_spinning": True,
            "playing_sector": 2,
        }
    )
    round_key = (2, "normal", 0)
    descriptor = next(iter(media_catalog_for_round(pack, round_key).values()))
    token = create_media_token_info(
        descriptor,
        state,
        expires_at=200.0,
        round_key=round_key,
        spin_id=9,
    )

    assert media_token_is_current(token, pack, state, now_ts=100.0)

    state["wheel"]["is_spinning"] = False
    state["game"]["round"] = {"sector": 2, "kind": "normal"}
    assert media_token_is_current(token, pack, state, now_ts=100.0)

    state["wheel"]["spin_id"] = 10
    assert not media_token_is_current(token, pack, state, now_ts=100.0)


def test_shared_author_keeps_only_presentation_metadata_and_has_no_next_item():
    shared = create_shared_media(
        "author-token",
        {
            "media_ref": "author:question-id",
            "type": "image",
            "section": "author",
            "name": "Елена Орлова",
            "presentation_kind": "author",
            "author_name": "Елена Орлова",
            "author_city": "Минск",
            "author_asset": "photo",
            "has_photo": True,
            "author_photo_asset_id": "asset-id",
        },
    )

    assert shared["presentation_kind"] == "author"
    assert shared["author_name"] == "Елена Орлова"
    assert shared["author_city"] == "Минск"
    assert shared["author_asset"] == "photo"
    assert shared["has_photo"] is True
    assert shared["author_photo_asset_id"] == "asset-id"
    assert shared["has_next"] is False


def test_audio_play_pause_resume_and_stop_use_server_time():
    shared = create_shared_media(
        "token",
        {
            "media_ref": "audio-ref",
            "type": "audio",
            "section": "question",
            "name": "melody.mp3",
        },
    )

    assert play_shared_media(shared, now_ms=1_000)
    assert shared["playback_state"] == "playing"
    assert shared["started_at_ms"] == 1_000
    assert shared["playback_generation"] == 1

    assert pause_shared_media(shared, now_ms=2_250)
    assert shared["playback_state"] == "paused"
    assert shared["position_ms"] == 1_250
    assert shared["started_at_ms"] is None
    assert shared["playback_generation"] == 2

    assert play_shared_media(shared, now_ms=5_000)
    assert shared["started_at_ms"] == 3_750
    assert shared["playback_generation"] == 3

    assert not complete_shared_media(shared, expected_generation=1)
    assert shared["playback_state"] == "playing"

    assert complete_shared_media(shared, expected_generation=3)
    assert shared["playback_state"] == "stopped"
    assert shared["position_ms"] == 0
    assert shared["playback_generation"] == 4

    assert play_shared_media(shared, now_ms=6_000)

    assert stop_shared_media(shared)
    assert shared["playback_state"] == "stopped"
    assert shared["position_ms"] == 0
    assert shared["started_at_ms"] is None


def test_next_media_stays_in_the_same_section_and_does_not_wrap():
    pack = parse_question_pack(SAMPLE_PACK)
    state = _active_state(sector=2)
    catalog = current_media_catalog(pack, state)
    question_media = sorted(
        (media for media in catalog.values() if media.section == "question"),
        key=lambda media: media.order,
    )
    answer_media = next(
        media for media in catalog.values() if media.section == "answer"
    )

    assert len(question_media) == 2
    assert next_media_in_section(catalog, question_media[0].media_ref) == question_media[1]
    assert next_media_in_section(catalog, question_media[1].media_ref) is None
    assert next_media_in_section(catalog, answer_media.media_ref) is None
    assert next_media_in_section(catalog, "unknown") is None


def test_image_cannot_use_playback_actions():
    shared = create_shared_media(
        "token",
        {
            "media_ref": "image-ref",
            "type": "image",
            "section": "question",
            "name": "image.jpg",
        },
    )

    with pytest.raises(MediaPlaybackError) as error:
        play_shared_media(shared, now_ms=1_000)

    assert error.value.code == "unsupported_media_type"
