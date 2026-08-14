"""
Question models and parser for ЧГК game.

Question format: Markdown files with YAML frontmatter.
See fixtures/sample_questions for examples.
"""

import hashlib
import re
import uuid
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path
from typing import Optional

import markdown
import yaml

from safe_html import sanitize_html


class QuestionType(Enum):
    NORMAL = "normal"
    BLITZ = "blitz"
    SUPERBLITZ = "superblitz"


class MediaType(Enum):
    IMAGE = "image"
    AUDIO = "audio"
    VIDEO = "video"


@dataclass
class Media:
    """One ordered media reference from a specific Markdown section."""

    type: MediaType
    path: Path  # absolute path to file
    section: str
    order: int
    ref: str


@dataclass
class Question:
    """
    A single question.
    
    For blitz/superblitz, the top-level question contains intro text
    and `parts` contains the actual sub-questions.
    """
    # Required
    id: str
    title: str
    question_html: str  # markdown converted to HTML with media placeholders
    
    # Required for normal questions, None for blitz/superblitz top-level
    answer_html: Optional[str] = None
    
    # Optional metadata
    lead_in_html: Optional[str] = None
    author: Optional[str] = None
    city: Optional[str] = None
    author_photo: Optional[Path] = None
    blackbox: bool = False
    comment_html: Optional[str] = None
    sources_html: Optional[str] = None
    
    # Media extracted from markdown across all sections (referenced by placeholders in HTML)
    media: list[Media] = field(default_factory=list)
    
    # Question type
    type: QuestionType = QuestionType.NORMAL
    
    # Sub-questions for blitz/superblitz
    parts: list["Question"] = field(default_factory=list)


@dataclass(frozen=True)
class PersonalQuestion:
    """One admin-only, non-game question from the optional pack bank."""

    id: str
    text: str


class QuestionParseError(Exception):
    """Raised when question parsing fails."""
    pass


_FRONTMATTER_DELIM = "---"
_SECTION_TITLES = ("Подводка", "Вопрос", "Ответ", "Комментарий", "Источник")
_SECTION_ORDER = {name: i for i, name in enumerate(_SECTION_TITLES)}

_MEDIA_RE = re.compile(r"!\[(?P<alt>[^\]]*)\]\((?P<path>[^)]+)\)")

_IMAGE_EXTS = {".jpg", ".jpeg", ".png"}
_AUDIO_EXTS = {".mp3", ".wav", ".ogg"}
_VIDEO_EXTS = {".mp4", ".webm"}
_SECTOR_DIR_RE = re.compile(r"^\d{2}$")
_HTML_TAG_RE = re.compile(r"<\s*/?\s*[A-Za-z][^>]*>")
_PERSONAL_QUESTION_FIELDS = {"id", "text"}


class _UniqueKeySafeLoader(yaml.SafeLoader):
    """Safe YAML loader that also rejects duplicate mapping keys."""


def _construct_unique_mapping(loader, node, deep=False):
    mapping = {}
    for key_node, value_node in node.value:
        key = loader.construct_object(key_node, deep=deep)
        try:
            duplicate = key in mapping
        except TypeError as error:
            raise QuestionParseError(
                "personal_questions.yaml mapping keys must be scalars"
            ) from error
        if duplicate:
            raise QuestionParseError(
                f"Duplicate field in personal_questions.yaml: {key}"
            )
        try:
            mapping[key] = loader.construct_object(value_node, deep=deep)
        except TypeError as error:
            raise QuestionParseError(
                "personal_questions.yaml mapping keys must be scalars"
            ) from error
    return mapping


_UniqueKeySafeLoader.add_constructor(
    yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG,
    _construct_unique_mapping,
)


def _parse_question_id(fm: dict[str, str], *, required: bool) -> str:
    raw_id = fm.get("id", "").strip()
    if not raw_id:
        if required:
            raise QuestionParseError("Missing required field: id")
        return ""
    try:
        parsed = uuid.UUID(raw_id)
    except ValueError as error:
        raise QuestionParseError("Question id must be a valid UUID") from error
    canonical = str(parsed)
    if raw_id != canonical:
        raise QuestionParseError(
            f"Question id must use canonical lowercase UUID format: {canonical}"
        )
    return canonical


