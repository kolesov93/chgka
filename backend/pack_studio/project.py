"""Safe pack discovery, decisions, resume and output assembly."""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import tempfile
from typing import Any

from questions import MediaType, Question, QuestionPack, parse_question_pack

from .imaging import (
    PROFILE_LABELS,
    Candidate,
    ImageMetrics,
    generate_candidates,
    generate_diff,
    inspect_image,
)


MANIFEST_FILENAME = ".chgka-pack-studio.json"
MANIFEST_VERSION = 1
VALID_CHOICES = {"original", *PROFILE_LABELS}
IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png"}
LARGE_ASSET_WARNING_BYTES = 1024 * 1024
LARGE_PACK_WARNING_BYTES = 10 * 1024 * 1024
WEAK_NETWORK_BITS_PER_SECOND = 1_000_000


class PackStudioError(RuntimeError):
    """A user-facing project or safety error."""


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _source_id(path: Path) -> str:
    return hashlib.sha256(os.fsencode(path)).hexdigest()


def _source_files(root: Path) -> Iterator[Path]:
    for directory, directories, filenames in os.walk(root, followlinks=False):
        directories[:] = [name for name in directories if name != ".git"]
        folder = Path(directory)
        for filename in filenames:
            if filename == MANIFEST_FILENAME:
                continue
            path = folder / filename
            if path.is_file():
                yield path


def _tree_sha256(root: Path) -> str:
    digest = hashlib.sha256()
    for path in sorted(_source_files(root)):
        relative = path.relative_to(root).as_posix()
        digest.update(relative.encode("utf-8"))
        digest.update(b"\0")
        digest.update(_sha256(path).encode("ascii"))
        digest.update(b"\n")
    return digest.hexdigest()


def _path_inside(path: Path, parent: Path) -> bool:
    return path == parent or path.is_relative_to(parent)


def _copy_ignore(_directory: str, names: list[str]) -> set[str]:
    return {name for name in names if name in {".git", MANIFEST_FILENAME}}


def validate_project_paths(source: Path, output: Path) -> tuple[Path, Path]:
    source = source.expanduser().resolve(strict=True)
    output = output.expanduser().resolve(strict=False)
    if not source.is_dir():
        raise PackStudioError(f"Source не является каталогом: {source}")
    if _path_inside(output, source):
        raise PackStudioError(
            "Output не может совпадать с source или находиться внутри него"
        )
    if _path_inside(source, output):
        raise PackStudioError("Source не может находиться внутри output")
    if output.exists() and not output.is_dir():
        raise PackStudioError(
            f"Output существует и не является каталогом: {output}"
        )
    return source, output


@dataclass
class Asset:
    id: str
    relative_path: Path
    source_path: Path
    source_sha256: str
    original: ImageMetrics
    roles: set[str] = field(default_factory=set)
    contexts: set[str] = field(default_factory=set)
    candidates: dict[str, Candidate] = field(default_factory=dict)
    decision: str | None = None

    @property
    def recommended(self) -> str:
        preferred = (
            ("careful", "compact", "lossless")
            if "question" in self.roles
            else ("compact", "careful", "lossless")
        )
        for profile in preferred:
            candidate = self.candidates.get(profile)
            if candidate is not None and candidate.metrics.bytes < self.original.bytes:
                return profile
        return "lossless"

    def as_dict(self) -> dict[str, Any]:
        variants = {
            profile: {
                **candidate.metrics.as_dict(),
                "label": PROFILE_LABELS[profile],
                "pixel_lossless": candidate.pixel_lossless,
                "savings_percent": round(
                    (1 - candidate.metrics.bytes / self.original.bytes) * 100,
                    1,
                ),
            }
            for profile, candidate in self.candidates.items()
        }
        return {
            "id": self.id,
            "path": self.relative_path.as_posix(),
            "roles": sorted(self.roles),
            "contexts": sorted(self.contexts),
            "source_sha256": self.source_sha256,
            "original": self.original.as_dict(),
            "variants": variants,
            "recommended": self.recommended,
            "decision": self.decision,
        }


