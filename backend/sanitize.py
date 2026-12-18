"""Cleaning and checking everything the Admin Panel (or anybody who talks to the API) sends in.

The website puts the news texts into its pages as HTML, so the rule is: what is saved must already be safe.
 - plain fields (title, author, date ...)  -> text only; every tag is removed
 - short texts (excerpt, introductions)    -> bold / italic / underline / line break only (inline()); without any of them plain text
 - story fields (content, content_en)      -> a small list of formatting tags is kept (p, strong, a ...), scripts / handlers / javascript: links are removed
 - pictures / files                         -> only an uploaded file of this site or an https:// address; nothing that could leave an attribute
"""
import html
import re
import unicodedata
from datetime import datetime
from typing import Any, Dict, Optional

import nh3

import pubtime


class ValidationError(ValueError):
    """The request cannot be saved. The text is an English sentence for the Admin Panel."""


# ---- text ----
def plain(value: Any, max_len: int = 500, label: str = "Text") -> str:
    """Text without any markup. `&`, quotes and Marathi text stay as typed; < and > never survive."""
    text = "" if value is None else str(value)
    text = nh3.clean(text, tags=set())          # removes tags (and the content of <script> / <style>)
    text = html.unescape(text)                  # (nh3 writes & as &amp; - the database keeps the characters themselves)
    text = text.replace("<", "").replace(">", "").replace("\x00", "")
    text = text.strip()
    if len(text) > max_len:
        raise ValidationError(f"{label} is too long (at most {max_len} characters).")
    return text


STORY_TAGS = {"p", "br", "strong", "b", "em", "i", "u", "s", "ul", "ol", "li", "blockquote", "h2", "h3", "h4", "hr",
              "a", "img", "figure", "figcaption", "span",
              "table", "thead", "tbody", "tr", "th", "td", "div"}       # (a table; the div only as the table's scroll wrapper, see below)
STORY_ATTRIBUTES = {
    "a": {"href", "title"},
    "img": {"src", "alt", "title", "width", "height"},
    "div": {"class"},
}
TABLE_WRAPPER_CLASS = "article-table-wrap"     # the one class a div may carry: it makes a wide table scroll sideways on a phone


def _attribute_filter(tag: str, attribute: str, value: str):
    """A div keeps its class only when it is exactly the table wrapper; every other attribute is already limited by STORY_ATTRIBUTES."""
    if tag == "div" and attribute == "class":
        return value if value == TABLE_WRAPPER_CLASS else None
    return value


def story(value: Any, max_len: int = 400_000, label: str = "The story") -> str:
    """The text of a news item: formatting tags are kept, everything that can run code is removed."""
    text = "" if value is None else str(value)
    text = nh3.clean(
        text,
        tags=STORY_TAGS,
        attributes=STORY_ATTRIBUTES,
        attribute_filter=_attribute_filter,
        url_schemes={"http", "https", "mailto"},
        link_rel="noopener noreferrer nofollow",
        set_tag_attribute_values={"a": {"target": "_blank"}},
    ).replace("\x00", "").strip()
    if len(text) > max_len:
        raise ValidationError(f"{label} is too long.")
    return text


# the formatting a SHORT text (summary, weekly introduction, video description) may carry: it is shown inside one paragraph of the website
INLINE_TAGS = {"strong", "b", "em", "i", "u", "br"}
_INLINE_MARK = re.compile(r"<(?:strong|b|em|i|u|br)>")


def inline(value: Any, max_len: int = 10_000, label: str = "Text") -> str:
    """A short text with bold / italic / underline and line breaks; everything else is removed. A text without any of them is kept as plain
    text (like plain()), so it stays what it always was."""
    text = "" if value is None else str(value)
    cleaned = nh3.clean(text, tags=INLINE_TAGS, attributes={}).replace("\x00", "").strip()
    if not _INLINE_MARK.search(cleaned):
        return plain(text, max_len, label)
    if not html.unescape(re.sub(r"<[^>]+>", "", cleaned)).strip():
        return ""                                                   # only line breaks / empty tags: nothing was written
    if len(cleaned) > max_len:
        raise ValidationError(f"{label} is too long (at most {max_len} characters).")
    return cleaned


