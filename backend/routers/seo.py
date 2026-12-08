"""
SEO / AEO Router — all SEO and Answer-Engine-Optimization endpoints.

Public reads (GET) are open; writes (POST/PUT/DELETE) require device auth,
matching the existing pattern used across the codebase.
"""
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session
from sqlalchemy import func, desc
from pydantic import BaseModel
from typing import Optional, List
from datetime import datetime, date, timezone
import json
import re
import httpx
import os

from database import get_db
from cache import cache
from models import (
    SiteSettings, SeoPageMeta, Redirect, CourseFaq, Course,
    GscProperty, GscQueryStat, BlogPost, FAQ, CourseExtendedContent,
    AISettings, SeoFooterDirectory, CareerJobPost, CareerCategory, StaticPage,
)
from routers.auth import require_device
from helpers import rewrite_url
from routers.settings import _call_openrouter_chat, _extract_json

router = APIRouter(prefix="/api/seo", tags=["SEO / AEO"])

# ── Smoke/test exclusion for public SEO surfaces (IIN-188) ──
# llms.txt / llms-full.txt must never list smoke/test artifacts. Mirrors the
# guard in routers/courses.py; SMOKE_PUBLISH_ALLOWED=1 (local test tooling)
# keeps smoke courses visible so the smoke scripts can assert on them.
_SMOKE_TOKEN_RE = re.compile(r"(?:^|[-_ ])(smoke|microsmoke|smoketest)(?:[-_ ]|$)", re.IGNORECASE)
_SMOKE_PREFIX_RE = re.compile(r"^(smoke|microsmoke|smoketest|test)", re.IGNORECASE)
_SMOKE_PUBLISH_ALLOWED = os.getenv("SMOKE_PUBLISH_ALLOWED", "0") == "1"


def _is_smoke_or_test_text(title: Optional[str], slug: Optional[str]) -> bool:
    """Smoke/test pattern check on free title/slug pairs (blogs, jobs, pages)."""
    if _SMOKE_PUBLISH_ALLOWED:
        return False
    t = (title or "").strip()
    s = (slug or "").strip()
    return bool(_SMOKE_TOKEN_RE.search(t) or _SMOKE_TOKEN_RE.search(s)
                or _SMOKE_PREFIX_RE.match(t) or _SMOKE_PREFIX_RE.match(s))


def _is_smoke_or_test_course(c) -> bool:
    return _is_smoke_or_test_text(c.title, c.slug)

# ═══════════════════════════════════════════════════════════════
#  PYDANTIC SCHEMAS
# ═══════════════════════════════════════════════════════════════

class SeoSiteSchema(BaseModel):
    og_image_url: Optional[str] = None
    twitter_handle: Optional[str] = None
    canonical_base_url: Optional[str] = None
    google_site_verification: Optional[str] = None
    default_robots_index: Optional[bool] = None
    organization_schema: Optional[str] = None
    llms_txt: Optional[str] = None
    llms_full_enabled: Optional[bool] = None
    ai_bot_allow: Optional[str] = None
    # ── Organization identity (structured entity fields) ──
    org_legal_name: Optional[str] = None
    org_alternate_name: Optional[str] = None
    org_type: Optional[str] = None
    org_phone: Optional[str] = None
    org_email: Optional[str] = None
    org_address_line1: Optional[str] = None
    org_address_line2: Optional[str] = None
    org_city: Optional[str] = None
    org_state: Optional[str] = None
    org_country: Optional[str] = None
    org_postal_code: Optional[str] = None
    org_latitude: Optional[float] = None
    org_longitude: Optional[float] = None
    org_same_as: Optional[str] = None      # JSON array of profile/social URLs
    org_founder_name: Optional[str] = None
    org_founding_date: Optional[str] = None
    org_accreditation: Optional[str] = None
    gsc_refresh_token: Optional[str] = None  # write-only, never returned in GET

class SeoPageMetaSchema(BaseModel):
    page_key: str
    seo_title: Optional[str] = None
    seo_description: Optional[str] = None
    seo_keywords: Optional[str] = None
    canonical_path: Optional[str] = None
    og_image_url: Optional[str] = None
    # NOTE: field is named schema_json_ld (not schema_json) to avoid shadowing
    # pydantic BaseModel.schema_json(). Stored in DB column schema_json.
    schema_json_ld: Optional[str] = None
    # ── Indexing controls (None → leave existing/default) ──
    robots_index: Optional[bool] = None
    robots_follow: Optional[bool] = None
    include_in_sitemap: Optional[bool] = None
    include_in_llms: Optional[bool] = None
    schema_enabled: Optional[bool] = None

class CourseFaqCreate(BaseModel):
    question: str
    answer: str
    is_active: bool = True

class CourseFaqUpdate(BaseModel):
    question: Optional[str] = None
    answer: Optional[str] = None
    is_active: Optional[bool] = None

class CourseFaqReorder(BaseModel):
    id: int
    order_index: int

class RedirectCreate(BaseModel):
    from_path: str
    to_path: str
    status_code: int = 301
    is_active: bool = True

class RedirectUpdate(BaseModel):
    from_path: Optional[str] = None
    to_path: Optional[str] = None
    status_code: Optional[int] = None
    is_active: Optional[bool] = None

class SeoDirectoryLinkItem(BaseModel):
    id: Optional[str] = None
    label: str
    url: str
    is_external: Optional[bool] = False
    order_index: Optional[int] = 0

class SeoDirectoryCategory(BaseModel):
    id: Optional[str] = None
    title: str
    order_index: Optional[int] = 0
    is_active: Optional[bool] = True
    links: List[SeoDirectoryLinkItem] = []

class SeoDirectorySchema(BaseModel):
    tagline: Optional[str] = "#Create Impact"
    show_tagline: Optional[bool] = True
    is_active: Optional[bool] = True
    categories: List[SeoDirectoryCategory] = []



# ═══════════════════════════════════════════════════════════════
#  HELPERS
# ═══════════════════════════════════════════════════════════════

DEFAULT_AI_BOTS = {
    "GPTBot": True,
    "ClaudeBot": True,
    "PerplexityBot": True,
    "Google-Extended": True,
    "CCBot": True,
    "OAI-SearchBot": True,
    "anthropic-ai": True,
}

STATIC_PAGE_KEYS = [
    "home", "courses_list", "micro_courses", "blog_list", "about_us", "about_iinm",
    "mission_vision", "certification", "sample_certificate", "our_team", "contact_us",
    "career", "admission", "notice", "verification", "webinar",
]

# Page keys surfaced in the llms.txt "Pages" section, mapped to their routes.
# Admin include_in_llms / robots_index controls (seo_page_meta) are respected.
LLMS_PAGE_LINKS = [
    ("courses_list", "/courses", "Courses"),
    ("micro_courses", "/micro-courses", "Micro Courses"),
    ("blog_list", "/blog", "Blog"),
    ("admission", "/admission", "Admission"),
    ("about_us", "/about-us", "About Us"),
    ("contact_us", "/contact-us", "Contact Us"),
    ("career", "/career", "Careers"),
]


def _course_route(c: Course) -> str:
    """Canonical public route for a course — micro courses live under /micro-courses/."""
    return "/micro-courses" if (c.course_type or "") == "micro" else "/courses"


def _llms_excluded_page_keys(db: Session) -> set:
    """Page keys excluded from llms output: admin include_in_llms=false or noindex."""
    rows = db.query(SeoPageMeta).all()
    return {p.page_key for p in rows if p.include_in_llms is False or p.robots_index is False}


def _get_ai_bots(settings: SiteSettings) -> dict:
    if settings and settings.ai_bot_allow:
        try:
            parsed = json.loads(settings.ai_bot_allow)
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            pass
    return dict(DEFAULT_AI_BOTS)


def _strip_html(text: str) -> str:
    if not text:
        return ""
    clean = re.sub(r"<[^>]+>", "", text)
    clean = re.sub(r"\s+", " ", clean)
    return clean.strip()


def _get_base_url(db: Session) -> str:
    s = db.query(SiteSettings).first()
    if s and s.canonical_base_url:
        return s.canonical_base_url.rstrip("/")
    return os.getenv("PUBLIC_BASE_URL", "https://iinmedu.com").rstrip("/")


# ═══════════════════════════════════════════════════════════════
#  VALIDATION HELPERS — validation-backed writes (IIN-183 Task 2)
#  Every admin SEO write goes through these so invalid settings are
#  rejected with a clear error instead of breaking public pages.
# ═══════════════════════════════════════════════════════════════

MAX_SCHEMA_JSON_BYTES = 100_000  # 100 KB — oversized JSON-LD is a performance risk
MAX_REDIRECT_CHAIN_DEPTH = 10   # loop guard when following redirect chains

# Deterministic cache invalidation map. Every mutation endpoint below
# invalidates exactly these keys so public reads reflect the save after the
# documented cache window (see documentation/seo-control-plane-api.md).
CACHE_KEYS_SITE = ["seo_site", "site_settings", "seo_llms_txt", "seo_llms_full"]
CACHE_KEYS_PAGES = ["seo_pages", "seo_llms_txt", "seo_llms_full"]
CACHE_KEYS_REDIRECTS = ["seo:redirects"]
CACHE_KEYS_FAQS = ["seo_llms_txt", "seo_llms_full"]
CACHE_KEYS_DIRECTORY = ["seo:directory_links", "seo_llms_full"]


def validate_schema_json(raw: Optional[str]) -> tuple[Optional[str], Optional[str]]:
    """Validate a JSON-LD string for admin save.

    Returns (normalized_json_or_None, error_or_None). Empty/None input is
    valid and normalizes to None (clears the field).
    """
    if raw is None:
        return None, None
    if not isinstance(raw, str):
        return None, "Schema must be a JSON string"
    stripped = raw.strip()
    if not stripped:
        return None, None
    if len(stripped.encode("utf-8")) > MAX_SCHEMA_JSON_BYTES:
        return None, f"Schema JSON too large (>{MAX_SCHEMA_JSON_BYTES // 1000} KB). Move large content into the page itself."
    try:
        parsed = json.loads(stripped)
    except json.JSONDecodeError as e:
        return None, f"Invalid JSON: {e.msg} (line {e.lineno}, column {e.colno})"
    items = parsed if isinstance(parsed, list) else [parsed]
    if not items:
        return None, "Schema JSON must be an object or a non-empty array of objects"
    for i, item in enumerate(items):
        label = f"object {i + 1}" if isinstance(parsed, list) else "schema"
        if not isinstance(item, dict):
            return None, f"Invalid schema: {label} must be a JSON object"
        if not item.get("@context"):
            return None, f"Invalid schema: {label} is missing \"@context\" (expected \"https://schema.org\")"
        if not item.get("@type"):
            return None, f"Invalid schema: {label} is missing \"@type\" (e.g. \"WebPage\", \"Organization\")"
    return json.dumps(parsed, ensure_ascii=False, indent=2), None