def _read_text_file(path: Path) -> str:
    try:
        data = path.read_bytes()
    except FileNotFoundError as e:
        raise QuestionParseError(f"question.md not found: {path}") from e
    if not data or data.strip() == b"":
        raise QuestionParseError("question.md is empty")
    if b"\x00" in data:
        raise QuestionParseError("question.md looks like binary data")
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError as e:
        raise QuestionParseError("question.md is not valid UTF-8 (binary?)") from e


def _parse_personal_questions(pack_folder: Path) -> list[PersonalQuestion]:
    path = pack_folder / "personal_questions.yaml"
    if not path.exists():
        return []
    if not path.is_file():
        raise QuestionParseError(f"personal_questions.yaml is not a file: {path}")
    if not path.resolve().is_relative_to(pack_folder.resolve()):
        raise QuestionParseError(
            "personal_questions.yaml must stay inside the pack folder"
        )

    try:
        data = path.read_bytes()
    except OSError as error:
        raise QuestionParseError(
            f"Failed to read personal_questions.yaml: {path}"
        ) from error
    if not data or data.strip() == b"":
        raise QuestionParseError("personal_questions.yaml is empty")
    if b"\x00" in data:
        raise QuestionParseError("personal_questions.yaml looks like binary data")
    try:
        source = data.decode("utf-8")
    except UnicodeDecodeError as error:
        raise QuestionParseError(
            "personal_questions.yaml is not valid UTF-8 (binary?)"
        ) from error
    try:
        raw_questions = yaml.load(source, Loader=_UniqueKeySafeLoader)
    except QuestionParseError:
        raise
    except yaml.YAMLError as error:
        raise QuestionParseError(
            "personal_questions.yaml is invalid YAML"
        ) from error

    if not isinstance(raw_questions, list):
        raise QuestionParseError(
            "personal_questions.yaml must contain a list of questions"
        )

    questions: list[PersonalQuestion] = []
    seen_ids: set[str] = set()
    for index, raw_question in enumerate(raw_questions, start=1):
        context = f"personal question {index}"
        if not isinstance(raw_question, dict):
            raise QuestionParseError(f"{context} must be an object")
        unknown_fields = set(raw_question) - _PERSONAL_QUESTION_FIELDS
        if unknown_fields:
            unknown = ", ".join(sorted(str(item) for item in unknown_fields))
            raise QuestionParseError(f"Unknown field(s) in {context}: {unknown}")
        missing_fields = _PERSONAL_QUESTION_FIELDS - set(raw_question)
        if missing_fields:
            missing = ", ".join(sorted(missing_fields))
            raise QuestionParseError(f"Missing field(s) in {context}: {missing}")

        question_id = raw_question["id"]
        text = raw_question["text"]
        if not isinstance(question_id, str) or not question_id.strip():
            raise QuestionParseError(f"{context} id must be a non-empty string")
        if question_id != question_id.strip():
            raise QuestionParseError(
                f"{context} id must not have surrounding whitespace"
            )
        if question_id in seen_ids:
            raise QuestionParseError(
                f"Duplicate personal question id: {question_id}"
            )
        if not isinstance(text, str) or not text.strip():
            raise QuestionParseError(f"{context} text must be a non-empty string")
        normalized_text = text.strip()
        if _MEDIA_RE.search(normalized_text):
            raise QuestionParseError(f"Media is not allowed in {context}")
        if _HTML_TAG_RE.search(normalized_text):
            raise QuestionParseError(f"HTML is not allowed in {context}")

        seen_ids.add(question_id)
        questions.append(PersonalQuestion(id=question_id, text=normalized_text))
    return questions