# ---- tags ----
MAX_TAGS, TAGS_LENGTH = 30, 1000          # (one tag may be of any length, all of a story's tags together have the size of the column)
_TAG_BREAKS = re.compile(r"[#\uff03,;|\u2022\t\r\n]+")         # where one tag ends and the next begins (as in admin/admin-tags.js)


def tags(value: Any, label: str = "A tag") -> str:
    """The tags of a story: a list, or one text - with commas, new lines or a '#' before each ("#a #b") -> 'a, b'. No '#', no markup, no doubles
    (upper / lower case counts as the same), at most MAX_TAGS, TAGS_LENGTH characters together."""
    parts = value if isinstance(value, (list, tuple)) else [value]
    found, seen = [], set()
    for part in parts:
        for piece in _TAG_BREAKS.split(plain(part, 10_000, label).replace("\u200b", "").replace("\ufeff", "")):
            tag = re.sub(r"^([^.\u0964]+)[.\u0964]+$", r"\1", " ".join(piece.split())).strip()          # (a copied list often ends with a full stop)
            key = unicodedata.normalize("NFC", tag).casefold()
            if not tag or key in seen:
                continue
            seen.add(key)
            found.append(tag)
    if len(found) > MAX_TAGS:
        raise ValidationError(f"At most {MAX_TAGS} tags for one story.")
    joined = ", ".join(found)
    if len(joined) > TAGS_LENGTH:
        raise ValidationError(f"The tags together are too long (at most {TAGS_LENGTH} characters).")
    return joined


# ---- addresses ----
_SITE_FILE = re.compile(r"assets/[\w][\w.\-/]*")                 # a file of the website (assets/images/x.jpg)
_WEB_URL = re.compile(r"https://[^\s\"'<>\\`]+")


def _web_url(text: str) -> bool:
    return bool(_WEB_URL.fullmatch(text)) and len(text) <= 1000


def site_file(text: str) -> bool:
    return bool(_SITE_FILE.fullmatch(text)) and ".." not in text.split("/")


def picture(value: Any, default: str = "", label: str = "The picture") -> str:
    """A picture address: a file of the website (assets/...) or an https:// address. Nothing else (no javascript:, no quotes)."""
    text = "" if value is None else str(value).strip()
    if not text:
        return default
    if text.startswith("../"):
        text = text[3:]
    if text.startswith("/"):
        text = text[1:]
    if site_file(text) or _web_url(text):
        return text
    raise ValidationError(f"{label} must be an uploaded picture or an https:// address.")


_SHAPE = re.compile(r"(16x9|9x16)(?::(\d{1,3}):(\d{1,3}))?")


def image_shape(value: Any) -> str:
    """How a news photo is shown: '' (free size), '16x9' or '9x16', optionally with the part to keep in the frame ('9x16:50:30', per cent)."""
    text = "" if value is None else str(value).strip()
    if not text:
        return ""
    found = _SHAPE.fullmatch(text)
    if not found or any(int(n) > 100 for n in found.groups()[1:] if n):
        raise ValidationError("The photo shape must be free size, 16:9 or 9:16.")
    return text


_ANY_WEB_URL = re.compile(r"https?://[^\s\"'<>\\`]+")
_VIDEO_ADDRESS = re.compile(r"(https?://[^\s\"'<>\\`]+)|(assets/videos/[\w][\w.\-]*)")


def video_address(value: Any) -> str:
    text = "" if value is None else str(value).strip()
    if not _VIDEO_ADDRESS.fullmatch(text) or len(text) > 1000:
        raise ValidationError("A video file is required (upload it first)")
    return text


_PDF_NAME = re.compile(r"[\w][\w.\-]{0,200}\.pdf", re.I)


def pdf_reference(value: Any, default: str) -> str:
    """The `pdf_filename` of an issue: a file name (lokmangal-weekly-30.pdf) or the https:// address of the PDF."""
    text = "" if value is None else str(value).strip()
    if not text:
        return default
    if _PDF_NAME.fullmatch(text) or (_web_url(text) and len(text) <= 255):
        return text
    raise ValidationError("The PDF must be an uploaded PDF file.")


