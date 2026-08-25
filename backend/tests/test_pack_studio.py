from __future__ import annotations

import hashlib
import json
from pathlib import Path
import uuid

from PIL import Image
import pytest

import pack_studio.project as project_module
from pack_studio.project import (
    LARGE_ASSET_WARNING_BYTES,
    LARGE_PACK_WARNING_BYTES,
    MANIFEST_FILENAME,
    PackStudioError,
    PackStudioProject,
    validate_project_paths,
)
from pack_studio.imaging import ImageMetrics
from pack_studio.server import valid_session_token
from questions import parse_question_pack


def _write_image(path: Path, *, size: tuple[int, int], color: tuple[int, int, int]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    image = Image.new("RGB", size, color)
    image.save(path, quality=96)


def _question_markdown(
    sector: int,
    *,
    author_photo: str | None = None,
    media: str | None = None,
) -> str:
    fields = [
        "---",
        f"id: {uuid.UUID(int=sector)}",
        f"title: Вопрос {sector}",
        f"author: Автор {sector}",
    ]
    if author_photo:
        fields.append(f"author_photo: {author_photo}")
    fields.extend(("---", "", "# Вопрос", "", f"Текст вопроса {sector}."))
    if media:
        fields.extend(("", f"![Схема]({media})"))
    fields.extend(("", "# Ответ", "", f"Ответ {sector}."))
    return "\n".join(fields) + "\n"


def _make_pack(root: Path) -> Path:
    root.mkdir()
    for sector in range(1, 14):
        folder = root / f"{sector:02d}"
        folder.mkdir()
        author_photo = "author.jpg" if sector == 1 else None
        media = "media/diagram.png" if sector == 2 else None
        (folder / "question.md").write_text(
            _question_markdown(
                sector,
                author_photo=author_photo,
                media=media,
            ),
            encoding="utf-8",
        )
    _write_image(root / "01" / "author.jpg", size=(2400, 3000), color=(40, 80, 130))
    _write_image(root / "02" / "media" / "diagram.png", size=(2000, 1200), color=(245, 245, 238))
    parse_question_pack(root)
    return root


@pytest.fixture
def studio_project(tmp_path: Path):
    source = _make_pack(tmp_path / "source")
    project = PackStudioProject(source, tmp_path / "output")
    try:
        yield project
    finally:
        project.close()


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def test_project_paths_must_not_overlap(tmp_path: Path) -> None:
    source = _make_pack(tmp_path / "source")

    with pytest.raises(PackStudioError, match="совпадать"):
        validate_project_paths(source, source)
    with pytest.raises(PackStudioError, match="внутри него"):
        validate_project_paths(source, source / "optimized")
    with pytest.raises(PackStudioError, match="внутри output"):
        validate_project_paths(source, tmp_path)


def test_nonempty_foreign_output_is_refused(tmp_path: Path) -> None:
    source = _make_pack(tmp_path / "source")
    output = tmp_path / "output"
    output.mkdir()
    (output / "foreign.txt").write_text("do not overwrite", encoding="utf-8")

    with pytest.raises(PackStudioError, match="не принадлежит"):
        PackStudioProject(source, output)

    assert (output / "foreign.txt").read_text(encoding="utf-8") == "do not overwrite"


def test_symlink_images_are_refused_instead_of_rewriting_wrong_target(
    tmp_path: Path,
) -> None:
    source = _make_pack(tmp_path / "source")
    shared = source / "shared.jpg"
    (source / "01" / "author.jpg").replace(shared)
    (source / "01" / "author.jpg").symlink_to("../shared.jpg")

    with pytest.raises(PackStudioError, match="symlink-изображения"):
        PackStudioProject(source, tmp_path / "output")


def test_source_git_metadata_is_not_hashed_or_copied(tmp_path: Path) -> None:
    source = _make_pack(tmp_path / "source")
    git_object = source / ".git" / "objects" / "debug-object"
    git_object.parent.mkdir(parents=True)
    git_object.write_bytes(b"local version-control data")
    digest_before = project_module._tree_sha256(source)
    git_object.write_bytes(b"changed version-control data")

    project = PackStudioProject(source, tmp_path / "output")
    try:
        assert project_module._tree_sha256(source) == digest_before
        assert not (project.output / ".git").exists()
    finally:
        project.close()


def test_discovers_used_images_and_generates_role_specific_recommendations(
    studio_project: PackStudioProject,
) -> None:
    summary = studio_project.summary()

    assert summary["total"] == 2
    assets = {asset["path"]: asset for asset in summary["assets"]}
    assert assets["01/author.jpg"]["roles"] == ["author"]
    assert assets["01/author.jpg"]["recommended"] == "compact"
    assert assets["02/media/diagram.png"]["roles"] == ["question"]
    assert assets["02/media/diagram.png"]["recommended"] in {
        "lossless",
        "careful",
        "compact",
    }
    assert set(assets["01/author.jpg"]["variants"]) == {
        "lossless",
        "careful",
        "compact",
    }
    assert assets["01/author.jpg"]["variants"]["compact"]["height"] == 1280
    assert assets["02/media/diagram.png"]["variants"]["careful"]["width"] == 2000
    recommended = assets["02/media/diagram.png"]["recommended"]
    assert (
        assets["02/media/diagram.png"]["variants"][recommended]["bytes"]
        <= assets["02/media/diagram.png"]["original"]["bytes"]
    )


def test_selected_output_budget_tracks_pending_and_warns_without_blocking(
    studio_project: PackStudioProject,
) -> None:
    first, second = studio_project.assets
    first.original = ImageMetrics(width=10, height=10, bytes=LARGE_ASSET_WARNING_BYTES + 1)
    second.original = ImageMetrics(
        width=10,
        height=10,
        bytes=LARGE_PACK_WARNING_BYTES,
    )

    summary = studio_project.summary()

    assert summary["complete"] is False
    assert summary["budget"]["pending_count"] == 2
    assert summary["budget"]["total_bytes"] == (
        LARGE_ASSET_WARNING_BYTES + 1 + LARGE_PACK_WARNING_BYTES
    )
    assert summary["budget"]["largest_asset"]["asset_id"] == second.id
    assert {warning["code"] for warning in summary["budget"]["warnings"]} == {
        "large_assets",
        "large_pack",
    }
    assert summary["budget"]["transfer_seconds_at_1_mbps"] == round(
        summary["budget"]["total_bytes"] * 8 / 1_000_000,
        1,
    )

    first.decision = "compact"
    reduced = studio_project.summary()["budget"]

    assert reduced["total_bytes"] == (
        first.candidates["compact"].metrics.bytes + LARGE_PACK_WARNING_BYTES
    )
    assert reduced["pending_count"] == 1


def test_partial_decisions_update_valid_output_and_complete_build(
    studio_project: PackStudioProject,
) -> None:
    assets = studio_project.assets
    author = next(asset for asset in assets if "author" in asset.roles)
    question = next(asset for asset in assets if "question" in asset.roles)
    source_hashes = {
        asset.relative_path: _sha256(asset.source_path)
        for asset in assets
    }

    with pytest.raises(PackStudioError, match="каждого изображения"):
        studio_project.build()

    studio_project.set_decision(author.id, "compact")
    assert _sha256(studio_project.output / author.relative_path) == _sha256(
        author.candidates["compact"].path
    )
    parse_question_pack(studio_project.output)

    studio_project.set_decision(question.id, "original")
    result = studio_project.build()

    assert result["complete"] is True
    assert result["reviewed"] == 2
    assert _sha256(studio_project.output / question.relative_path) == _sha256(
        question.source_path
    )
    assert parse_question_pack(studio_project.output).fingerprint == studio_project.pack.fingerprint
    assert {
        asset.relative_path: _sha256(asset.source_path)
        for asset in assets
    } == source_hashes


def test_click_decisions_do_not_rehash_the_complete_pack(
    studio_project: PackStudioProject,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = 0
    original_tree_sha256 = project_module._tree_sha256

    def counted_tree_sha256(root: Path) -> str:
        nonlocal calls
        calls += 1
        return original_tree_sha256(root)

    monkeypatch.setattr(project_module, "_tree_sha256", counted_tree_sha256)
    for asset in studio_project.assets:
        studio_project.set_decision(asset.id, "original")

    assert calls == 0
    studio_project.build()
    assert calls == 1


def test_resume_keeps_only_decisions_for_unchanged_sources(tmp_path: Path) -> None:
    source = _make_pack(tmp_path / "source")
    output = tmp_path / "output"
    first = PackStudioProject(source, output)
    author = next(asset for asset in first.assets if "author" in asset.roles)
    question = next(asset for asset in first.assets if "question" in asset.roles)
    first.set_decision(author.id, "compact")
    first.set_decision(question.id, "original")
    first.close()

    _write_image(source / author.relative_path, size=(1800, 1200), color=(180, 30, 40))
    resumed = PackStudioProject(source, output)
    try:
        decisions = {asset.relative_path.as_posix(): asset.decision for asset in resumed.assets}
        assert decisions[author.relative_path.as_posix()] is None
        assert decisions[question.relative_path.as_posix()] == "original"
        assert _sha256(output / author.relative_path) == _sha256(source / author.relative_path)
    finally:
        resumed.close()


def test_source_change_during_session_blocks_decision(studio_project: PackStudioProject) -> None:
    asset = studio_project.assets[0]
    asset.source_path.write_bytes(asset.source_path.read_bytes() + b"changed")

    with pytest.raises(PackStudioError, match="изменился во время работы"):
        studio_project.set_decision(asset.id, "original")


def test_manifest_does_not_expose_absolute_source_path(studio_project: PackStudioProject) -> None:
    manifest_text = (studio_project.output / MANIFEST_FILENAME).read_text(encoding="utf-8")
    manifest = json.loads(manifest_text)

    assert str(studio_project.source) not in manifest_text
    assert manifest["source_name"] == studio_project.source.name
    assert len(manifest["source_id"]) == 64


def test_api_session_token_prefers_header_and_rejects_unknown_values(
    studio_project: PackStudioProject,
) -> None:
    expected = studio_project.session_token

    assert valid_session_token(expected, query=expected, header=None) is True
    assert valid_session_token(expected, query=None, header=expected) is True
    assert valid_session_token(expected, query=None, header=None) is False
    assert valid_session_token(expected, query="wrong", header=None) is False
    assert valid_session_token(expected, query=expected, header="wrong") is False