def selected_output_budget(assets: list[Asset]) -> dict[str, Any]:
    """Summarize the current output choices without changing build eligibility."""

    selected: list[dict[str, Any]] = []
    for asset in assets:
        choice = asset.decision or "original"
        metrics = (
            asset.original
            if choice == "original"
            else asset.candidates[choice].metrics
        )
        selected.append(
            {
                "asset_id": asset.id,
                "path": asset.relative_path.as_posix(),
                "bytes": metrics.bytes,
                "choice": choice,
                "reviewed": asset.decision is not None,
            }
        )

    total_bytes = sum(item["bytes"] for item in selected)
    largest = max(selected, key=lambda item: item["bytes"], default=None)
    oversized = [
        item for item in selected if item["bytes"] > LARGE_ASSET_WARNING_BYTES
    ]
    warnings: list[dict[str, Any]] = []
    if oversized:
        warnings.append(
            {
                "code": "large_assets",
                "count": len(oversized),
                "threshold_bytes": LARGE_ASSET_WARNING_BYTES,
                "assets": oversized,
            }
        )
    if total_bytes > LARGE_PACK_WARNING_BYTES:
        warnings.append(
            {
                "code": "large_pack",
                "bytes": total_bytes,
                "threshold_bytes": LARGE_PACK_WARNING_BYTES,
            }
        )
    return {
        "total_bytes": total_bytes,
        "asset_count": len(selected),
        "pending_count": sum(not item["reviewed"] for item in selected),
        "largest_asset": largest,
        "transfer_seconds_at_1_mbps": round(
            total_bytes * 8 / WEAK_NETWORK_BITS_PER_SECOND,
            1,
        ),
        "warnings": warnings,
        "thresholds": {
            "large_asset_bytes": LARGE_ASSET_WARNING_BYTES,
            "large_pack_bytes": LARGE_PACK_WARNING_BYTES,
            "network_bits_per_second": WEAK_NETWORK_BITS_PER_SECOND,
        },
    }


def _question_nodes(pack: QuestionPack) -> list[tuple[Question, str]]:
    nodes: list[tuple[Question, str]] = []
    for sector, question in enumerate(pack.questions, start=1):
        nodes.append((question, f"Сектор {sector:02d}: {question.title}"))
        nodes.extend(
            (part, f"Сектор {sector:02d}, часть {part_index}: {part.title}")
            for part_index, part in enumerate(question.parts, start=1)
        )
    return nodes