def _parse_frontmatter(md: str) -> tuple[dict[str, str], str]:
    # Must start with '---'
    lines = md.splitlines()
    if not lines or lines[0].strip() != _FRONTMATTER_DELIM:
        raise QuestionParseError("Missing YAML frontmatter (expected leading ---)")

    # Find closing '---'
    end_idx = None
    for i in range(1, len(lines)):
        if lines[i].strip() == _FRONTMATTER_DELIM:
            end_idx = i
            break
    if end_idx is None:
        raise QuestionParseError("Invalid YAML frontmatter: missing closing ---")

    fm_lines = lines[1:end_idx]
    body = "\n".join(lines[end_idx + 1 :]).lstrip("\n")

    # Minimal YAML: only "key: value" scalar pairs (no sequences, no maps).
    fm: dict[str, str] = {}
    for raw in fm_lines:
        line = raw.strip()
        if not line:
            continue
        if ":" not in line:
            raise QuestionParseError("Invalid YAML in frontmatter")
        key, value = line.split(":", 1)
        key = key.strip()
        value = value.strip()
        if not key:
            raise QuestionParseError("Invalid YAML in frontmatter")
        if key in fm:
            raise QuestionParseError(f"Duplicate field in frontmatter: {key}")
        # Reject YAML structures; we support only plain scalars.
        if value.startswith(("[", "{", "-")):
            raise QuestionParseError("Invalid YAML in frontmatter")
        if any(tok in value for tok in ("[", "]", "{", "}", "\t")):
            # Keeps fixtures like "author: [некорректный yaml" invalid
            raise QuestionParseError("Invalid YAML in frontmatter")
        fm[key] = value

    return fm, body


def _split_sections(body_md: str) -> tuple[dict[str, str], list[str]]:
    """
    Split markdown body into sections by '# <Title>' headings.
    Returns (sections, order).
    """
    sections: dict[str, list[str]] = {}
    order: list[str] = []
    current: Optional[str] = None

    for raw_line in body_md.splitlines():
        line = raw_line.rstrip("\n")
        m = re.match(r"^#\s+(.+?)\s*$", line)
        if m:
            name = m.group(1).strip()
            if name in _SECTION_ORDER:
                if name in sections:
                    raise QuestionParseError(f"Duplicate section: {name}")
                sections[name] = []
                order.append(name)
                current = name
                continue
        if current is not None:
            sections[current].append(line)

    # Convert lists to strings
    sections_str: dict[str, str] = {k: "\n".join(v).strip() for k, v in sections.items()}
    return sections_str, order


def _validate_section_order(order: list[str]) -> None:
    if not order:
        return
    last = -1
    for name in order:
        idx = _SECTION_ORDER[name]
        if idx < last:
            raise QuestionParseError(
                "Invalid section order (expected: Подводка -> Вопрос -> Ответ -> Комментарий -> Источник)"
            )
        last = idx


def _infer_media_type(alt: str, path: str) -> MediaType:
    alt_norm = alt.strip().lower()
    suffix = Path(path).suffix.lower()
    if alt_norm == "audio":
        return MediaType.AUDIO
    if alt_norm == "video":
        return MediaType.VIDEO
    # fallback by extension
    if suffix in _IMAGE_EXTS:
        return MediaType.IMAGE
    if suffix in _AUDIO_EXTS:
        return MediaType.AUDIO
    if suffix in _VIDEO_EXTS:
        return MediaType.VIDEO
    raise QuestionParseError(f"Unsupported media format: {path}")


def _media_ref(base_folder: Path, section: str, order: int, rel_path: Path) -> str:
    identity = "\0".join(
        (
            base_folder.resolve().as_posix(),
            section,
            str(order),
            rel_path.as_posix(),
        )
    )
    return hashlib.sha256(identity.encode("utf-8")).hexdigest()


def _extract_media_and_replace(
    md: str,
    base_folder: Path,
    section: str,
) -> tuple[str, list[Media], set[Path]]:
    media_list: list[Media] = []
    used_rel: set[Path] = set()

    def repl(match: re.Match) -> str:
        alt = match.group("alt")
        rel = match.group("path").strip()
        rel_path = Path(rel)
        # Only treat local paths
        if "://" in rel:
            return match.group(0)
        if (
            rel_path.is_absolute()
            or not rel_path.parts
            or rel_path.parts[0] != "media"
        ):
            raise QuestionParseError(
                f"Media path must be relative and stay under media/: {rel}"
            )
        mtype = _infer_media_type(alt, rel)
        base_resolved = base_folder.resolve()
        media_root = (base_resolved / "media").resolve()
        full = (base_resolved / rel_path).resolve()
        if (
            not full.is_relative_to(base_resolved)
            or not full.is_relative_to(media_root)
        ):
            raise QuestionParseError(f"Media path escapes the question folder: {rel}")
        if not full.is_file():
            raise QuestionParseError(f"Media file not found: {rel}")
        order = len(media_list)
        media_ref = _media_ref(base_folder, section, order, rel_path)
        media_list.append(
            Media(
                type=mtype,
                path=full,
                section=section,
                order=order,
                ref=media_ref,
            )
        )
        used_rel.add(rel_path)
        # Placeholder for later rendering by admin UI
        return f'<span class="media-placeholder" data-media-ref="{media_ref}"></span>'

    new_md = _MEDIA_RE.sub(repl, md)
    return new_md, media_list, used_rel