# ---- numbers / flags ----
def whole_number(value: Any, label: str, minimum: int = 0, maximum: Optional[int] = None) -> int:
    try:
        number = int(round(float(str(value).strip())))
    except (TypeError, ValueError, OverflowError):
        raise ValidationError(f"{label} must be a number")
    if number < minimum:
        raise ValidationError(f"{label} must be {minimum} or more" if minimum > 0 else f"{label} must not be negative")
    if maximum is not None and number > maximum:
        raise ValidationError(f"{label} is too large")
    return number


# ---- whole records ----
CATEGORIES = ("rajkiy", "samajik", "blogs", "review", "reviews", "weekly")
CATEGORY_LABELS = {
    "rajkiy": "राजकीय",
    "samajik": "सामाजिक",
    "blogs": "ब्लॉग्स",
    "review": "रिव्ह्यू",        # the website's name for this section (#cat-review)
    "reviews": "रिव्ह्यू",       # older spelling, still accepted
    "weekly": "साप्ताहिक आवृत्ती",
}
FLAG_FIELDS = ("is_lead", "is_popular", "is_random", "is_latest", "is_review")


def article(data: Dict[str, Any], creating: bool) -> Dict[str, Any]:
    """The article fields of a request, cleaned. Only the keys that were sent come back (so an update never blanks a field by accident).
    Raises ValidationError with a sentence the Admin Panel can show."""
    out: Dict[str, Any] = {}
    if creating or "title" in data:
        title = plain(data.get("title"), 500, "The headline")
        if not title:
            raise ValidationError("Headline/Title is required")
        out["title"] = title
    if creating or "category" in data:
        category = str(data.get("category") or "rajkiy").strip()
        if category not in CATEGORIES:
            raise ValidationError("Unknown category")
        out["category"] = category
        out["categoryLabel"] = CATEGORY_LABELS[category]        # (never taken from the client)
    for key, limit, label in (("author", 200, "The reporter name"), ("author_en", 200, "The English reporter name"),
                              ("date", 100, "The date"), ("title_en", 500, "The English headline")):
        if key in data:
            out[key] = plain(data.get(key), limit, label)
    if "views" in data:
        out["views"] = plain(data.get("views"), 20, "The readers text")
    for key, limit, label in (("excerpt", 10_000, "The summary"), ("excerpt_en", 10_000, "The English summary")):
        if key in data:
            out[key] = inline(data.get(key), limit, label)
    for key, label in (("content", "The story"), ("content_en", "The English story")):
        if key in data:
            out[key] = story(data.get(key), label=label)
    for key in ("tags", "tags_en"):                             # the topics of the story: Marathi and English
        if key in data:
            out[key] = tags(data.get(key))
    if "image" in data:
        out["image"] = picture(data.get("image"), label="The news picture")
    if "image_shape" in data:
        out["image_shape"] = image_shape(data.get("image_shape"))
    for key in FLAG_FIELDS:
        if key in data:
            out[key] = 1 if str(data.get(key)) in ("1", "true", "True", "on") else 0
    # the place in its section, and inside the Popular / Random widgets (1 = first); empty = no place given
    for key in ("sort_order", "popular_order", "random_order"):
        if key in data:
            raw = data.get(key)
            text = "" if raw is None else str(raw).strip()
            if text and not re.fullmatch(r"\d{1,4}", text):
                raise ValidationError("The place number must be a whole number from 1 to 9999.")
            out[key] = whole_number(text, "The place number", minimum=1, maximum=9999) if text else None
    # The time of publishing ("Published on: Nov 21, 2026, 14:05:07 IST"), India time. Empty = not sent: an update leaves it alone, a new story gets the
    # current time below. The date text of the lists (`date`) is MADE from it, so a date that came along is ignored.
    if "published_at" in data:
        raw = data.get("published_at")
        text = "" if raw is None else str(raw).strip()
        if text:
            moment = pubtime.parse(text)
            if moment is None:
                raise ValidationError("The publish date and time is not valid (write it like 2026-11-21 14:05).")
            out["published_at"] = pubtime.stamp_text(moment)
            out["date"] = pubtime.date_text(moment)
    if creating and "published_at" not in out and not out.get("date"):
        moment = pubtime.now()                                  # nothing about the date was said: it is published right now
        out["published_at"], out["date"] = pubtime.stamp_text(moment), pubtime.date_text(moment)
    return out