def normalize_canonical_path(raw: Optional[str]) -> tuple[Optional[str], Optional[str]]:
    """Normalize a canonical path to a site-relative path.

    Returns (normalized_or_None, error_or_None). Accepts "/path" or an
    absolute URL on the site (path is extracted, query/fragment dropped).
    """
    if raw is None:
        return None, None
    path = raw.strip()
    if not path:
        return None, None
    if any(ch.isspace() for ch in path):
        return None, "Canonical path cannot contain spaces"
    if path.startswith(("http://", "https://")):
        from urllib.parse import urlparse
        parsed = urlparse(path)
        path = parsed.path or "/"
    if not path.startswith("/"):
        path = "/" + path
    path = re.sub(r"/{2,}", "/", path)
    path = path.split("?", 1)[0].split("#", 1)[0]
    if path != "/" and path.endswith("/"):
        path = path.rstrip("/") or "/"
    if ".." in path:
        return None, "Canonical path cannot contain '..'"
    if len(path) > 255:
        return None, "Canonical path too long (max 255 characters)"
    return path, None


def normalize_base_url(raw: Optional[str]) -> tuple[Optional[str], Optional[str]]:
    """Normalize the canonical base URL to scheme://host (no trailing slash)."""
    if raw is None:
        return None, None
    url = raw.strip()
    if not url:
        return None, None
    if any(ch.isspace() for ch in url):
        return None, "Base URL cannot contain spaces"
    if not url.startswith(("http://", "https://")):
        url = "https://" + url
    from urllib.parse import urlparse
    parsed = urlparse(url)
    if not parsed.netloc:
        return None, "Base URL must include a host, e.g. https://iinmedu.com"
    return f"{parsed.scheme}://{parsed.netloc}", None


def validate_same_as(raw: Optional[str]) -> tuple[Optional[str], Optional[str]]:
    """Validate org_same_as: must be a JSON array of http(s) URLs."""
    if raw is None:
        return None, None
    stripped = raw.strip()
    if not stripped:
        return None, None
    try:
        parsed = json.loads(stripped)
    except json.JSONDecodeError as e:
        return None, f"\"Same as\" social links must be a JSON array of URLs. Invalid JSON: {e.msg}"
    if not isinstance(parsed, list) or any(not isinstance(u, str) for u in parsed):
        return None, "\"Same as\" social links must be a JSON array of URL strings, e.g. [\"https://x.com/iinmedu\"]"
    for u in parsed:
        if u and not u.startswith(("http://", "https://")):
            return None, f"\"Same as\" links must be absolute http(s) URLs. Invalid: {u}"
    return json.dumps([u for u in parsed if u], ensure_ascii=False), None


def validate_ai_bot_allow(raw: Optional[str]) -> tuple[Optional[str], Optional[str]]:
    """Validate the admin AI-crawler policy JSON.

    The contract is a JSON object mapping robots user-agent tokens to explicit
    boolean allow flags, e.g. {"GPTBot": true, "CCBot": false}. Rejecting
    malformed policy at write time prevents robots.txt from silently falling
    back to defaults while the admin believes a custom policy is active.
    """
    if raw is None:
        return None, None
    stripped = raw.strip()
    if not stripped:
        return None, None
    try:
        parsed = json.loads(stripped)
    except json.JSONDecodeError as e:
        return None, f"AI bot allow list must be valid JSON: {e.msg}"
    if not isinstance(parsed, dict):
        return None, "AI bot allow list must be a JSON object like {\"GPTBot\": true, \"CCBot\": false}"
    normalized = {}
    for name, allowed in parsed.items():
        if not isinstance(name, str) or not name.strip() or any(ch.isspace() for ch in name.strip()):
            return None, "AI bot names must be non-empty user-agent tokens without spaces"
        if not isinstance(allowed, bool):
            return None, f"AI bot '{name}' must map to true or false"
        normalized[name.strip()] = allowed
    return json.dumps(normalized, ensure_ascii=False), None


def normalize_redirect_path(raw: str, *, is_target: bool) -> tuple[str, Optional[str]]:
    """Normalize a redirect path. from_path must be site-relative; to_path may
    be an absolute http(s) URL (external/offsite redirects are allowed)."""
    path = (raw or "").strip()
    if not path:
        return "", "Path cannot be empty"
    if any(ch.isspace() for ch in path):
        return "", "Redirect path cannot contain spaces"
    if is_target and path.startswith(("http://", "https://")):
        return path, None
    if path.startswith(("http://", "https://")):
        return "", "Use a site-relative path (starting with '/') — external targets belong in to_path only"
    if not path.startswith("/"):
        path = "/" + path
    path = re.sub(r"/{2,}", "/", path).split("?", 1)[0].split("#", 1)[0]
    if len(path) > 500:
        return "", "Redirect path too long (max 500 characters)"
    return path, None


def check_redirect_loops(db: Session, from_path: str, to_path: str, exclude_id: Optional[int] = None) -> Optional[str]:
    """Return an error message if saving this redirect would create a loop or
    an over-deep chain, else None. Follows active redirects from to_path."""
    if from_path == to_path:
        return "A redirect cannot point to itself"
    current = to_path
    seen = {from_path}
    for _ in range(MAX_REDIRECT_CHAIN_DEPTH):
        if current.startswith(("http://", "https://")):
            return None  # absolute target — chain ends here
        row = db.query(Redirect).filter(
            Redirect.from_path == current, Redirect.is_active == True
        )
        if exclude_id is not None:
            row = row.filter(Redirect.id != exclude_id)
        nxt = row.first()
        if not nxt:
            return None
        target = nxt.to_path
        if target in seen:
            return f"Redirect loop detected: '{from_path}' → '{to_path}' → … → '{target}'"
        seen.add(target)
        current = target
    return f"Redirect chain from '{from_path}' exceeds {MAX_REDIRECT_CHAIN_DEPTH} hops — simplify the chain"


# ═══════════════════════════════════════════════════════════════
#  1. GLOBAL SEO / AEO SITE SETTINGS
# ═══════════════════════════════════════════════════════════════

ORG_IDENTITY_FIELDS = [
    "org_legal_name", "org_alternate_name", "org_type", "org_phone", "org_email",
    "org_address_line1", "org_address_line2", "org_city", "org_state", "org_country",
    "org_postal_code", "org_latitude", "org_longitude", "org_same_as",
    "org_founder_name", "org_founding_date", "org_accreditation",
]


@router.get("/site")
def get_seo_site_settings(db: Session = Depends(get_db)):
    """Public: return global SEO/AEO settings (gsc_refresh_token excluded)."""
    cached_val = cache.get("seo_site")
    if cached_val is not None:
        return cached_val
    s = db.query(SiteSettings).first()
    if not s:
        result = {
            "og_image_url": None,
            "twitter_handle": None,
            "canonical_base_url": None,
            "google_site_verification": None,
            "default_robots_index": True,
            "organization_schema": None,
            "llms_txt": None,
            "llms_full_enabled": True,
            "ai_bot_allow": json.dumps(DEFAULT_AI_BOTS),
        }
    else:
        result = {
            "og_image_url": rewrite_url(s.og_image_url),
            "twitter_handle": s.twitter_handle,
            "canonical_base_url": s.canonical_base_url,
            "google_site_verification": s.google_site_verification,
            "default_robots_index": s.default_robots_index if s.default_robots_index is not None else True,
            "organization_schema": s.organization_schema,
            "llms_txt": s.llms_txt,
            "llms_full_enabled": s.llms_full_enabled if s.llms_full_enabled is not None else True,
            "ai_bot_allow": s.ai_bot_allow or json.dumps(DEFAULT_AI_BOTS),
        }
    # ── Organization identity (public-safe structured entity fields) ──
    for field in ORG_IDENTITY_FIELDS:
        result[field] = getattr(s, field, None) if s else None
    cache.set("seo_site", result)
    return result