def _validate_media_reference_types(media: list[Media]) -> list[Media]:
    """
    Preserve every ordered section reference while validating file type identity.
    If the same file is referenced with conflicting inferred types, fail fast.
    """
    seen: dict[Path, MediaType] = {}
    for m in media:
        prev = seen.get(m.path)
        if prev is None:
            seen[m.path] = m.type
            continue
        if prev != m.type:
            raise QuestionParseError(
                f"Media file referenced with conflicting types: {m.path.name}"
            )
    return media


def _validate_media_usage(base_folder: Path, media_links_from_md: set[Path]) -> None:
    media_dir = base_folder / "media"
    if not media_dir.exists():
        if media_links_from_md:
            # referenced media but no media dir; treated as missing earlier, but keep defensive
            missing = next(iter(media_links_from_md))
            raise QuestionParseError(f"Media file not found: {missing.as_posix()}")
        return

    existing_files: set[Path] = set()
    for p in media_dir.rglob("*"):
        if p.is_file():
            existing_files.add(Path("media") / p.relative_to(media_dir))

    # If there are files with unsupported formats at all, fail fast (fixture expects this)
    for rel in sorted(existing_files):
        suffix = rel.suffix.lower()
        if suffix and suffix not in (_IMAGE_EXTS | _AUDIO_EXTS | _VIDEO_EXTS):
            raise QuestionParseError(f"Unsupported media format: {rel.as_posix()}")

    unused = existing_files - media_links_from_md
    if unused:
        one = sorted(unused)[0].as_posix()
        raise QuestionParseError(f"Unused media file: {one}")


def _parse_author_photo(raw_path: Optional[str], folder: Path) -> Optional[Path]:
    if raw_path is None:
        return None
    if not raw_path:
        raise QuestionParseError("author_photo must not be empty")

    rel_path = Path(raw_path)
    if rel_path.is_absolute() or len(rel_path.parts) != 1 or rel_path.name in (".", ".."):
        raise QuestionParseError(
            "author_photo must be a file name next to question.md"
        )
    if rel_path.suffix.lower() not in _IMAGE_EXTS:
        raise QuestionParseError(f"Unsupported author_photo format: {raw_path}")

    folder_resolved = folder.resolve()
    photo_path = (folder_resolved / rel_path).resolve()
    if not photo_path.is_relative_to(folder_resolved):
        raise QuestionParseError("author_photo escapes the question folder")
    if not photo_path.is_file():
        raise QuestionParseError(f"author_photo file not found: {raw_path}")
    return photo_path


def _parse_optional_bool(fm: dict[str, str], field_name: str) -> bool:
    raw_value = fm.get(field_name)
    if raw_value is None:
        return False
    value = raw_value.strip().lower()
    if value == "true":
        return True
    if value == "false":
        return False
    raise QuestionParseError(f"{field_name} must be true or false")