def weekly(data: Dict[str, Any]) -> Dict[str, Any]:
    """A weekly issue (always a whole record: saving an issue number replaces that issue)."""
    try:
        issue_no = int(data.get("issue_no"))
    except (TypeError, ValueError):
        raise ValidationError("Issue number must be a number")
    if issue_no < 1:
        raise ValidationError("Issue number must be 1 or more")
    if issue_no > 99_999:
        raise ValidationError("Issue number is too large")
    title = plain(data.get("title"), 500, "The title")
    if not title:
        raise ValidationError("Issue number and title are required")
    return {
        "issue_no": issue_no,
        "title": title,
        "date": plain(data.get("date"), 100, "The date"),
        "image": picture(data.get("image"), label="The cover"),
        "pdf_filename": pdf_reference(data.get("pdf_filename"), f"lokmangal-weekly-{issue_no}.pdf"),
        "views": plain(data.get("views"), 20, "The readers text"),
        "description": inline(data.get("description"), 10_000, "The introduction"),
        "title_en": plain(data.get("title_en"), 500, "The English title"),
        "description_en": inline(data.get("description_en"), 10_000, "The English introduction"),
    }


def video(data: Dict[str, Any], creating: bool) -> Dict[str, Any]:
    """A video request (only the keys that were sent). Numbers are made whole numbers."""
    out: Dict[str, Any] = {}
    if creating or "title" in data:
        title = plain(data.get("title"), 500, "The video title")
        if not title:
            raise ValidationError("Video title is required")
        out["title"] = title
    if "title_en" in data:
        out["title_en"] = plain(data.get("title_en"), 500, "The English video title")
    for key in ("description", "description_en"):
        if key in data:
            out[key] = inline(data.get(key), 10_000, "The video description")
    if creating or "video_url" in data:
        out["video_url"] = video_address(data.get("video_url"))
    if "thumbnail" in data:
        thumb = str(data.get("thumbnail") or "").strip()
        out["thumbnail"] = picture(thumb, label="The thumbnail") if thumb else ""
    for key in ("duration_sec", "size_bytes"):
        if key in data and str(data[key] if data[key] is not None else "").strip() != "":
            out[key] = whole_number(data[key], key, 0, 2**40)
        elif key in data:
            out[key] = None
    if "sort_order" in data and str(data["sort_order"] if data["sort_order"] is not None else "").strip() != "":
        out["sort_order"] = whole_number(data["sort_order"], "sort_order", 1, 100_000)
    return out


def link_address(value: Any, label: str = "The click link") -> str:
    """The address an ad opens when it is clicked: http:// or https:// only (no javascript: / data: addresses, no quotes)."""
    text = "" if value is None else str(value).strip()
    if not text:
        return ""
    if len(text) > 1000 or not _ANY_WEB_URL.fullmatch(text):
        raise ValidationError(f"{label} must start with http:// or https://")
    return text


# ---- gallery: an album per event, with photos ----
CAPTION_MAX = 600