@router.put("/site")
def update_seo_site_settings(
    req: SeoSiteSchema,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    s = db.query(SiteSettings).first()
    if not s:
        s = SiteSettings()
        db.add(s)
    update_data = req.model_dump(exclude_unset=True)
    save_warnings: list[str] = []

    # ── Validation-backed writes: reject invalid values with clear errors ──
    if "organization_schema" in update_data:
        normalized, error = validate_schema_json(update_data["organization_schema"])
        if error:
            raise HTTPException(status_code=400, detail=f"Organization schema: {error}")
        # Block unverified trust claims (plan decision: no fake/unverified
        # rating schema). aggregateRating/review are stripped on save and at
        # render time; the admin is told via the response warnings.
        if normalized:
            parsed_org = json.loads(normalized)
            stripped_org = _strip_blocked_trust_keys(parsed_org)
            if stripped_org != parsed_org:
                save_warnings.append(
                    "Removed unverified trust claims from organization schema: "
                    + ", ".join(sorted(BLOCKED_TRUST_KEYS))
                    + " require a verified review feed and cannot be published."
                )
                normalized = json.dumps(stripped_org, ensure_ascii=False, indent=2)
        update_data["organization_schema"] = normalized
    if "canonical_base_url" in update_data:
        normalized, error = normalize_base_url(update_data["canonical_base_url"])
        if error:
            raise HTTPException(status_code=400, detail=f"Canonical base URL: {error}")
        update_data["canonical_base_url"] = normalized
    if "org_same_as" in update_data:
        normalized, error = validate_same_as(update_data["org_same_as"])
        if error:
            raise HTTPException(status_code=400, detail=error)
        update_data["org_same_as"] = normalized
    if "ai_bot_allow" in update_data:
        normalized, error = validate_ai_bot_allow(update_data["ai_bot_allow"])
        if error:
            raise HTTPException(status_code=400, detail=error)
        update_data["ai_bot_allow"] = normalized
    if update_data.get("org_email"):
        if "@" not in update_data["org_email"] or "." not in update_data["org_email"].split("@")[-1]:
            raise HTTPException(status_code=400, detail="Organization email is not a valid email address")
    for lat_field, lng_field in [("org_latitude", "org_longitude")]:
        lat = update_data.get(lat_field)
        lng = update_data.get(lng_field)
        if lat is not None and not (-90 <= lat <= 90):
            raise HTTPException(status_code=400, detail="Organization latitude must be between -90 and 90")
        if lng is not None and not (-180 <= lng <= 180):
            raise HTTPException(status_code=400, detail="Organization longitude must be between -180 and 180")

    for field, value in update_data.items():
        if hasattr(s, field):
            if isinstance(value, str) and value.strip() == "":
                setattr(s, field, None)
            else:
                setattr(s, field, value)
    db.commit()
    # Deterministic invalidation: site settings feed metadata, robots, llms output.
    cache.invalidate_many(CACHE_KEYS_SITE)
    response: dict = {"status": "success"}
    if save_warnings:
        response["warnings"] = save_warnings
    return response


# ═══════════════════════════════════════════════════════════════
#  2. STATIC PAGE SEO META
# ═══════════════════════════════════════════════════════════════

@router.get("/pages")
def list_seo_pages(db: Session = Depends(get_db)):
    """Public: list all static page SEO meta."""
    cached_val = cache.get("seo_pages")
    if cached_val is not None:
        return cached_val
    pages = db.query(SeoPageMeta).all()
    result = [_page_out(p) for p in pages]
    cache.set("seo_pages", result)
    return result


@router.get("/pages/{page_key}")
def get_seo_page(page_key: str, db: Session = Depends(get_db)):
    """Public: single page meta."""
    p = db.query(SeoPageMeta).filter(SeoPageMeta.page_key == page_key).first()
    if not p:
        return _page_out(SeoPageMeta(page_key=page_key))
    return _page_out(p)


@router.put("/pages/{page_key}")
def upsert_seo_page(
    page_key: str,
    req: SeoPageMetaSchema,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    p = db.query(SeoPageMeta).filter(SeoPageMeta.page_key == page_key).first()
    if not p:
        p = SeoPageMeta(page_key=page_key)
        db.add(p)
    data = req.model_dump(exclude_unset=True)
    data.pop("page_key", None)  # don't overwrite the key
    # Map schema_json_ld → schema_json DB column
    if "schema_json_ld" in data:
        data["schema_json"] = data.pop("schema_json_ld")

    # ── Validation-backed writes: invalid schema/canonical rejected with 400 ──
    if "schema_json" in data:
        normalized, error = validate_schema_json(data["schema_json"])
        if error:
            raise HTTPException(status_code=400, detail=f"Custom schema: {error}")
        data["schema_json"] = normalized
    if "canonical_path" in data:
        normalized, error = normalize_canonical_path(data["canonical_path"])
        if error:
            raise HTTPException(status_code=400, detail=f"Canonical path: {error}")
        data["canonical_path"] = normalized

    for field, value in data.items():
        if hasattr(p, field):
            if isinstance(value, str) and value.strip() == "":
                setattr(p, field, None)
            else:
                setattr(p, field, value)
    # Stamp explicit meta_updated_at so admin saves are observable in public output.
    p.meta_updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(p)
    cache.invalidate_many(CACHE_KEYS_PAGES)
    return _page_out(p)


def _page_out(p: SeoPageMeta) -> dict:
    return {
        "id": p.id,
        "page_key": p.page_key,
        "seo_title": p.seo_title,
        "seo_description": p.seo_description,
        "seo_keywords": p.seo_keywords,
        "canonical_path": p.canonical_path,
        "og_image_url": rewrite_url(p.og_image_url),
        "schema_json": p.schema_json,
        "robots_index": p.robots_index if p.robots_index is not None else True,
        "robots_follow": p.robots_follow if p.robots_follow is not None else True,
        "include_in_sitemap": p.include_in_sitemap if p.include_in_sitemap is not None else True,
        "include_in_llms": p.include_in_llms if p.include_in_llms is not None else True,
        "schema_enabled": p.schema_enabled if p.schema_enabled is not None else True,
        "meta_updated_at": p.meta_updated_at.isoformat() if p.meta_updated_at else None,
        "updated_at": p.updated_at.isoformat() if p.updated_at else None,
    }


# ═══════════════════════════════════════════════════════════════
#  3. COURSE FAQs (AEO + FAQPage schema)
# ═══════════════════════════════════════════════════════════════

@router.get("/courses/{course_id}/faqs")
def get_course_faqs(course_id: int, db: Session = Depends(get_db)):
    """Public: list active FAQs for a course. Falls back to CourseExtendedContent.faqs_json."""
    faqs = db.query(CourseFaq).filter(
        CourseFaq.course_id == course_id,
        CourseFaq.is_active == True,
    ).order_by(CourseFaq.order_index.asc(), CourseFaq.id.asc()).all()
    if faqs:
        return [_course_faq_out(f) for f in faqs]
    # Fallback: parse faqs_json from extended content
    ext = db.query(CourseExtendedContent).filter(
        CourseExtendedContent.course_id == course_id
    ).first()
    if ext and ext.faqs_json:
        try:
            raw = json.loads(ext.faqs_json)
            if isinstance(raw, list):
                return [
                    {
                        "id": -(i + 1),  # negative IDs to distinguish from DB rows
                        "course_id": course_id,
                        "question": item.get("question") or item.get("q") or "",
                        "answer": item.get("answer") or item.get("a") or "",
                        "order_index": i,
                        "is_active": True,
                        "source": "extended_json",
                    }
                    for i, item in enumerate(raw)
                    if (item.get("question") or item.get("q")) and (item.get("answer") or item.get("a"))
                ]
        except Exception:
            pass
    return []


@router.post("/courses/{course_id}/faqs")
def create_course_faq(
    course_id: int,
    req: CourseFaqCreate,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")
    max_order = db.query(func.max(CourseFaq.order_index)).filter(
        CourseFaq.course_id == course_id
    ).scalar() or 0
    faq = CourseFaq(
        course_id=course_id,
        question=req.question,
        answer=req.answer,
        is_active=req.is_active,
        order_index=max_order + 1,
    )
    db.add(faq)
    db.commit()
    db.refresh(faq)
    cache.invalidate_many(CACHE_KEYS_FAQS)
    return _course_faq_out(faq)


@router.put("/course-faqs/{faq_id}")
def update_course_faq(
    faq_id: int,
    req: CourseFaqUpdate,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    faq = db.query(CourseFaq).filter(CourseFaq.id == faq_id).first()
    if not faq:
        raise HTTPException(status_code=404, detail="FAQ not found")
    data = req.model_dump(exclude_unset=True)
    for field, value in data.items():
        setattr(faq, field, value)
    db.commit()
    cache.invalidate_many(CACHE_KEYS_FAQS)
    return _course_faq_out(faq)


@router.delete("/course-faqs/{faq_id}")
def delete_course_faq(
    faq_id: int,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    faq = db.query(CourseFaq).filter(CourseFaq.id == faq_id).first()
    if not faq:
        raise HTTPException(status_code=404, detail="FAQ not found")
    db.delete(faq)
    db.commit()
    cache.invalidate_many(CACHE_KEYS_FAQS)
    return {"status": "success"}


@router.post("/course-faqs/reorder")
def reorder_course_faqs(
    payload: List[CourseFaqReorder],
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    for item in payload:
        faq = db.query(CourseFaq).filter(CourseFaq.id == item.id).first()
        if faq:
            faq.order_index = item.order_index
    db.commit()
    cache.invalidate_many(CACHE_KEYS_FAQS)
    return {"status": "success"}


def _course_faq_out(f: CourseFaq) -> dict:
    return {
        "id": f.id,
        "course_id": f.course_id,
        "question": f.question,
        "answer": f.answer,
        "order_index": f.order_index,
        "is_active": f.is_active,
        "source": "db",
    }


# ═══════════════════════════════════════════════════════════════
#  4. REDIRECTS
# ═══════════════════════════════════════════════════════════════

@router.get("/redirects")
def list_redirects(db: Session = Depends(get_db)):
    """Public: list all active redirects (used by frontend middleware)."""
    cached_val = cache.get("seo:redirects")
    if cached_val is not None:
        return cached_val
    redirects = db.query(Redirect).filter(Redirect.is_active == True).all()
    result = [_redirect_out(r) for r in redirects]
    cache.set("seo:redirects", result)
    return result


@router.get("/redirects/all")
def list_all_redirects(device: str = Depends(require_device), db: Session = Depends(get_db)):
    """Admin: list ALL redirects (including inactive)."""
    redirects = db.query(Redirect).order_by(Redirect.id.desc()).all()
    return [_redirect_out(r) for r in redirects]


@router.post("/redirects")
def create_redirect(
    req: RedirectCreate,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    from_path, err = normalize_redirect_path(req.from_path, is_target=False)
    if err:
        raise HTTPException(status_code=400, detail=f"From path: {err}")
    to_path, err = normalize_redirect_path(req.to_path, is_target=True)
    if err:
        raise HTTPException(status_code=400, detail=f"To path: {err}")
    if req.status_code not in (301, 302, 307, 308):
        raise HTTPException(status_code=400, detail="Status code must be 301, 302, 307 or 308")
    existing = db.query(Redirect).filter(Redirect.from_path == from_path).first()
    if existing:
        raise HTTPException(status_code=409, detail="A redirect with this 'from_path' already exists")
    loop_error = check_redirect_loops(db, from_path, to_path)
    if loop_error:
        raise HTTPException(status_code=400, detail=loop_error)
    r = Redirect(
        from_path=from_path,
        to_path=to_path,
        status_code=req.status_code,
        is_active=req.is_active,
    )
    db.add(r)
    db.commit()
    db.refresh(r)
    cache.invalidate_many(CACHE_KEYS_REDIRECTS)
    return _redirect_out(r)


@router.put("/redirects/{redirect_id}")
def update_redirect(
    redirect_id: int,
    req: RedirectUpdate,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    r = db.query(Redirect).filter(Redirect.id == redirect_id).first()
    if not r:
        raise HTTPException(status_code=404, detail="Redirect not found")
    data = req.model_dump(exclude_unset=True)
    if "from_path" in data:
        from_path, err = normalize_redirect_path(data["from_path"], is_target=False)
        if err:
            raise HTTPException(status_code=400, detail=f"From path: {err}")
        clash = db.query(Redirect).filter(Redirect.from_path == from_path, Redirect.id != redirect_id).first()
        if clash:
            raise HTTPException(status_code=409, detail="A redirect with this 'from_path' already exists")
        data["from_path"] = from_path
    if "to_path" in data:
        to_path, err = normalize_redirect_path(data["to_path"], is_target=True)
        if err:
            raise HTTPException(status_code=400, detail=f"To path: {err}")
        data["to_path"] = to_path
    if "status_code" in data and data["status_code"] not in (301, 302, 307, 308):
        raise HTTPException(status_code=400, detail="Status code must be 301, 302, 307 or 308")
    final_from = data.get("from_path", r.from_path)
    final_to = data.get("to_path", r.to_path)
    loop_error = check_redirect_loops(db, final_from, final_to, exclude_id=redirect_id)
    if loop_error:
        raise HTTPException(status_code=400, detail=loop_error)
    for field, value in data.items():
        setattr(r, field, value)
    db.commit()
    cache.invalidate_many(CACHE_KEYS_REDIRECTS)
    return _redirect_out(r)


@router.delete("/redirects/{redirect_id}")
def delete_redirect(
    redirect_id: int,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    r = db.query(Redirect).filter(Redirect.id == redirect_id).first()
    if not r:
        raise HTTPException(status_code=404, detail="Redirect not found")
    db.delete(r)
    db.commit()
    cache.invalidate_many(CACHE_KEYS_REDIRECTS)
    return {"status": "success"}


def _redirect_out(r: Redirect) -> dict:
    return {
        "id": r.id,
        "from_path": r.from_path,
        "to_path": r.to_path,
        "status_code": r.status_code or 301,
        "is_active": r.is_active,
        "created_at": r.created_at.isoformat() if r.created_at else None,
    }


# ═══════════════════════════════════════════════════════════════
#  5. SITEMAP STATUS + PING
# ═══════════════════════════════════════════════════════════════

@router.get("/sitemap-status")
def sitemap_status(db: Session = Depends(get_db)):
    """Public: URL counts by type for sitemap status display.

    Counts mirror what /sitemap.xml actually emits: smoke/test artifacts are
    excluded (same guard as the sitemap), so the admin dashboard never shows
    URLs the sitemap does not contain."""
    courses_all = [c for c in db.query(Course).filter(Course.status == "PUBLISHED").all()
                   if not _is_smoke_or_test_course(c)]
    blogs_all = [p for p in db.query(BlogPost).filter(BlogPost.status == "published").all()
                 if not _is_smoke_or_test_text(p.title, p.slug)]
    jobs_all = [j for j in db.query(CareerJobPost).filter(CareerJobPost.status == "open").all()
                if not _is_smoke_or_test_text(j.title, j.slug)]
    cms_pages_all = [p for p in db.query(StaticPage).filter(StaticPage.status == "published").all()
                     if p.show_in_sitemap is not False and not _is_smoke_or_test_text(p.title, p.slug)]
    course_count = len(courses_all)
    blog_count = len(blogs_all)
    career_count = len(jobs_all)
    cms_page_count = len(cms_pages_all)
    excluded_static = {p.page_key for p in db.query(SeoPageMeta).all()
                       if p.include_in_sitemap is False or p.robots_index is False}
    static_count = len([key for key in STATIC_PAGE_KEYS if key not in excluded_static])
    last_course_mod = max((c.updated_at for c in courses_all if c.updated_at), default=None)
    last_blog_mod = max((p.updated_at for p in blogs_all if p.updated_at), default=None)
    last_career_mod = max((j.updated_at or j.published_at for j in jobs_all if j.updated_at or j.published_at), default=None)
    last_cms_mod = max((p.updated_at for p in cms_pages_all if p.updated_at), default=None)
    return {
        "courses": {"count": course_count, "last_modified": last_course_mod.isoformat() if last_course_mod else None},
        "blogs": {"count": blog_count, "last_modified": last_blog_mod.isoformat() if last_blog_mod else None},
        "career": {"count": career_count, "last_modified": last_career_mod.isoformat() if last_career_mod else None},
        "cms_pages": {"count": cms_page_count, "last_modified": last_cms_mod.isoformat() if last_cms_mod else None},
        "static": {"count": static_count},
        "total": course_count + blog_count + career_count + cms_page_count + static_count,
        "base_url": _get_base_url(db),
    }


@router.post("/sitemap-ping")
def ping_sitemap(engine: str = "google", device: str = Depends(require_device), db: Session = Depends(get_db)):
    """Admin: ping Google or Bing with the sitemap URL."""
    base = _get_base_url(db)
    sitemap_url = f"{base}/sitemap.xml"
    if engine == "bing":
        ping_url = f"https://www.bing.com/ping?sitemap={sitemap_url}"
    else:
        ping_url = f"https://www.google.com/ping?sitemap={sitemap_url}"
    try:
        resp = httpx.get(ping_url, timeout=15, follow_redirects=True)
        return {"status": "success", "engine": engine, "http_status": resp.status_code, "pinged_url": ping_url}
    except Exception as e:
        return {"status": "error", "engine": engine, "message": str(e)}


# ═══════════════════════════════════════════════════════════════
#  6. llms.txt + llms-full.txt
# ═══════════════════════════════════════════════════════════════

@router.get("/llms-txt")
def get_llms_txt(db: Session = Depends(get_db)):
    """Public: return llms.txt content. Manual override if set, else auto-generated.

    A manual override is served verbatim; when it has drifted from the live
    catalog the response carries `warnings` (IIN-183 Task 4) which the admin
    llms.txt page surfaces with a "Revert to Auto" nudge."""
    cached_val = cache.get("seo_llms_txt")
    if cached_val is not None:
        return cached_val
    s = db.query(SiteSettings).first()
    if s and s.llms_txt and s.llms_txt.strip():
        result = {"content": s.llms_txt, "source": "manual", "warnings": _llms_manual_warnings(db, s.llms_txt)}
    else:
        result = {"content": _auto_generate_llms_txt(db), "source": "auto", "warnings": []}
    cache.set("seo_llms_txt", result)
    return result


@router.put("/llms-txt")
def update_llms_txt(
    payload: dict,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    s = db.query(SiteSettings).first()
    if not s:
        s = SiteSettings()
        db.add(s)
    content = payload.get("content", "")
    s.llms_txt = content.strip() if content and content.strip() else None
    db.commit()
    cache.invalidate("seo_llms_txt")
    return {"status": "success"}


# ── Manual override staleness detection (IIN-183 Task 4) ──
# Smoke-family token anywhere in a line (delimited by start/end/space/-/_/./(/).
# The generic `^test` course-prefix rule is intentionally NOT applied to free
# text — it would false-positive on words like "Testimonials".
_SMOKE_CONTENT_RE = re.compile(r"(?:^|[-_ /\(.])(smoke|microsmoke|smoketest)", re.IGNORECASE)
_COURSE_LINK_RE = re.compile(r"/(micro-courses|courses)/([A-Za-z0-9_-]+)")


def _llms_manual_warnings(db: Session, content: str) -> list:
    """Return staleness warnings for a manual llms.txt override.

    Compares the manual content against the current published catalog:
    smoke/test entries, micro courses linked under the wrong route, links to
    slugs that are no longer published, and published courses missing from
    the override."""
    warnings: list = []
    smoke_lines = [ln.strip() for ln in content.splitlines() if _SMOKE_CONTENT_RE.search(ln)]
    if smoke_lines:
        warnings.append(
            "Contains smoke/test entries (e.g. \"" + smoke_lines[0][:60] + "\") — remove them or revert to auto-generation."
        )
    courses = [c for c in db.query(Course).filter(Course.status == "PUBLISHED").order_by(Course.id.asc()).all()
               if not _is_smoke_or_test_course(c)]
    published = {c.slug: c for c in courses if c.slug}
    referenced: dict = {}
    for route, slug in _COURSE_LINK_RE.findall(content):
        referenced.setdefault(slug, route)
    wrong_route = sorted(
        slug for slug, route in referenced.items()
        if slug in published and (published[slug].course_type or "") == "micro" and route == "courses"
    )
    if wrong_route:
        preview = ", ".join(wrong_route[:5]) + ("…" if len(wrong_route) > 5 else "")
        warnings.append(f"Micro course(s) linked under /courses/ instead of /micro-courses/: {preview}.")
    unknown = sorted(slug for slug in referenced if slug not in published)
    if unknown:
        preview = ", ".join(unknown[:5]) + ("…" if len(unknown) > 5 else "")
        warnings.append(f"Links to course slug(s) that are not currently published: {preview}.")
    missing = sorted(slug for slug in published if slug not in referenced)
    if missing:
        preview = ", ".join(missing[:5]) + ("…" if len(missing) > 5 else "")
        warnings.append(f"{len(missing)} published course(s) not listed — override may be stale: {preview}.")
    return warnings


@router.get("/llms-full")
def get_llms_full(db: Session = Depends(get_db)):
    """Public: auto-generated full markdown dump of all content for LLMs.

    Respects the admin `llms_full_enabled` toggle: when disabled the response
    carries enabled=false and the frontend route serves a 404 instead of the
    file. Cached under `seo_llms_full`; invalidated by the SEO write endpoints
    (CACHE_KEYS_SITE / CACHE_KEYS_FAQS / CACHE_KEYS_DIRECTORY)."""
    cached_val = cache.get("seo_llms_full")
    if cached_val is not None:
        return cached_val
    s = db.query(SiteSettings).first()
    enabled = s.llms_full_enabled if s and s.llms_full_enabled is not None else True
    if not enabled:
        result = {"enabled": False, "content": None}
    else:
        result = {"enabled": True, "content": _auto_generate_llms_full(db)}
    cache.set("seo_llms_full", result)
    return result


def _auto_generate_llms_txt(db: Session) -> str:
    s = db.query(SiteSettings).first()
    site_name = (s.site_name if s else None) or "IINM"
    base = _get_base_url(db)
    lines = [f"# {site_name}", ""]
    desc = (s.meta_description if s else None) or "AI-Powered Connected Learning Platform"
    lines.append(f"> {desc}")
    lines.append("")

    # ── Key pages (curated; admin include_in_llms respected) ──
    llms_excluded = _llms_excluded_page_keys(db)
    page_links = [(key, path, label) for key, path, label in LLMS_PAGE_LINKS if key not in llms_excluded]
    if page_links:
        lines.append("## Pages")
        for _key, path, label in page_links:
            lines.append(f"- [{label}]({base}{path})")
        lines.append("")

    # ── Courses: live batches / ebooks under /courses/, micro under /micro-courses/ ──
    courses = [c for c in db.query(Course).filter(Course.status == "PUBLISHED").order_by(Course.id.asc()).all()
               if not _is_smoke_or_test_course(c)]
    main_courses = [c for c in courses if (c.course_type or "") != "micro"]
    micro_courses = [c for c in courses if (c.course_type or "") == "micro"]
    if main_courses:
        lines.append("## Courses")
        for c in main_courses[:50]:
            title = c.title or "Untitled"
            slug = c.slug or ""
            if slug:
                lines.append(f"- [{title}]({base}/courses/{slug})")
        lines.append("")
    if micro_courses:
        lines.append("## Micro Courses")
        for c in micro_courses[:50]:
            title = c.title or "Untitled"
            slug = c.slug or ""
            if slug:
                lines.append(f"- [{title}]({base}/micro-courses/{slug})")
        lines.append("")
    lines.append("## Blog")
    posts = [p for p in db.query(BlogPost).filter(BlogPost.status == "published").order_by(BlogPost.id.desc()).limit(20).all()
             if not _is_smoke_or_test_text(p.title, p.slug)]
    for p in posts:
        title = p.title or "Untitled"
        slug = p.slug or ""
        if slug:
            lines.append(f"- [{title}]({base}/blog/{slug})")
    lines.append("")
    lines.append("## Career & Job Openings")
    jobs = [j for j in db.query(CareerJobPost).filter(CareerJobPost.status == "open").order_by(CareerJobPost.is_featured.desc(), CareerJobPost.id.desc()).all()
            if not _is_smoke_or_test_text(j.title, j.slug)]
    for j in jobs:
        jtitle = j.title or "Job Opening"
        jslug = j.slug or ""
        if jslug:
            lines.append(f"- [{jtitle}]({base}/career/{jslug})")
    lines.append("")
    lines.append("## FAQs")
    faqs = [f for f in db.query(FAQ).filter(FAQ.is_active == True).order_by(FAQ.order_index.asc()).limit(20).all()
            if not _is_smoke_or_test_text(f.question, None)]
    for f in faqs:
        q = (f.question or "").strip()
        if q:
            lines.append(f"- {q}")
    return "\n".join(lines)


def _auto_generate_llms_full(db: Session) -> str:
    s = db.query(SiteSettings).first()
    site_name = (s.site_name if s else None) or "IINM"
    base = _get_base_url(db)
    parts = [f"# {site_name} — Full Content for LLMs", ""]
    desc = (s.meta_description if s else None) or "AI-Powered Connected Learning Platform"
    parts.append(f"> {desc}")
    parts.append(f"> Website: {base}")
    parts.append("")

    # ── Key pages for discovery (curated; admin include_in_llms respected) ──
    llms_excluded = _llms_excluded_page_keys(db)
    page_links = [(key, path, label) for key, path, label in LLMS_PAGE_LINKS if key not in llms_excluded]
    if page_links:
        parts.append("## Key Pages")
        parts.append("")
        for _key, path, label in page_links:
            parts.append(f"- [{label}]({base}{path})")
        parts.append("")

    # Courses — live batches / ebooks under /courses/, micro under /micro-courses/
    courses = [c for c in db.query(Course).filter(Course.status == "PUBLISHED").order_by(Course.id.asc()).all()
               if not _is_smoke_or_test_course(c)]
    main_courses = [c for c in courses if (c.course_type or "") != "micro"]
    micro_courses = [c for c in courses if (c.course_type or "") == "micro"]

    def _course_details(c, faq_query):
        block = [f"### {c.title}"]
        if c.slug:
            block.append(f"URL: {base}{_course_route(c)}/{c.slug}")
        if c.description:
            block.append(f"Description: {_strip_html(c.description)[:500]}")
        if c.what_you_will_learn:
            block.append(f"What you will learn: {_strip_html(c.what_you_will_learn)[:800]}")
        if c.skill_level:
            block.append(f"Skill level: {c.skill_level}")
        if c.instructor_name:
            block.append(f"Instructor: {c.instructor_name}")
        cfaqs = [fq for fq in faq_query(c.id) if not _is_smoke_or_test_text(fq.question, None)]
        if cfaqs:
            block.append("FAQs:")
            for fq in cfaqs:
                block.append(f"  Q: {fq.question}")
                block.append(f"  A: {_strip_html(fq.answer)[:500]}")
        block.append("")
        return block

    def _active_course_faqs(course_id):
        return db.query(CourseFaq).filter(
            CourseFaq.course_id == course_id, CourseFaq.is_active == True
        ).order_by(CourseFaq.order_index.asc()).all()

    if main_courses:
        parts.append("## Courses")
        parts.append("")
        for c in main_courses:
            parts.extend(_course_details(c, _active_course_faqs))

    if micro_courses:
        parts.append("## Micro Courses")
        parts.append("")
        for c in micro_courses:
            parts.extend(_course_details(c, _active_course_faqs))

    # Blog posts
    parts.append("## Blog Posts")
    parts.append("")
    posts = [p for p in db.query(BlogPost).filter(BlogPost.status == "published").order_by(BlogPost.id.desc()).limit(100).all()
             if not _is_smoke_or_test_text(p.title, p.slug)]
    for p in posts:
        parts.append(f"### {p.title}")
        if p.slug:
            parts.append(f"URL: {base}/blog/{p.slug}")
        if p.excerpt:
            parts.append(f"Summary: {_strip_html(p.excerpt)[:300]}")
        if p.content:
            parts.append(f"Content: {_strip_html(p.content)[:2000]}")
        parts.append("")

    # Career Opportunities
    parts.append("## Career & Job Openings")
    parts.append("")
    open_jobs = [oj for oj in db.query(CareerJobPost).filter(CareerJobPost.status == "open").order_by(CareerJobPost.is_featured.desc(), CareerJobPost.id.desc()).all()
                 if not _is_smoke_or_test_text(oj.title, oj.slug)]
    for oj in open_jobs:
        parts.append(f"### {oj.title}")
        if oj.slug:
            parts.append(f"URL: {base}/career/{oj.slug}")
        if oj.company_name:
            parts.append(f"Company: {oj.company_name}")
        if oj.location:
            parts.append(f"Location: {oj.location}")
        if oj.job_type:
            parts.append(f"Job Type: {oj.job_type}")
        if oj.summary:
            parts.append(f"Summary: {_strip_html(oj.summary)[:400]}")
        if oj.requirements:
            parts.append(f"Requirements: {_strip_html(oj.requirements)[:600]}")
        parts.append("")

    # Global FAQs
    faqs = [f for f in db.query(FAQ).filter(FAQ.is_active == True).order_by(FAQ.order_index.asc()).all()
            if not _is_smoke_or_test_text(f.question, None)]
    if faqs:
        parts.append("## General FAQs")
        parts.append("")
        for f in faqs:
            parts.append(f"Q: {f.question}")
            parts.append(f"A: {_strip_html(f.answer)[:500]}")
            parts.append("")

    return "\n".join(parts)


# ═══════════════════════════════════════════════════════════════
#  7. SEO / AEO SCORE
# ═══════════════════════════════════════════════════════════════

@router.get("/score")
def get_seo_score(
    page_key: Optional[str] = None,
    course_id: Optional[int] = None,
    blog_id: Optional[int] = None,
    db: Session = Depends(get_db),
):
    """Public: compute SEO + AEO score for a page/course/blog."""
    title = None
    description = None
    canonical = None
    og_image = None
    schema_present = False
    faq_count = 0

    if course_id:
        c = db.query(Course).filter(Course.id == course_id).first()
        if not c:
            raise HTTPException(status_code=404, detail="Course not found")
        title = c.seo_title or c.title
        description = c.seo_description or c.description
        canonical = c.slug
        og_image = c.thumbnail_url
        schema_present = True  # Course schema is auto-injected
        faq_count = db.query(CourseFaq).filter(
            CourseFaq.course_id == course_id, CourseFaq.is_active == True
        ).count()
    elif blog_id:
        p = db.query(BlogPost).filter(BlogPost.id == blog_id).first()
        if not p:
            raise HTTPException(status_code=404, detail="Blog post not found")
        title = p.seo_title or p.title
        description = p.seo_description or p.excerpt
        canonical = p.slug
        og_image = p.featured_image
        schema_present = True  # Article schema is auto-injected
    elif page_key:
        pm = db.query(SeoPageMeta).filter(SeoPageMeta.page_key == page_key).first()
        if pm:
            title = pm.seo_title
            description = pm.seo_description
            canonical = pm.canonical_path
            og_image = pm.og_image_url
            schema_present = bool(pm.schema_json)
    else:
        raise HTTPException(status_code=400, detail="Provide page_key, course_id, or blog_id")

    checks = []
    # Title
    title_len = len(title) if title else 0
    checks.append({"name": "title_present", "passed": title_len > 0, "message": f"Title length: {title_len}"})
    checks.append({"name": "title_length", "passed": 30 <= title_len <= 60, "message": f"Ideal 30-60 chars, got {title_len}"})
    # Description
    desc_len = len(description) if description else 0
    checks.append({"name": "description_present", "passed": desc_len > 0, "message": f"Description length: {desc_len}"})
    checks.append({"name": "description_length", "passed": 120 <= desc_len <= 160, "message": f"Ideal 120-160 chars, got {desc_len}"})
    # Canonical
    checks.append({"name": "canonical_set", "passed": bool(canonical), "message": "Canonical URL set" if canonical else "No canonical"})
    # OG image
    checks.append({"name": "og_image_set", "passed": bool(og_image), "message": "OG image set" if og_image else "No OG image"})
    # Schema
    checks.append({"name": "schema_present", "passed": schema_present, "message": "JSON-LD schema present" if schema_present else "No schema"})
    # FAQ (AEO)
    checks.append({"name": "faq_present", "passed": faq_count > 0, "message": f"{faq_count} FAQs"})

    passed_count = sum(1 for c in checks if c["passed"])
    seo_checks = [c for c in checks if c["name"] != "faq_present"]
    seo_passed = sum(1 for c in seo_checks if c["passed"])
    seo_score = round((seo_passed / len(seo_checks)) * 100) if seo_checks else 0
    aeo_score = round((passed_count / len(checks)) * 100) if checks else 0

    return {
        "score": seo_score,
        "aeo_score": aeo_score,
        "checks": checks,
        "faq_count": faq_count,
    }


# ═══════════════════════════════════════════════════════════════
#  8. GOOGLE SEARCH CONSOLE (GSC)
# ═══════════════════════════════════════════════════════════════

@router.get("/gsc/properties")
def list_gsc_properties(device: str = Depends(require_device), db: Session = Depends(get_db)):
    props = db.query(GscProperty).all()
    return [{"id": p.id, "site_url": p.site_url, "is_default": p.is_default} for p in props]


@router.post("/gsc/sync")
def sync_gsc_stats(
    payload: dict,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    """Admin: pull stats from GSC API and store. payload: {property_id, start_date, end_date}"""
    # This is a placeholder — full GSC API integration requires OAuth token.
    # The frontend will trigger this after OAuth is connected.
    property_id = payload.get("property_id")
    start_date = payload.get("start_date")
    end_date = payload.get("end_date")
    if not property_id:
        raise HTTPException(status_code=400, detail="property_id required")
    prop = db.query(GscProperty).filter(GscProperty.id == property_id).first()
    if not prop:
        raise HTTPException(status_code=404, detail="Property not found")
    s = db.query(SiteSettings).first()
    if not s or not s.gsc_refresh_token:
        raise HTTPException(status_code=400, detail="GSC not connected. Complete OAuth first.")
    # TODO: implement full GSC API call with refresh token when OAuth is wired
    return {"status": "not_implemented", "message": "GSC sync requires OAuth token exchange. Use /gsc/oauth/start first."}


@router.get("/gsc/stats")
def get_gsc_stats(
    property_id: Optional[int] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    """Admin: aggregated GSC stats for dashboard."""
    query = db.query(GscQueryStat)
    if property_id:
        query = query.filter(GscQueryStat.property_id == property_id)
    if start_date:
        try:
            query = query.filter(GscQueryStat.date >= date.fromisoformat(start_date))
        except ValueError:
            pass
    if end_date:
        try:
            query = query.filter(GscQueryStat.date <= date.fromisoformat(end_date))
        except ValueError:
            pass

    total_impressions = query.with_entities(func.sum(GscQueryStat.impressions)).scalar() or 0
    total_clicks = query.with_entities(func.sum(GscQueryStat.clicks)).scalar() or 0
    avg_position = query.with_entities(func.avg(GscQueryStat.position)).scalar() or 0
    total_ctr = (total_clicks / total_impressions * 100) if total_impressions > 0 else 0

    top_queries = query.group_by(GscQueryStat.query).with_entities(
        GscQueryStat.query,
        func.sum(GscQueryStat.impressions).label("impressions"),
        func.sum(GscQueryStat.clicks).label("clicks"),
        func.avg(GscQueryStat.position).label("position"),
    ).order_by(desc("clicks")).limit(20).all()

    top_pages = query.group_by(GscQueryStat.page).with_entities(
        GscQueryStat.page,
        func.sum(GscQueryStat.impressions).label("impressions"),
        func.sum(GscQueryStat.clicks).label("clicks"),
        func.avg(GscQueryStat.position).label("position"),
    ).order_by(desc("clicks")).limit(20).all()

    return {
        "summary": {
            "impressions": int(total_impressions),
            "clicks": int(total_clicks),
            "ctr": round(total_ctr, 2),
            "avg_position": round(float(avg_position), 2),
        },
        "top_queries": [
            {"query": q, "impressions": int(i), "clicks": int(c), "position": round(float(p), 2)}
            for q, i, c, p in top_queries
        ],
        "top_pages": [
            {"page": pg, "impressions": int(i), "clicks": int(c), "position": round(float(p), 2)}
            for pg, i, c, p in top_pages
        ],
    }


@router.get("/gsc/oauth/start")
def gsc_oauth_start(device: str = Depends(require_device), db: Session = Depends(get_db)):
    """Admin: begin GSC OAuth flow. Returns authorization URL."""
    # Reuse Google API credentials from contact settings
    from models import ContactSettings
    cs = db.query(ContactSettings).first() if hasattr(db.query(ContactSettings), 'first') else None
    client_id = None
    if cs:
        client_id = getattr(cs, 'google_client_id', None)
    if not client_id:
        # Fallback: check env
        client_id = os.getenv("GOOGLE_CLIENT_ID")
    if not client_id:
        raise HTTPException(status_code=400, detail="Google OAuth client_id not configured. Set it in Google API settings.")
    base = _get_base_url(db)
    redirect_uri = f"{base}/api/seo/gsc/oauth/callback"
    scope = "https://www.googleapis.com/auth/webmasters.readonly"
    auth_url = (
        f"https://accounts.google.com/o/oauth2/v2/auth"
        f"?client_id={client_id}"
        f"&redirect_uri={redirect_uri}"
        f"&response_type=code"
        f"&scope={scope}"
        f"&access_type=offline"
        f"&prompt=consent"
    )
    return {"auth_url": auth_url}


@router.get("/gsc/oauth/callback")
def gsc_oauth_callback(code: str, db: Session = Depends(get_db)):
    """OAuth callback: exchange code for refresh token and store."""
    from models import ContactSettings
    cs = db.query(ContactSettings).first() if hasattr(db.query(ContactSettings), 'first') else None
    client_id = getattr(cs, 'google_client_id', None) if cs else None
    client_secret = getattr(cs, 'google_client_secret', None) if cs else None
    if not client_id or not client_secret:
        raise HTTPException(status_code=400, detail="Google OAuth credentials not configured")
    base = _get_base_url(db)
    redirect_uri = f"{base}/api/seo/gsc/oauth/callback"
    try:
        resp = httpx.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": client_id,
                "client_secret": client_secret,
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
            },
            timeout=15,
        )
        token_data = resp.json()
        refresh_token = token_data.get("refresh_token")
        if not refresh_token:
            raise HTTPException(status_code=400, detail="No refresh_token returned. Try with prompt=consent.")
        s = db.query(SiteSettings).first()
        if not s:
            s = SiteSettings()
            db.add(s)
        s.gsc_refresh_token = refresh_token
        db.commit()
        return {"status": "success", "message": "GSC connected successfully. You can close this window."}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"OAuth exchange failed: {str(e)}")


# ═══════════════════════════════════════════════════════════════
#  9. AI FAQ SUGGESTIONS (AEO — uses existing OpenRouter AI settings)
# ═══════════════════════════════════════════════════════════════

class FaqSuggestionRequest(BaseModel):
    course_id: Optional[int] = None
    context_text: Optional[str] = None  # custom context if no course_id
    count: int = 5
    model: Optional[str] = None  # Override model for this request


@router.post("/ai/suggest-faqs")
async def suggest_faqs_with_ai(
    req: FaqSuggestionRequest,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    """Admin: use existing OpenRouter AI settings to suggest FAQs for a course or custom context.
    Returns suggested Q&A pairs — does NOT save them. Admin reviews and saves via the FAQ CRUD endpoints."""
    settings = db.query(AISettings).first()
    if not settings or not settings.openrouter_api_key:
        raise HTTPException(status_code=400, detail="OpenRouter API key not configured. Set it in AI Settings.")

    # Build context from course or custom text
    context = ""
    course_title = ""
    if req.course_id:
        c = db.query(Course).filter(Course.id == req.course_id).first()
        if not c:
            raise HTTPException(status_code=404, detail="Course not found")
        course_title = c.title or ""
        context = f"Course Title: {c.title}\n"
        if c.description:
            context += f"Description: {_strip_html(c.description)[:500]}\n"
        if c.what_you_will_learn:
            context += f"What you will learn: {_strip_html(c.what_you_will_learn)[:800]}\n"
        if c.target_audience:
            context += f"Target audience: {_strip_html(c.target_audience)[:300]}\n"
        if c.skill_level:
            context += f"Skill level: {c.skill_level}\n"
    elif req.context_text:
        context = req.context_text[:2000]
    else:
        raise HTTPException(status_code=400, detail="Provide course_id or context_text")

    model = req.model or settings.model_general_text or "openai/gpt-4o-mini"
    system_prompt = f"""You are an expert SEO/AEO content creator. Generate exactly {req.count} FAQ (Frequently Asked Questions) pairs for the following content.

Return a JSON object with exactly this structure:
{{
  "faqs": [
    {{
      "question": "Clear, concise question?",
      "answer": "Factual, concise answer (2-3 sentences max)."
    }}
  ]
}}

Rules:
- Questions should be what real users/searchers would ask
- Answers should be factual and directly answer the question
- Keep questions under 80 characters
- Keep answers under 300 characters
- Focus on practical, high-value questions
- Use natural language (not keyword-stuffed)
- You MUST return a valid JSON object. Do NOT include any text before or after the JSON."""

    try:
        raw_text = await _call_openrouter_chat(
            settings.openrouter_api_key, model, system_prompt,
            f"Content context:\n{context}",
            max_tokens=2048, json_mode=True, reasoning_effort="low",
        )
        try:
            parsed = _extract_json(raw_text)
        except ValueError:
            import logging
            logging.error(f"suggest-faqs JSON parse failed. Model: {model}. Raw (first 500): {str(raw_text)[:500]}")
            raise HTTPException(status_code=500, detail=f"AI returned unparseable response. Try a different model. Model used: {model}")
        faqs = parsed.get("faqs", [])
        return {
            "suggestions": faqs[:req.count],
            "course_title": course_title,
            "model": model,
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to generate FAQs: {str(e)}")


# ═══════════════════════════════════════════════════════════════
#  9a. AI GENERATE ORGANIZATION SCHEMA (JSON-LD)
# ═══════════════════════════════════════════════════════════════

class GenerateOrgSchemaRequest(BaseModel):
    model: Optional[str] = None  # Override model for this request


@router.post("/ai/generate-org-schema")
async def generate_org_schema_with_ai(
    req: GenerateOrgSchemaRequest,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    """Admin: use OpenRouter AI to generate an EducationalOrganization JSON-LD schema from site settings."""
    settings = db.query(AISettings).first()
    if not settings or not settings.openrouter_api_key:
        raise HTTPException(status_code=400, detail="OpenRouter API key not configured. Set it in AI Settings.")

    site = db.query(SiteSettings).first()
    site_name = (site.site_name if site else None) or "IINM"
    site_url = (site.canonical_base_url if site else None) or "https://iinmedu.com"
    site_url = site_url.rstrip("/")
    logo_url = ""
    if site and site.logo_url:
        logo_url = site.logo_url if site.logo_url.startswith("http") else f"{site_url}{site.logo_url}"
    description = (site.meta_description if site else None) or "AI-Powered Connected Learning Platform"

    model = req.model or settings.model_general_text or "openai/gpt-4o-mini"

    system_prompt = f"""You are an expert SEO specialist. Generate a schema.org JSON-LD object for an educational organization.

Context:
- Organization name: {site_name}
- Website URL: {site_url}
- Logo URL: {logo_url or "(not available — omit logo field)"}
- Description: {description}
- Type: EducationalOrganization (Indian ed-tech platform)

Rules:
- The JSON-LD object MUST include "@context": "https://schema.org" and "@type": "EducationalOrganization".
- Include: name, url, logo (if available), description, sameAs (empty array if no social links known).
- Include an "address" with addressCountry: "IN".
- Include "areaServed": "IN".
- You MUST return a valid JSON object. Do NOT include any text before or after the JSON.

Return a JSON object with this structure:
{{
  "@context": "https://schema.org",
  "@type": "EducationalOrganization",
  "name": "{site_name}",
  "url": "{site_url}",
  "description": "...",
  "address": {{"@type": "PostalAddress", "addressCountry": "IN"}},
  "areaServed": "IN",
  "sameAs": []
}}
"""

    try:
        raw_text = await _call_openrouter_chat(
            settings.openrouter_api_key, model, system_prompt,
            f"Generate the Organization JSON-LD schema for {site_name}.",
            max_tokens=2048, json_mode=True, reasoning_effort="low",
        )
        try:
            result = _extract_json(raw_text)
        except ValueError:
            import logging
            logging.error(f"generate-org-schema JSON parse failed. Model: {model}. Raw (first 500): {str(raw_text)[:500]}")
            raise HTTPException(status_code=500, detail=f"AI returned unparseable response. Try a different model. Model used: {model}")
        schema_str = json.dumps(result, ensure_ascii=False, indent=2)
        return {"status": "success", "data": {"organization_schema": schema_str}, "model_used": model}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Unexpected server error: {str(e)}")


# ═══════════════════════════════════════════════════════════════
#  10. SEO INTERNAL LINKS DIRECTORY (Footer Keyword Cloud Section)
# ═══════════════════════════════════════════════════════════════

DEFAULT_DIRECTORY_DATA = {
    "tagline": "#Create Impact",
    "show_tagline": True,
    "is_active": True,
    "categories": [
        {
            "id": "top-programs",
            "title": "Top Programs",
            "order_index": 0,
            "is_active": True,
            "links": [
                {"id": "tp-1", "label": "Software and AI Engineering", "url": "/courses", "order_index": 0},
                {"id": "tp-2", "label": "Modern Data Science and ML with Specialization in AI", "url": "/courses", "order_index": 1},
                {"id": "tp-3", "label": "AI Forward Deployed Engineer Program", "url": "/courses", "order_index": 2},
                {"id": "tp-4", "label": "DevOps, Cloud & AI Platform Engineering", "url": "/courses", "order_index": 3},
                {"id": "tp-5", "label": "AI & Machine Learning Program with Agentic AI", "url": "/courses/ai-agentic-software-devlopment", "order_index": 4},
                {"id": "tp-6", "label": "Online PGP in Business and AI", "url": "/courses", "order_index": 5},
                {"id": "tp-7", "label": "Global Master's in Computer Science by Woolf, optional Certification from Oxford", "url": "/courses", "order_index": 6},
                {"id": "tp-8", "label": "Global Master's in Artificial Intelligence by Woolf, optional Certification from Oxford", "url": "/courses", "order_index": 7},
                {"id": "tp-9", "label": "Executive Certification in Business & Technology Management by IIM Trichy", "url": "/courses", "order_index": 8},
                {"id": "tp-10", "label": "AI Engineering Advanced Certification by IIT-Roorkee CEC", "url": "/courses", "order_index": 9},
            ]
        },
        {
            "id": "trending-courses",
            "title": "Trending Courses",
            "order_index": 1,
            "is_active": True,
            "links": [
                {"id": "tc-1", "label": "Full Stack Developer Course", "url": "/courses", "order_index": 0},
                {"id": "tc-2", "label": "Machine Learning Course", "url": "/courses", "order_index": 1},
                {"id": "tc-3", "label": "Data Structures and Algorithms (DSA) Course", "url": "/courses", "order_index": 2},
                {"id": "tc-4", "label": "Web Development Course", "url": "/courses", "order_index": 3},
                {"id": "tc-5", "label": "System Design Course", "url": "/courses", "order_index": 4},
                {"id": "tc-6", "label": "Excel Automation with AI Agents Mastery", "url": "/courses/excel-automation-with-ai-agents-mastery", "order_index": 5},
                {"id": "tc-7", "label": "AI Finance Management Mastery (2026)", "url": "/courses/ai-finance-management-mastery-2026", "order_index": 6},
            ]
        },
        {
            "id": "free-courses",
            "title": "Free Certification Courses",
            "order_index": 2,
            "is_active": True,
            "links": [
                {"id": "fc-1", "label": "Python Course for Beginners", "url": "/courses", "order_index": 0},
                {"id": "fc-2", "label": "Free Agentic AI Course", "url": "/courses", "order_index": 1},
                {"id": "fc-3", "label": "DBMS Course", "url": "/courses", "order_index": 2},
                {"id": "fc-4", "label": "Java Course", "url": "/courses", "order_index": 3},
                {"id": "fc-5", "label": "React JS Course", "url": "/courses", "order_index": 4},
                {"id": "fc-6", "label": "Python & SQL For Data Science", "url": "/courses", "order_index": 5},
                {"id": "fc-7", "label": "Computer Networking Course", "url": "/courses", "order_index": 6},
                {"id": "fc-8", "label": "Operating System Course", "url": "/courses", "order_index": 7},
                {"id": "fc-9", "label": "SQL using MySQL Course", "url": "/courses", "order_index": 8},
                {"id": "fc-10", "label": "C++ Course", "url": "/courses", "order_index": 9},
                {"id": "fc-11", "label": "Javascript Course", "url": "/courses", "order_index": 10},
                {"id": "fc-12", "label": "DSA Java Course", "url": "/courses", "order_index": 11},
            ]
        },
        {
            "id": "tutorials",
            "title": "Tutorial",
            "order_index": 3,
            "is_active": True,
            "links": [
                {"id": "tut-1", "label": "Data Structure Tutorial", "url": "/blog", "order_index": 0},
                {"id": "tut-2", "label": "Agentic AI Tutorial", "url": "/blog", "order_index": 1},
                {"id": "tut-3", "label": "Python Tutorial", "url": "/blog", "order_index": 2},
                {"id": "tut-4", "label": "Java Tutorial", "url": "/blog", "order_index": 3},
                {"id": "tut-5", "label": "DBMS Tutorial", "url": "/blog", "order_index": 4},
                {"id": "tut-6", "label": "C Tutorial", "url": "/blog", "order_index": 5},
                {"id": "tut-7", "label": "JavaScript Tutorial", "url": "/blog", "order_index": 6},
                {"id": "tut-8", "label": "C++ Tutorial", "url": "/blog", "order_index": 7},
                {"id": "tut-9", "label": "Data Science Tutorial", "url": "/blog", "order_index": 8},
                {"id": "tut-10", "label": "CSS Tutorial", "url": "/blog", "order_index": 9},
                {"id": "tut-11", "label": "Software Engineering Tutorial", "url": "/blog", "order_index": 10},
                {"id": "tut-12", "label": "HTML Tutorial", "url": "/blog", "order_index": 11},
            ]
        },
        {
            "id": "career-resources",
            "title": "Career Advice Resources",
            "order_index": 4,
            "is_active": True,
            "links": [
                {"id": "car-1", "label": "Machine Learning Roadmap", "url": "/career", "order_index": 0},
                {"id": "car-2", "label": "SDE Roadmap", "url": "/career", "order_index": 1},
                {"id": "car-3", "label": "Web Development Roadmap", "url": "/career", "order_index": 2},
                {"id": "car-4", "label": "Python Developer Roadmap", "url": "/career", "order_index": 3},
                {"id": "car-5", "label": "AI Engineer Roadmap", "url": "/career", "order_index": 4},
                {"id": "car-6", "label": "MLOps Roadmap", "url": "/career", "order_index": 5},
                {"id": "car-7", "label": "Data Engineer Roadmap", "url": "/career", "order_index": 6},
                {"id": "car-8", "label": "Agentic AI Roadmap", "url": "/career", "order_index": 7},
                {"id": "car-9", "label": "React Roadmap", "url": "/career", "order_index": 8},
                {"id": "car-10", "label": "DevOps Roadmap", "url": "/career", "order_index": 9},
            ]
        }
    ]
}


@router.get("/directory-links")
def get_seo_directory_links(db: Session = Depends(get_db)):
    """Public: returns structured internal linking directory for footer keyword cloud."""
    cached_val = cache.get("seo:directory_links")
    if cached_val:
        return cached_val

    entry = db.query(SeoFooterDirectory).first()
    if not entry:
        # Seed default entry on first request
        entry = SeoFooterDirectory(
            tagline=DEFAULT_DIRECTORY_DATA.get("tagline", "#Create Impact"),
            show_tagline=DEFAULT_DIRECTORY_DATA.get("show_tagline", True),
            is_active=DEFAULT_DIRECTORY_DATA.get("is_active", True),
            data_json=json.dumps(DEFAULT_DIRECTORY_DATA.get("categories", [])),
        )
        db.add(entry)
        db.commit()
        db.refresh(entry)

    categories = []
    if entry.data_json:
        try:
            categories = json.loads(entry.data_json)
        except Exception:
            categories = DEFAULT_DIRECTORY_DATA.get("categories", [])

    result = {
        "tagline": entry.tagline or "#Create Impact",
        "show_tagline": entry.show_tagline if entry.show_tagline is not None else True,
        "is_active": entry.is_active if entry.is_active is not None else True,
        "categories": categories,
    }
    cache.set("seo:directory_links", result, ttl=300)
    return result


@router.put("/directory-links")
def update_seo_directory_links(
    payload: SeoDirectorySchema,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    """Admin: updates structured internal linking directory."""
    entry = db.query(SeoFooterDirectory).first()
    if not entry:
        entry = SeoFooterDirectory()
        db.add(entry)

    entry.tagline = payload.tagline or "#Create Impact"
    entry.show_tagline = payload.show_tagline if payload.show_tagline is not None else True
    entry.is_active = payload.is_active if payload.is_active is not None else True
    entry.data_json = json.dumps([c.dict() for c in payload.categories])

    db.commit()
    db.refresh(entry)
    cache.invalidate_many(CACHE_KEYS_DIRECTORY)

    return {
        "status": "success",
        "message": "SEO Directory Links updated successfully",
        "data": {
            "tagline": entry.tagline,
            "show_tagline": entry.show_tagline,
            "is_active": entry.is_active,
            "categories": [c.dict() for c in payload.categories],
        }
    }


@router.post("/directory-links/reset-default")
def reset_seo_directory_links(
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    """Admin: resets SEO directory links to comprehensive default structure."""
    entry = db.query(SeoFooterDirectory).first()
    if not entry:
        entry = SeoFooterDirectory()
        db.add(entry)

    entry.tagline = DEFAULT_DIRECTORY_DATA["tagline"]
    entry.show_tagline = DEFAULT_DIRECTORY_DATA["show_tagline"]
    entry.is_active = DEFAULT_DIRECTORY_DATA["is_active"]
    entry.data_json = json.dumps(DEFAULT_DIRECTORY_DATA["categories"])

    db.commit()
    db.refresh(entry)
    cache.invalidate_many(CACHE_KEYS_DIRECTORY)

    return {
        "status": "success",
        "message": "Reset to default directory links successfully",
        "data": DEFAULT_DIRECTORY_DATA,
    }



# ═══════════════════════════════════════════════════════════════
#  11. VALIDATION — admin preview/validate + dashboard summary
# ═══════════════════════════════════════════════════════════════

class SchemaValidateRequest(BaseModel):
    # Named schema_json_ld (not schema_json) to avoid shadowing
    # pydantic BaseModel.schema_json() — same convention as SeoPageMetaSchema.
    schema_json_ld: str


@router.post("/validate/schema")
def validate_schema_endpoint(
    req: SchemaValidateRequest,
    device: str = Depends(require_device),
):
    """Admin: validate a JSON-LD string WITHOUT saving. Used by the admin
    editors for live validation feedback before a save attempt."""
    normalized, error = validate_schema_json(req.schema_json_ld)
    return {"valid": error is None, "error": error, "normalized": normalized}


def _redirect_cycles(db: Session) -> list[list[str]]:
    """Detect cycles in the active redirect graph (DFS, iterative)."""
    edges: dict[str, str] = {}
    for r in db.query(Redirect).filter(Redirect.is_active == True).all():
        if not r.to_path.startswith(("http://", "https://")):
            edges[r.from_path] = r.to_path
    cycles: list[list[str]] = []
    seen_cycles: set[tuple[str, ...]] = set()
    for start in edges:
        path: list[str] = []
        node = start
        while node in edges and node not in path:
            path.append(node)
            node = edges[node]
        if node in path:  # found a cycle
            idx = path.index(node)
            cycle = path[idx:]
            key = tuple(min(cycle[i:] + cycle[:i] for i in range(len(cycle))))
            if key not in seen_cycles:
                seen_cycles.add(key)
                cycles.append(cycle + [node])
    return cycles


@router.get("/validation/summary")
def validation_summary(device: str = Depends(require_device), db: Session = Depends(get_db)):
    """Admin: validation status across the SEO control plane — powers the
    SEO Dashboard warnings. Checks schema JSON validity (site + per page),
    canonical base URL format, org identity completeness, redirect loops,
    and llms.txt configuration."""
    checks: list[dict] = []
    s = db.query(SiteSettings).first()

    def add_check(name: str, level: str, message: str, fix_path: Optional[str] = None):
        checks.append({"name": name, "level": level, "message": message, "fix_path": fix_path})

    # ── Site-level organization schema ──
    org_schema = s.organization_schema if s else None
    if org_schema:
        _, err = validate_schema_json(org_schema)
        if err:
            add_check("organization_schema", "error", f"Organization schema invalid: {err}", "/admin/seo/site")
        else:
            add_check("organization_schema", "ok", "Organization schema is valid JSON-LD")
    else:
        add_check("organization_schema", "info", "No custom organization schema set (auto schema will be used)", "/admin/seo/site")

    # ── Per-page custom schema ──
    pages = db.query(SeoPageMeta).all()
    invalid_pages = []
    for p in pages:
        if p.schema_json:
            _, err = validate_schema_json(p.schema_json)
            if err:
                invalid_pages.append(f"{p.page_key}: {err}")
    if invalid_pages:
        add_check("page_schema", "error", "Invalid custom schema on: " + "; ".join(invalid_pages), "/admin/seo/pages")
    else:
        add_check("page_schema", "ok", f"All custom page schemas valid ({sum(1 for p in pages if p.schema_json)} set)")

    # ── Canonical base URL ──
    base = s.canonical_base_url if s else None
    if base:
        _, err = normalize_base_url(base)
        add_check("canonical_base_url", "ok" if not err else "error",
                  "Canonical base URL format OK" if not err else f"Canonical base URL invalid: {err}",
                  "/admin/seo/site")
    else:
        add_check("canonical_base_url", "warning", "Canonical base URL not set — falling back to PUBLIC_BASE_URL env", "/admin/seo/site")

    # ── Organization identity completeness (GEO entity signals) ──
    if s:
        missing = [f for f, v in [
            ("legal/brand name", s.org_legal_name or s.site_name),
            ("phone", s.org_phone), ("email", s.org_email),
            ("address", s.org_address_line1 or s.org_city),
            ("social links", s.org_same_as),
        ] if not v]
        if missing:
            add_check("org_identity", "warning", f"Organization identity incomplete — missing: {', '.join(missing)}", "/admin/seo/site")
        else:
            add_check("org_identity", "ok", "Organization identity complete (name, contact, address, socials)")

    # ── Redirect loops ──
    cycles = _redirect_cycles(db)
    if cycles:
        add_check("redirect_loops", "error", "Redirect loop(s) detected: " + " | ".join(" → ".join(c) for c in cycles[:3]), "/admin/seo/redirects")
    else:
        add_check("redirect_loops", "ok", "No redirect loops")

    # ── llms.txt configuration ──
    llms_enabled = s.llms_full_enabled if s and s.llms_full_enabled is not None else True
    add_check("llms_full_enabled", "info" if llms_enabled else "warning",
              "/llms-full.txt is enabled" if llms_enabled else "/llms-full.txt is DISABLED (llms_full_enabled=false)", "/admin/seo/llms")
    if s and s.llms_txt and s.llms_txt.strip():
        add_check("llms_manual", "info", "Manual llms.txt override active — auto generation is bypassed until cleared", "/admin/seo/llms")

    levels = [c["level"] for c in checks]
    overall = "errors" if "error" in levels else ("warnings" if "warning" in levels else "ok")
    return {
        "overall": overall,
        "checks": checks,
        "error_count": levels.count("error"),
        "warning_count": levels.count("warning"),
    }


# ══════════════════════════════════════════════════════════════
#  12. SCHEMA PREVIEW + RICH VALIDATION (IIN-183 Task 3)
#  - Effective Organization/WebSite schema preview (what the homepage emits)
#  - Per-type JSON-LD validation with blocked unverified trust claims
# ══════════════════════════════════════════════════════════════

# Trust claims that must never be published without a verified data source.
# aggregateRating/review require a real, auditable review feed (plan decision:
# no fake/unverified rating schema or claims).
BLOCKED_TRUST_KEYS = {"aggregateRating", "review"}


def _strip_blocked_trust_keys(node):
    """Recursively drop blocked trust-claim keys from a parsed schema object."""
    if isinstance(node, dict):
        return {
            k: _strip_blocked_trust_keys(v)
            for k, v in node.items()
            if k not in BLOCKED_TRUST_KEYS
        }
    if isinstance(node, list):
        return [_strip_blocked_trust_keys(v) for v in node]
    return node


def _deep_merge(base: dict, override: dict) -> dict:
    """Field-by-field merge; override wins for keys it provides. None values in
    the override never clear base fields (matches the frontend builder)."""
    out = dict(base)
    for k, v in override.items():
        if v is None:
            continue
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = v
    return out


def _parse_schema_override(raw):
    """Parse an admin override JSON string; None when unset/invalid/not an object."""
    if not raw or not raw.strip():
        return None
    try:
        parsed = json.loads(raw)
    except Exception:
        return None
    if not isinstance(parsed, dict):
        return None
    return _strip_blocked_trust_keys(parsed)


def _build_effective_org_schema(db: Session) -> dict:
    """Server mirror of the frontend Organization schema builder.

    Priority: structured org identity fields (Task 2 control plane) ->
    contact-page settings -> site settings. Unknown fields are omitted, never
    guessed. The admin organization_schema override is merged field-by-field
    with blocked trust claims stripped.
    """
    from models import ContactSettings

    s = db.query(SiteSettings).first()
    cs = db.query(ContactSettings).first()
    base = _get_base_url(db)
    site_name = (s.site_name if s else None) or "IINM"

    org = {
        "@type": "Organization" if (s and (s.org_type or "") == "Organization") else "EducationalOrganization",
        "name": site_name,
        "url": base,
    }
    if s and s.org_legal_name:
        org["legalName"] = s.org_legal_name
    if s and s.org_alternate_name:
        org["alternateName"] = s.org_alternate_name
    if s and s.meta_description:
        org["description"] = s.meta_description
    if s and s.logo_url:
        org["logo"] = {"@type": "ImageObject", "url": rewrite_url(s.logo_url)}

    phone = (s.org_phone if s else None) or (cs.phone1 if cs else None)
    email = (s.org_email if s else None) or (cs.email1 if cs else None)

    street = ", ".join(x for x in [
        (s.org_address_line1 if s else None) or (cs.address_line1 if cs else None),
        (s.org_address_line2 if s else None) or (cs.address_line2 if cs else None),
    ] if x)
    locality = (s.org_city if s else None) or (cs.city if cs else None)
    region = (s.org_state if s else None) or (cs.state if cs else None)
    postal = (s.org_postal_code if s else None) or (cs.pin_code if cs else None)
    country = (s.org_country if s else None) or (cs.country if cs else None)
    address = {"@type": "PostalAddress"}
    if street:
        address["streetAddress"] = street
    if locality:
        address["addressLocality"] = locality
    if region:
        address["addressRegion"] = region
    if postal:
        address["postalCode"] = postal
    if country:
        address["addressCountry"] = country
    if len(address) > 1:
        org["address"] = address

    if phone:
        org["telephone"] = phone
    if email:
        org["email"] = email

    lat = s.org_latitude if s else None
    lng = s.org_longitude if s else None
    if lat is None and cs and cs.map_lat:
        try:
            lat = float(cs.map_lat)
        except (TypeError, ValueError):
            lat = None
    if lng is None and cs and cs.map_lng:
        try:
            lng = float(cs.map_lng)
        except (TypeError, ValueError):
            lng = None
    geo = {"@type": "GeoCoordinates"}
    if lat is not None:
        geo["latitude"] = lat
    if lng is not None:
        geo["longitude"] = lng
    if len(geo) > 1:
        org["geo"] = geo

    same_as = []
    if s and s.org_same_as:
        try:
            parsed = json.loads(s.org_same_as)
            if isinstance(parsed, list):
                same_as = [u for u in parsed if isinstance(u, str) and u.strip()]
        except Exception:
            same_as = []
    if not same_as and cs:
        same_as = [u for u in [
            cs.facebook_url, cs.instagram_url, cs.linkedin_url,
            cs.youtube_url, cs.twitter_url,
        ] if u]
    if same_as:
        org["sameAs"] = same_as

    if phone or email:
        contact_point = {
            "@type": "ContactPoint",
            "contactType": "customer service",
            "url": f"{base}/contact-us",
        }
        if phone:
            contact_point["telephone"] = phone
        if email:
            contact_point["email"] = email
        org["contactPoint"] = contact_point

    if s and s.org_founder_name:
        org["founder"] = {"@type": "Person", "name": s.org_founder_name}
    if s and s.org_founding_date:
        org["foundingDate"] = s.org_founding_date

    override = _parse_schema_override(s.organization_schema if s else None)
    if override:
        org = _deep_merge(org, override)
    return {"@context": "https://schema.org", **org}


@router.get("/schema/preview")
def schema_preview(db: Session = Depends(get_db)):
    """Admin: preview the EFFECTIVE organization + website JSON-LD exactly as
    the homepage emits it (auto schema + admin override, trust claims stripped)."""
    s = db.query(SiteSettings).first()
    base = _get_base_url(db)
    site_name = (s.site_name if s else None) or "IINM"
    website = {
        "@context": "https://schema.org",
        "@type": "WebSite",
        "name": site_name,
        "url": base,
        "potentialAction": {
            "@type": "SearchAction",
            "target": {
                "@type": "EntryPoint",
                "urlTemplate": f"{base}/courses?search={{search_term_string}}",
            },
            "query-input": "required name=search_term_string",
        },
    }
    return {"organization": _build_effective_org_schema(db), "website": website}


# Required / recommended properties per type (Google Rich Results + schema.org
# core). Required-missing -> error; recommended-missing -> warning.
SCHEMA_TYPE_REQUIREMENTS = {
    "Organization": (["name"], ["url", "logo", "description", "address", "telephone", "sameAs"]),
    "EducationalOrganization": (["name"], ["url", "logo", "description", "address", "telephone", "sameAs"]),
    "WebSite": (["name"], ["url", "potentialAction"]),
    "WebPage": (["name"], ["url"]),
    "AboutPage": (["name"], ["url"]),
    "ContactPage": (["name"], ["url"]),
    "Course": (["name", "description"], ["provider", "offers", "courseInstance"]),
    "BlogPosting": (["headline"], ["author", "datePublished", "publisher", "image"]),
    "FAQPage": (["mainEntity"], []),
    "BreadcrumbList": (["itemListElement"], []),
    "ItemList": (["itemListElement"], []),
    "JobPosting": (["title", "description"], ["datePosted", "hiringOrganization", "jobLocation", "validThrough"]),
}


def _validate_jsonld_object(obj) -> dict:
    """Validate a single JSON-LD object. Returns {type, errors, warnings, blocked}."""
    errors = []
    warnings = []
    blocked = []

    if not isinstance(obj, dict):
        return {"type": None, "errors": ["Schema must be a JSON object"], "warnings": warnings, "blocked": blocked}

    def _scan(node, path):
        if isinstance(node, dict):
            for k, v in node.items():
                if k in BLOCKED_TRUST_KEYS:
                    blocked.append(f"{path}{k}")
                else:
                    _scan(v, f"{path}{k}.")
        elif isinstance(node, list):
            for i, v in enumerate(node):
                _scan(v, f"{path}[{i}].")

    _scan(obj, "")

    ctx = obj.get("@context")
    if ctx != "https://schema.org":
        errors.append(f'"@context" must be "https://schema.org" (got {json.dumps(ctx)})')
    schema_type = obj.get("@type")
    if not schema_type or not isinstance(schema_type, str):
        errors.append('"@type" is missing')
    else:
        required, recommended = SCHEMA_TYPE_REQUIREMENTS.get(schema_type, ([], []))
        for k in required:
            if not obj.get(k):
                errors.append(f'{schema_type}: required property "{k}" is missing')
        for k in recommended:
            if not obj.get(k):
                warnings.append(f'{schema_type}: recommended property "{k}" is missing')

    if schema_type == "FAQPage" and isinstance(obj.get("mainEntity"), list):
        for i, q in enumerate(obj["mainEntity"]):
            if not isinstance(q, dict) or not q.get("name") or not (q.get("acceptedAnswer") or {}).get("text"):
                errors.append(f'FAQPage.mainEntity[{i}] needs "name" and "acceptedAnswer"."text"')
    if schema_type == "BreadcrumbList" and isinstance(obj.get("itemListElement"), list):
        for i, li in enumerate(obj["itemListElement"]):
            if not isinstance(li, dict) or not li.get("name"):
                errors.append(f'BreadcrumbList.itemListElement[{i}] needs "name"')
            elif not li.get("position"):
                warnings.append(f'BreadcrumbList.itemListElement[{i}] is missing "position"')

    return {"type": schema_type, "errors": errors, "warnings": warnings, "blocked": blocked}


class SchemaValidateRichRequest(BaseModel):
    schema_json: str


@router.post("/schema/validate")
def schema_validate_rich(
    req: SchemaValidateRichRequest,
    device: str = Depends(require_device),
):
    """Admin: rich JSON-LD validation WITHOUT saving — per-type required /
    recommended properties plus blocked unverified trust claims
    (aggregateRating/review). Complements POST /validate/schema (JSON syntax)."""
    normalized, error = validate_schema_json(req.schema_json)
    if error:
        return {"valid": False, "error": error, "results": []}
    parsed = json.loads(normalized)
    items = parsed if isinstance(parsed, list) else [parsed]
    results = [_validate_jsonld_object(item) for item in items]
    valid = all(not r["errors"] and not r["blocked"] for r in results)
    return {"valid": valid, "error": None, "results": results}
