"""Image candidate generation and visual comparison helpers."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import shutil

from PIL import Image, ImageChops, ImageEnhance, ImageOps, UnidentifiedImageError


PROFILE_LABELS = {
    "lossless": "Без потери пикселей",
    "careful": "Бережный",
    "compact": "Компактный",
}


class ImageProcessingError(RuntimeError):
    """Raised when a pack image cannot be decoded or encoded."""


@dataclass(frozen=True)
class ImageMetrics:
    """Serializable facts about one image variant."""

    width: int
    height: int
    bytes: int

    def as_dict(self) -> dict[str, int]:
        return {
            "width": self.width,
            "height": self.height,
            "bytes": self.bytes,
        }


@dataclass(frozen=True)
class Candidate:
    """One generated alternative for a source image."""

    profile: str
    path: Path
    metrics: ImageMetrics
    pixel_lossless: bool


def inspect_image(path: Path) -> ImageMetrics:
    try:
        with Image.open(path) as image:
            oriented = ImageOps.exif_transpose(image)
            oriented.load()
            width, height = oriented.size
    except (OSError, RuntimeError, UnidentifiedImageError) as error:
        raise ImageProcessingError(
            f"Не удалось прочитать изображение: {path}"
        ) from error
    return ImageMetrics(width=width, height=height, bytes=path.stat().st_size)


def _resized(image: Image.Image, max_side: int) -> Image.Image:
    if image.mode == "P":
        image = image.convert(
            "RGBA" if "transparency" in image.info else "RGB"
        )
    width, height = image.size
    scale = min(1.0, max_side / max(width, height))
    if scale == 1.0:
        return image.copy()
    size = (max(1, round(width * scale)), max(1, round(height * scale)))
    return image.resize(size, Image.Resampling.LANCZOS)


def _jpeg_ready(image: Image.Image) -> Image.Image:
    if image.mode in ("RGB", "L"):
        return image
    if image.mode in ("RGBA", "LA") or "transparency" in image.info:
        rgba = image.convert("RGBA")
        background = Image.new("RGB", rgba.size, "white")
        background.paste(rgba, mask=rgba.getchannel("A"))
        return background
    return image.convert("RGB")


def _save_candidate(
    source: Path,
    destination: Path,
    *,
    profile: str,
    is_question_media: bool,
) -> bool:
    suffix = source.suffix.lower()
    destination.parent.mkdir(parents=True, exist_ok=True)

    if profile == "lossless" and suffix in {".jpg", ".jpeg"}:
        shutil.copyfile(source, destination)
        return True

    try:
        with Image.open(source) as opened:
            image = ImageOps.exif_transpose(opened)
            icc_profile = opened.info.get("icc_profile")

            if profile == "lossless":
                candidate = image.copy()
            elif profile == "careful":
                candidate = _resized(image, 2400 if is_question_media else 1920)
            elif profile == "compact":
                candidate = _resized(image, 1600 if is_question_media else 1280)
            else:
                raise ValueError(f"Unknown image profile: {profile}")

            save_options: dict[str, object] = {}
            if icc_profile:
                save_options["icc_profile"] = icc_profile

            if suffix in {".jpg", ".jpeg"}:
                candidate = _jpeg_ready(candidate)
                quality = (
                    95
                    if profile == "lossless"
                    else (92 if profile == "careful" else 85)
                )
                subsampling = 0 if is_question_media or profile != "compact" else 2
                candidate.save(
                    destination,
                    format="JPEG",
                    quality=quality,
                    subsampling=subsampling,
                    optimize=True,
                    progressive=True,
                    **save_options,
                )
            elif suffix == ".png":
                candidate.save(
                    destination,
                    format="PNG",
                    optimize=True,
                    compress_level=9,
                    **save_options,
                )
            else:
                raise ImageProcessingError(
                    f"Неподдерживаемый формат: {source.name}"
                )
    except (OSError, UnidentifiedImageError) as error:
        raise ImageProcessingError(
            f"Не удалось обработать изображение: {source}"
        ) from error

    return profile == "lossless"


def generate_candidates(
    source: Path,
    cache_dir: Path,
    *,
    asset_id: str,
    is_question_media: bool,
) -> dict[str, Candidate]:
    candidates: dict[str, Candidate] = {}
    for profile in PROFILE_LABELS:
        destination = cache_dir / f"{asset_id}-{profile}{source.suffix.lower()}"
        pixel_lossless = _save_candidate(
            source,
            destination,
            profile=profile,
            is_question_media=is_question_media,
        )
        candidates[profile] = Candidate(
            profile=profile,
            path=destination,
            metrics=inspect_image(destination),
            pixel_lossless=pixel_lossless,
        )
    return candidates


def generate_diff(source: Path, candidate: Path, destination: Path) -> Path:
    """Create an amplified red heatmap in source-image coordinates."""

    try:
        with Image.open(source) as source_opened, Image.open(
            candidate
        ) as candidate_opened:
            left = ImageOps.exif_transpose(source_opened).convert("RGB")
            right = ImageOps.exif_transpose(candidate_opened).convert("RGB")
            if right.size != left.size:
                right = right.resize(left.size, Image.Resampling.LANCZOS)
            difference = ImageChops.difference(left, right).convert("L")
            difference = ImageEnhance.Contrast(difference).enhance(4.0)
            heatmap = ImageOps.colorize(
                difference,
                black="#09101f",
                white="#ff365e",
            )
            destination.parent.mkdir(parents=True, exist_ok=True)
            heatmap.save(destination, format="PNG", optimize=True)
    except (OSError, UnidentifiedImageError) as error:
        raise ImageProcessingError(
            "Не удалось построить карту различий"
        ) from error
    return destination