def caption(value: Any, label: str = "The caption") -> str:
    """2-3 lines of plain text under a photo / an album: no markup, new lines stay, at most CAPTION_MAX characters."""
    text = plain(value, 5_000, label)
    text = "\n".join(line.strip() for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"))
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if len(text) > CAPTION_MAX:
        raise ValidationError(f"{label} is too long (at most {CAPTION_MAX} characters).")
    return text


def _event_date(value: Any) -> str:
    text = "" if value is None else str(value).strip()
    if not text:
        return ""
    try:
        return datetime.strptime(text[:10], "%Y-%m-%d").strftime("%Y-%m-%d")
    except ValueError:
        raise ValidationError("The date of the event must be like 2026-12-14")


ALBUM_KINDS = ("photo", "video")
_YOUTUBE_ID = re.compile(r"https?://(?:www\.|m\.|music\.)?(?:youtube(?:-nocookie)?\.com/(?:watch\?(?:[^#\s]*&)?v=|embed/|shorts/|live/|v/)|youtu\.be/)([\w-]{11})(?![\w-])", re.I)


def youtube_id(address: Any) -> str:
    """The 11-character id of a YouTube link (watch?v=, youtu.be/, /embed/, /shorts/, /live/), "" for any other address."""
    found = _YOUTUBE_ID.match(str(address or "").strip())
    return found.group(1) if found else ""


def album(data: Dict[str, Any], creating: bool) -> Dict[str, Any]:
    """An album (only the keys that were sent). Its kind - photo or video - is chosen when it is made and never changes."""
    out: Dict[str, Any] = {}
    if creating:
        kind = str(data.get("kind") or "photo").strip()
        if kind not in ALBUM_KINDS:
            raise ValidationError("An album holds photos or videos")
        out["kind"] = kind
    if creating or "title" in data:
        title = plain(data.get("title"), 300, "The album name")
        if not title:
            raise ValidationError("Album name is required")
        out["title"] = title
    if "title_en" in data:
        out["title_en"] = plain(data.get("title_en"), 300, "The English album name")
    for key in ("caption", "caption_en"):
        if key in data:
            out[key] = caption(data.get(key), "The album caption")
    if "event_date" in data:
        out["event_date"] = _event_date(data.get("event_date"))
    if "cover_id" in data:
        out["cover_id"] = None if str(data["cover_id"] if data["cover_id"] is not None else "").strip() == "" else whole_number(data["cover_id"], "cover_id", 1, 2**32)
    return out


def photo(data: Dict[str, Any], creating: bool, kind: str = "photo") -> Dict[str, Any]:
    """An item of an album (only the keys that were sent): a photo - its picture, upload it first - or, in a video album, a video: its link or
    uploaded file and its picture (a YouTube video has one of its own). The caption, the place in the album."""
    out: Dict[str, Any] = {}
    if kind == "video":
        found = ""
        if creating or "video_url" in data:
            address = video_address(data.get("video_url"))
            found = youtube_id(address)
            out["video_url"] = f"https://www.youtube.com/watch?v={found}" if found else address
        if creating or "image" in data:
            thumb = str(data.get("image") or "").strip()
            out["image"] = picture(thumb, label="The video's picture") if thumb else (f"https://img.youtube.com/vi/{found}/hqdefault.jpg" if found else "")
    elif creating or "image" in data:
        out["image"] = picture(data.get("image"), label="The photo")
        if not out["image"]:
            raise ValidationError("A photo is required (upload it first)")
    for key in ("caption", "caption_en"):
        if key in data:
            out[key] = caption(data.get(key), "The photo caption")
    if "sort_order" in data and str(data["sort_order"] if data["sort_order"] is not None else "").strip() != "":
        out["sort_order"] = whole_number(data["sort_order"], "sort_order", 1, 100_000)
    return out


AD_TYPES = ("image", "video")


def ad(data: Dict[str, Any], creating: bool) -> Dict[str, Any]:
    """An advertisement of the website's ad slider: a photo or a video (only the keys that were sent)."""
    out: Dict[str, Any] = {}
    kind = str(data.get("media_type") or "").strip()
    if creating or "media_type" in data:
        if kind not in AD_TYPES:
            raise ValidationError("The ad must be a photo or a video")
        out["media_type"] = kind
    if creating or "title" in data:
        title = plain(data.get("title"), 300, "The ad title")
        if not title:
            raise ValidationError("Ad title is required")
        out["title"] = title
    if "title_en" in data:
        out["title_en"] = plain(data.get("title_en"), 300, "The English ad title")
    if creating or "media_url" in data:
        try:
            out["media_url"] = picture(data.get("media_url"), label="The photo") if kind == "image" else video_address(data.get("media_url"))
            if not out["media_url"]:
                raise ValidationError("")
        except ValidationError:
            raise ValidationError("A photo or a video is required (upload it first)")
    if "thumbnail" in data:
        thumb = str(data.get("thumbnail") or "").strip()
        out["thumbnail"] = picture(thumb, label="The thumbnail") if thumb else ""
    if "link_url" in data:
        out["link_url"] = link_address(data.get("link_url"))
    for key in ("duration_sec", "size_bytes"):
        if key in data and str(data[key] if data[key] is not None else "").strip() != "":
            out[key] = whole_number(data[key], key, 0, 2**40)
        elif key in data:
            out[key] = None
    if "sort_order" in data and str(data["sort_order"] if data["sort_order"] is not None else "").strip() != "":
        out["sort_order"] = whole_number(data["sort_order"], "sort_order", 1, 100_000)
    return out


# ---- public comments ----
COMMENT_NAME_MAX = 60
COMMENT_BODY_MAX = 2000
COMMENT_RAW_MAX = 20_000                   # (more than this is refused before any cleaning: the work stays small)
_CONTROL = re.compile(r"[\x00-\x09\x0b-\x1f\x7f-\x9f]")      # every control character except the new line
_VISITOR = re.compile(r"[A-Za-z0-9-]{8,64}")


def comment_name(value: Any) -> str:
    """The name a visitor typed under a comment: one line of plain text, 1 to 60 characters."""
    text = "" if value is None else str(value)
    if len(text) > COMMENT_RAW_MAX:
        raise ValidationError(f"The name is too long (at most {COMMENT_NAME_MAX} characters).")
    text = _CONTROL.sub("", text.replace("\r", "\n"))
    text = re.sub(r"\s+", " ", plain(text, COMMENT_RAW_MAX, "The name")).strip()
    if not text:
        raise ValidationError("The name is required.")
    if len(text) > COMMENT_NAME_MAX:
        raise ValidationError(f"The name is too long (at most {COMMENT_NAME_MAX} characters).")
    return text


def comment_body(value: Any) -> str:
    """The text of a comment: plain text (no markup), new lines kept, other control characters removed, more than 2 empty lines in a row
    squeezed to 2, trimmed, 1 to 2000 characters."""
    text = "" if value is None else str(value)
    if len(text) > COMMENT_RAW_MAX:
        raise ValidationError(f"The comment is too long (at most {COMMENT_BODY_MAX} characters).")
    text = _CONTROL.sub("", text.replace("\r\n", "\n").replace("\r", "\n"))
    text = plain(text, COMMENT_RAW_MAX, "The comment")
    text = re.sub(r"[^\S\n]+\n", "\n", text)                  # (a line of spaces is an empty line)
    text = re.sub(r"\n{4,}", "\n\n\n", text).strip()
    if not text:
        raise ValidationError("The comment is required.")
    if len(text) > COMMENT_BODY_MAX:
        raise ValidationError(f"The comment is too long (at most {COMMENT_BODY_MAX} characters).")
    return text


_EMAIL = re.compile(r"[A-Za-z0-9._%+'-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}")


def email_address(value: Any) -> str:
    """An e-mail address as it is kept: trimmed, lower case, at most 190 characters, one @ and a dot in the domain."""
    text = str(value).strip().lower() if isinstance(value, str) else ""
    if len(text) > 190 or not _EMAIL.fullmatch(text):
        raise ValidationError("Please enter a valid e-mail address.")
    return text


_MOBILE_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")


def mobile_number(value: Any) -> str:
    """An Indian mobile number as it is kept: 10 digits, the first one 6 to 9. Spaces, dashes, brackets, Devanagari digits and a leading 0, 91 or +91
    are accepted and taken off."""
    text = str(value).translate(_MOBILE_DIGITS) if isinstance(value, (str, int)) and not isinstance(value, bool) else ""
    digits = re.sub(r"[\s\-().]", "", text)
    if digits.startswith("+91"):
        digits = digits[3:]
    elif digits.startswith("0091"):
        digits = digits[4:]
    elif len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if not re.fullmatch(r"[6-9][0-9]{9}", digits):
        raise ValidationError("Please enter a valid 10 digit mobile number.")
    return digits


def visitor_id(value: Any) -> Optional[str]:
    """The random id the website keeps for a visitor: 8 to 64 characters of A-Z a-z 0-9 and -. None when it is missing or not like that."""
    text = value if isinstance(value, str) else ""
    return text if _VISITOR.fullmatch(text) else None