class PackStudioProject:
    """One local Studio session bound to explicit source and output paths."""

    def __init__(self, source: Path, output: Path) -> None:
        self.source, self.output = validate_project_paths(source, output)
        image_symlinks = sorted(
            path.relative_to(self.source).as_posix()
            for path in _source_files(self.source)
            if path.is_symlink()
            and path.suffix.lower() in IMAGE_SUFFIXES
        )
        if image_symlinks:
            raise PackStudioError(
                "Pack Studio не поддерживает symlink-изображения: "
                f"{image_symlinks[0]}"
            )
        self.pack = parse_question_pack(self.source)
        self.source_tree_sha256 = _tree_sha256(self.source)
        self.session_token = secrets.token_urlsafe(32)
        previous = self._load_existing_manifest()
        self.assets = self._discover_assets()
        self._restore_decisions(previous)
        self._temporary = tempfile.TemporaryDirectory(prefix="chgka-pack-studio-")
        self.cache_dir = Path(self._temporary.name)
        try:
            self._generate_all_candidates()
            self._rebuild_output(require_complete=False)
        except Exception:
            self._temporary.cleanup()
            raise

    def close(self) -> None:
        self._temporary.cleanup()

    @property
    def manifest_path(self) -> Path:
        return self.output / MANIFEST_FILENAME

    def _load_existing_manifest(self) -> dict[str, Any] | None:
        if not self.output.exists():
            return None
        entries = list(self.output.iterdir())
        if not entries:
            return None
        marker = self.output / MANIFEST_FILENAME
        if not marker.is_file():
            raise PackStudioError(
                "Непустой output не принадлежит Pack Studio; выберите пустой каталог"
            )
        try:
            manifest = json.loads(marker.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise PackStudioError("Manifest в output повреждён") from error
        if manifest.get("version") != MANIFEST_VERSION:
            raise PackStudioError("Версия manifest в output не поддерживается")
        if manifest.get("source_id") != _source_id(self.source):
            raise PackStudioError("Этот output создан для другого source")
        if not isinstance(manifest.get("decisions", {}), dict):
            raise PackStudioError("Решения в manifest повреждены")
        return manifest

    def _add_asset(
        self,
        assets: dict[Path, Asset],
        path: Path,
        *,
        role: str,
        context: str,
    ) -> None:
        resolved = path.resolve(strict=True)
        if not resolved.is_relative_to(self.source):
            raise PackStudioError(f"Изображение выходит за пределы source: {path}")
        relative = resolved.relative_to(self.source)
        asset = assets.get(relative)
        if asset is None:
            asset = Asset(
                id=hashlib.sha256(relative.as_posix().encode("utf-8")).hexdigest()[:20],
                relative_path=relative,
                source_path=resolved,
                source_sha256=_sha256(resolved),
                original=inspect_image(resolved),
            )
            assets[relative] = asset
        asset.roles.add(role)
        asset.contexts.add(context)

    def _discover_assets(self) -> list[Asset]:
        by_path: dict[Path, Asset] = {}
        for question, context in _question_nodes(self.pack):
            if question.author_photo is not None:
                self._add_asset(
                    by_path,
                    question.author_photo,
                    role="author",
                    context=context,
                )
            for media in question.media:
                if media.type == MediaType.IMAGE:
                    self._add_asset(
                        by_path,
                        media.path,
                        role="question",
                        context=f"{context} · {media.section}",
                    )
        return [by_path[path] for path in sorted(by_path)]

    def _restore_decisions(self, manifest: dict[str, Any] | None) -> None:
        decisions = manifest.get("decisions", {}) if manifest else {}
        for asset in self.assets:
            saved = decisions.get(asset.relative_path.as_posix())
            if not isinstance(saved, dict):
                continue
            choice = saved.get("choice")
            if saved.get("source_sha256") == asset.source_sha256 and choice in VALID_CHOICES:
                asset.decision = choice

    def _generate_all_candidates(self) -> None:
        for asset in self.assets:
            asset.candidates = generate_candidates(
                asset.source_path,
                self.cache_dir,
                asset_id=asset.id,
                is_question_media="question" in asset.roles,
            )

    def _manifest(self) -> dict[str, Any]:
        return {
            "version": MANIFEST_VERSION,
            "source_id": _source_id(self.source),
            "source_name": self.source.name,
            "source_tree_sha256": self.source_tree_sha256,
            "updated_at": datetime.now(timezone.utc).isoformat(),
            "decisions": {
                asset.relative_path.as_posix(): {
                    "source_sha256": asset.source_sha256,
                    "choice": asset.decision,
                }
                for asset in self.assets
                if asset.decision is not None
            },
        }

    def _write_manifest(self, root: Path) -> None:
        marker = root / MANIFEST_FILENAME
        temporary = marker.with_suffix(".tmp")
        temporary.write_text(
            json.dumps(self._manifest(), ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        temporary.replace(marker)

    def _assert_source_unchanged(self) -> None:
        changed = [
            asset.relative_path.as_posix()
            for asset in self.assets
            if not asset.source_path.is_file()
            or _sha256(asset.source_path) != asset.source_sha256
        ]
        if changed:
            names = ", ".join(changed[:3])
            raise PackStudioError(
                f"Source изменился во время работы ({names}); "
                "перезапустите Pack Studio"
            )

    def _assert_asset_unchanged(self, asset: Asset) -> None:
        if (
            not asset.source_path.is_file()
            or _sha256(asset.source_path) != asset.source_sha256
        ):
            raise PackStudioError(
                f"Source изменился во время работы ({asset.relative_path}); "
                "перезапустите Pack Studio"
            )

    def _overlay_decisions(self, root: Path) -> None:
        for asset in self.assets:
            if asset.decision in (None, "original"):
                continue
            candidate = asset.candidates[asset.decision]
            destination = root / asset.relative_path
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(candidate.path, destination)

    def _replace_output(self, staging: Path) -> None:
        backup: Path | None = None
        if self.output.exists():
            backup = self.output.parent / (
                f".{self.output.name}.pack-studio-backup-{secrets.token_hex(6)}"
            )
            self.output.rename(backup)
        try:
            staging.rename(self.output)
        except Exception:
            if backup is not None and not self.output.exists():
                backup.rename(self.output)
            raise
        if backup is not None:
            shutil.rmtree(backup)

    def _rebuild_output(self, *, require_complete: bool) -> None:
        self._assert_source_unchanged()
        if require_complete and any(asset.decision is None for asset in self.assets):
            raise PackStudioError(
                "Сначала выберите вариант для каждого изображения"
            )
        if require_complete:
            self.source_tree_sha256 = _tree_sha256(self.source)
        self.output.parent.mkdir(parents=True, exist_ok=True)
        staging = Path(
            tempfile.mkdtemp(
                prefix=f".{self.output.name}.pack-studio-staging-",
                dir=self.output.parent,
            )
        )
        try:
            shutil.copytree(
                self.source,
                staging,
                dirs_exist_ok=True,
                ignore=_copy_ignore,
            )
            self._overlay_decisions(staging)
            self._write_manifest(staging)
            parse_question_pack(staging)
            self._replace_output(staging)
        except Exception:
            if staging.exists():
                shutil.rmtree(staging)
            raise

    def summary(self) -> dict[str, Any]:
        reviewed = sum(asset.decision is not None for asset in self.assets)
        return {
            "source": str(self.source),
            "output": str(self.output),
            "assets": [asset.as_dict() for asset in self.assets],
            "reviewed": reviewed,
            "total": len(self.assets),
            "complete": reviewed == len(self.assets),
            "budget": selected_output_budget(self.assets),
        }

    def get_asset(self, asset_id: str) -> Asset:
        try:
            return next(asset for asset in self.assets if asset.id == asset_id)
        except StopIteration as error:
            raise PackStudioError("Изображение не найдено") from error

    def set_decision(self, asset_id: str, choice: str) -> dict[str, Any]:
        if choice not in VALID_CHOICES:
            raise PackStudioError("Неизвестный вариант изображения")
        asset = self.get_asset(asset_id)
        self._assert_asset_unchanged(asset)
        asset.decision = choice
        source = (
            asset.source_path
            if choice == "original"
            else asset.candidates[choice].path
        )
        destination = self.output / asset.relative_path
        temporary = destination.with_name(
            f".{destination.name}.pack-studio-{secrets.token_hex(4)}"
        )
        shutil.copyfile(source, temporary)
        temporary.replace(destination)
        self._write_manifest(self.output)
        return self.summary()

    def build(self) -> dict[str, Any]:
        self._rebuild_output(require_complete=True)
        return {
            **self.summary(),
            "message": "Output пересобран и прошёл валидацию пака",
        }

    def variant_path(self, asset_id: str, variant: str) -> Path:
        asset = self.get_asset(asset_id)
        if variant == "original":
            return asset.source_path
        if variant not in asset.candidates:
            raise PackStudioError("Вариант изображения не найден")
        return asset.candidates[variant].path

    def diff_path(self, asset_id: str, variant: str) -> Path:
        if variant not in PROFILE_LABELS:
            raise PackStudioError(
                "Для оригинала карта различий не нужна"
            )
        asset = self.get_asset(asset_id)
        destination = self.cache_dir / f"{asset.id}-{variant}-diff.png"
        if not destination.exists():
            generate_diff(asset.source_path, asset.candidates[variant].path, destination)
        return destination