def _parse_one_question_folder(folder: Path, *, require_id: bool = True) -> Question:
    qmd = folder / "question.md"
    if not qmd.exists():
        raise QuestionParseError(f"question.md not found in {folder}")

    md = _read_text_file(qmd)
    fm, body = _parse_frontmatter(md)

    title = fm.get("title")
    if not title:
        raise QuestionParseError("Missing required field: title")
    question_id = _parse_question_id(fm, required=require_id)

    qtype_raw = fm.get("type", "normal").strip().lower()
    try:
        qtype = QuestionType(qtype_raw)
    except ValueError as e:
        raise QuestionParseError(f"Unknown question type: {qtype_raw}") from e

    author = fm.get("author") or None
    city = fm.get("city") or None
    author_photo = _parse_author_photo(fm.get("author_photo"), folder)
    blackbox = _parse_optional_bool(fm, "blackbox")

    sections, order = _split_sections(body)
    _validate_section_order(order)

    if "Вопрос" not in sections:
        raise QuestionParseError("Missing section: Вопрос")

    media_links_from_md: set[Path] = set()
    media_all: list[Media] = []

    def _render_section(section_md: Optional[str], section: str) -> Optional[str]:
        if section_md is None:
            return None
        md_with_ph, media, used_rel = _extract_media_and_replace(
            section_md,
            folder,
            section,
        )
        media_links_from_md.update(used_rel)
        media_all.extend(media)
        rendered = markdown.markdown(
            md_with_ph,
            extensions=["extra", "sane_lists"],
        )
        return sanitize_html(rendered)

    lead_in_html = _render_section(sections.get("Подводка"), "lead_in")

    question_html = _render_section(sections.get("Вопрос"), "question")
    if question_html is None:
        # Should be unreachable because we validate "Вопрос" presence above.
        raise QuestionParseError("Missing section: Вопрос")

    answer_html = _render_section(sections.get("Ответ"), "answer")

    comment_html = _render_section(sections.get("Комментарий"), "comment")

    sources_html = _render_section(sections.get("Источник"), "sources")

    # Validate media folder contents vs references
    _validate_media_usage(folder, media_links_from_md)

    return Question(
        id=question_id,
        title=title,
        question_html=question_html,
        answer_html=answer_html,
        lead_in_html=lead_in_html,
        author=author,
        city=city,
        author_photo=author_photo,
        blackbox=blackbox,
        comment_html=comment_html,
        sources_html=sources_html,
        media=_validate_media_reference_types(media_all),
        type=qtype,
        parts=[],
    )


def _part_dirs(folder: Path) -> list[Path]:
    return [folder / f"{i:02d}" for i in (1, 2, 3)]


def _existing_part_dirs(folder: Path) -> list[Path]:
    return [p for p in _part_dirs(folder) if p.exists() and p.is_dir()]


def parse_question(folder: Path, *, require_id: bool = True) -> Question:
    """
    Parse a question from a folder.
    
    Args:
        folder: Path to question folder containing question.md and optional media/
        
    Returns:
        Parsed Question object
        
    Raises:
        QuestionParseError: If the question format is invalid
    """
    folder = Path(folder)
    if not folder.exists() or not folder.is_dir():
        raise QuestionParseError(f"Question folder does not exist: {folder}")

    q = _parse_one_question_folder(folder, require_id=require_id)
    existing_parts = _existing_part_dirs(folder)

    if q.type == QuestionType.NORMAL:
        if existing_parts:
            raise QuestionParseError("Normal question cannot have subfolders 01/02/03")
        if q.answer_html is None:
            raise QuestionParseError("Missing section: Ответ")
        return q

    # Blitz / superblitz
    if q.answer_html is not None:
        raise QuestionParseError("Blitz question must not have an answer at top level")
    if not existing_parts:
        raise QuestionParseError("Blitz question must have sub-questions in 01/02/03 folders")
    if len(existing_parts) != 3:
        raise QuestionParseError("Blitz question must have exactly 3 parts (01/02/03)")

    parts: list[Question] = []
    for p in _part_dirs(folder):
        if not p.exists() or not p.is_dir():
            raise QuestionParseError("Blitz question must have exactly 3 parts (01/02/03)")
        part_q = _parse_one_question_folder(p, require_id=require_id)
        if part_q.type != QuestionType.NORMAL:
            raise QuestionParseError("Blitz part has invalid type (must be normal)")
        if part_q.answer_html is None:
            raise QuestionParseError("Missing section: Ответ")
        if _existing_part_dirs(p):
            raise QuestionParseError("Nested parts are not allowed")
        parts.append(part_q)

    q.parts = parts
    return q


@dataclass
class QuestionPack:
    """
    A pack of 13 questions for a game.
    
    Questions are ordered by sector number (index 0 = sector 1).
    """
    questions: list[Question]
    path: Path  # path to the pack folder
    intro_html: Optional[str] = None  # admin-only intro speech
    personal_questions: list[PersonalQuestion] = field(default_factory=list)
    
    def get_by_sector(self, sector: int) -> Question:
        """Get question by sector number (1-13)."""
        if not 1 <= sector <= 13:
            raise ValueError(f"Sector must be 1-13, got {sector}")
        return self.questions[sector - 1]
    
    def __len__(self) -> int:
        return len(self.questions)

    @property
    def fingerprint(self) -> str:
        """Stable identity for this exact ordered set of sectors and parts."""
        ordered_ids = [
            question_id
            for question in self.questions
            for question_id in [question.id, *(part.id for part in question.parts)]
        ]
        return hashlib.sha256("\n".join(ordered_ids).encode("utf-8")).hexdigest()

    @property
    def question_ids(self) -> tuple[str, ...]:
        return tuple(
            question_id
            for question in self.questions
            for question_id in [question.id, *(part.id for part in question.parts)]
        )


def _validate_pack_authors(question: Question) -> None:
    if not question.author:
        raise QuestionParseError("Missing required field: author")
    for part_index, part in enumerate(question.parts, start=1):
        if not part.author:
            raise QuestionParseError(
                f"Missing required field: author in blitz part {part_index}"
            )


def parse_question_pack(
    pack_folder: Path,
    *,
    require_ids: bool = True,
) -> QuestionPack:
    """
    Parse a question pack from a folder containing 13 question subfolders: 01..13.

    Args:
        pack_folder: Path to pack folder

    Returns:
        QuestionPack with questions ordered by sector (index 0 = sector 1)

    Raises:
        QuestionParseError: If the pack structure is invalid or any question fails to parse.
    """
    pack_folder = Path(pack_folder)
    if not pack_folder.exists() or not pack_folder.is_dir():
        raise QuestionParseError(f"Pack folder does not exist: {pack_folder}")

    expected_sector_dirs = {f"{sector:02d}" for sector in range(1, 14)}
    unexpected_sector_dirs = sorted(
        entry.name
        for entry in pack_folder.iterdir()
        if entry.is_dir()
        and _SECTOR_DIR_RE.fullmatch(entry.name)
        and entry.name not in expected_sector_dirs
    )
    if unexpected_sector_dirs:
        names = ", ".join(unexpected_sector_dirs)
        raise QuestionParseError(
            f"Unexpected question sector folder(s): {names} (expected only 01..13)"
        )

    intro_path = pack_folder / "intro.md"
    intro_html: Optional[str] = None
    if intro_path.exists():
        if not intro_path.is_file():
            raise QuestionParseError(f"intro.md is not a file: {intro_path}")
        if not intro_path.resolve().is_relative_to(pack_folder.resolve()):
            raise QuestionParseError("intro.md must stay inside the pack folder")
        try:
            intro_data = intro_path.read_bytes()
        except OSError as e:
            raise QuestionParseError(f"Failed to read intro.md: {intro_path}") from e
        if not intro_data or intro_data.strip() == b"":
            raise QuestionParseError("intro.md is empty")
        if b"\x00" in intro_data:
            raise QuestionParseError("intro.md looks like binary data")
        try:
            intro_md = intro_data.decode("utf-8")
        except UnicodeDecodeError as e:
            raise QuestionParseError("intro.md is not valid UTF-8 (binary?)") from e
        if _MEDIA_RE.search(intro_md):
            raise QuestionParseError(
                "Media in intro.md is not supported yet; use the temporary intro assets"
            )
        intro_html = sanitize_html(
            markdown.markdown(intro_md, extensions=["extra", "sane_lists"])
        )

    questions: list[Question] = []
    for sector in range(1, 14):
        qdir = pack_folder / f"{sector:02d}"
        if not qdir.exists() or not qdir.is_dir():
            raise QuestionParseError(f"Missing question folder for sector {sector}: {qdir}")
        try:
            question = parse_question(qdir, require_id=require_ids)
            _validate_pack_authors(question)
            questions.append(question)
        except QuestionParseError as e:
            raise QuestionParseError(f"Failed to parse sector {sector} ({qdir}): {e}") from e

    question_ids = [
        question_id
        for question in questions
        for question_id in [question.id, *(part.id for part in question.parts)]
        if question_id
    ]
    if len(question_ids) != len(set(question_ids)):
        duplicate = next(
            question_id
            for question_id in question_ids
            if question_ids.count(question_id) > 1
        )
        raise QuestionParseError(f"Duplicate question id in pack: {duplicate}")

    return QuestionPack(
        questions=questions,
        path=pack_folder.resolve(),
        intro_html=intro_html,
        personal_questions=_parse_personal_questions(pack_folder),
    )
