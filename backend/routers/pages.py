"""
Static Pages Router — CMS-managed standalone pages (Privacy Policy, Terms, etc.).

Public endpoints (cached, TTL 300s):
  GET /api/pages/published       — list of published pages (for sitemap / nav links)
  GET /api/pages/slug/{slug}     — single published page by slug

Admin endpoints (require_device):
  GET    /api/pages              — list (status/search/skip/limit)
  GET    /api/pages/stats        — counts by status
  GET    /api/pages/{id}         — single (admin sees non-published)
  POST   /api/pages              — create
  PUT    /api/pages/{id}         — update
  POST   /api/pages/{id}/{publish|archive|draft}
  DELETE /api/pages/{id}
"""
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session
from sqlalchemy import or_, func
from pydantic import BaseModel
from typing import Optional, Literal
from datetime import datetime, timezone
import re
import os
import math

try:
    import nh3
    _HAS_NH3 = True
except ImportError:
    _HAS_NH3 = False

from database import get_db
from models import StaticPage, DeviceSession
from cache import cache
from routers.auth import require_device

router = APIRouter(prefix="/api/pages", tags=["pages"])


# ─────────────────────────────────────────────────────────────────
# HTML sanitization (same allowlist as blogs)
# ─────────────────────────────────────────────────────────────────

_PAGE_ALLOWED_TAGS = {
    "p", "br", "hr", "span", "div",
    "h1", "h2", "h3", "h4", "h5", "h6",
    "strong", "b", "em", "i", "u", "s", "sub", "sup", "small",
    "ul", "ol", "li",
    "blockquote", "pre", "code",
    "a", "img",
    "table", "thead", "tbody", "tr", "th", "td",
    "figure", "figcaption",
}
_PAGE_ALLOWED_ATTRS = {
    "a": {"href", "title", "target"},
    "img": {"src", "alt", "title", "width", "height", "loading", "fetchpriority"},
    "span": {"style", "class"},
    "div": {"style", "class"},
    "p": {"style", "class"},
    "td": {"colspan", "rowspan", "style"},
    "th": {"colspan", "rowspan", "style"},
    "pre": {"class"},
    "code": {"class"},
    "figure": {"class"},
    "blockquote": {"style", "class"},
}


def _sanitize_html(raw: Optional[str]) -> Optional[str]:
    if raw is None:
        return None
    if not _HAS_NH3:
        return raw
    return nh3.clean(
        raw,
        tags=_PAGE_ALLOWED_TAGS,
        attributes=_PAGE_ALLOWED_ATTRS,
        # "data" intentionally excluded (IIN-188): inline base64 data-URI images
        # must never enter CMS content — they caused multi-MB Privacy/Terms pages.
        url_schemes={"http", "https", "mailto", "tel"},
        clean_content_tags={"script", "style", "iframe", "object", "embed", "form"},
    )


# ─────────────────────────────────────────────────────────────────
# Base64 data-URI handling (IIN-188)
# ─────────────────────────────────────────────────────────────────

import base64 as _base64
import uuid as _uuid
import logging as _logging

_pg_logger = _logging.getLogger(__name__)

_DATA_URI_RE = re.compile(r"^data:image/(png|jpe?g|webp|gif);base64,", re.IGNORECASE)
_MIME_EXT = {"image/jpeg": ".jpg", "image/jpg": ".jpg", "image/png": ".png",
             "image/webp": ".webp", "image/gif": ".gif"}


def _decode_data_uri(data_uri: str):
    """Parse a data:image/...;base64,... URI. Returns (bytes, ext) or (None, None)."""
    if not _DATA_URI_RE.match(data_uri or ""):
        return None, None
    try:
        header, _, b64data = data_uri.partition(",")
        mime = header.split(";")[0].replace("data:", "").lower()
        ext = _MIME_EXT.get(mime, ".png")
        return _base64.b64decode(b64data), ext
    except Exception:
        return None, None


def _get_r2_client(db: Session):
    """Return (boto3_s3_client, r2_settings) when R2 is active; else (None, None)."""
    try:
        import boto3
        from models import R2Settings
        r2 = db.query(R2Settings).first()
        if not r2 or not r2.is_active or not r2.account_id or not r2.secret_access_key or not r2.bucket_name:
            return None, None
        account = (r2.account_id or "").strip()
        if "r2.cloudflarestorage.com" in account:
            endpoint = account if account.startswith("http") else f"https://{account}"
        else:
            endpoint = f"https://{account}.r2.cloudflarestorage.com"
        s3 = boto3.client(
            service_name="s3",
            endpoint_url=endpoint,
            aws_access_key_id=r2.access_key_id,
            aws_secret_access_key=r2.secret_access_key,
            region_name="auto",
        )
        return s3, r2
    except Exception:
        return None, None


def _upload_bytes(content: bytes, key: str, content_type: str, db: Session) -> Optional[str]:
    """Upload bytes to R2 (local uploads/ fallback). Returns public URL or None."""
    s3, r2 = _get_r2_client(db)
    if s3 and r2:
        try:
            s3.put_object(Bucket=r2.bucket_name, Key=key, Body=content, ContentType=content_type)
            pub = (r2.public_url or "").rstrip("/")
            if pub:
                return f"{pub}/{key}"
        except Exception as e:
            _pg_logger.warning("R2 upload failed for page image, falling back to local: %s", e)
    try:
        local_rel = f"uploads/{key}"
        os.makedirs(os.path.dirname(local_rel), exist_ok=True)
        with open(local_rel, "wb") as f:
            f.write(content)
        return f"/{local_rel}"
    except Exception as e:
        _pg_logger.error("Local upload fallback failed for page image: %s", e)
        return None


def _convert_featured_image(value: Optional[str], db: Session, page_label: str) -> Optional[str]:
    """Convert a data-URI featured image to an uploaded CDN/local URL.

    Non-data-URI values pass through unchanged. Conversion failures keep the
    original value rather than silently dropping the page image.
    """
    if not value or not value.startswith("data:"):
        return value
    raw, ext = _decode_data_uri(value)
    if raw is None:
        _pg_logger.warning("Page %s: undecodable data-URI featured image dropped", page_label)
        return None
    key = f"images/pages/{_uuid.uuid4().hex}{ext}"
    ct = f"image/{ext.lstrip('.')}" if ext != ".jpg" else "image/jpeg"
    url = _upload_bytes(raw, key, ct, db)
    return url or None


# ─────────────────────────────────────────────────────────────────
# Slug helpers
# ─────────────────────────────────────────────────────────────────

def _slugify(text: str) -> str:
    text = (text or "").lower().strip()
    text = re.sub(r"[^\w\s-]", "", text)
    text = re.sub(r"[\s_-]+", "-", text)
    text = re.sub(r"^-+|-+$", "", text)
    return text


def _unique_slug(base: str, db: Session, exclude_id: int = None) -> str:
    slug = _slugify(base)[:200] or "page"
    candidate = slug
    n = 1
    while True:
        q = db.query(StaticPage).filter(StaticPage.slug == candidate)
        if exclude_id:
            q = q.filter(StaticPage.id != exclude_id)
        if not q.first():
            return candidate
        candidate = f"{slug}-{n}"
        n += 1


# ─────────────────────────────────────────────────────────────────
# Serialiser
# ─────────────────────────────────────────────────────────────────

def _page_out(p: StaticPage, full: bool = False) -> dict:
    base = {
        "id": p.id,
        "title": p.title,
        "slug": p.slug,
        "excerpt": p.excerpt,
        "featured_image": p.featured_image,
        "status": p.status,
        "seo_title": p.seo_title,
        "seo_description": p.seo_description,
        "seo_keywords": p.seo_keywords,
        "show_in_sitemap": p.show_in_sitemap,
        "published_at": p.published_at.isoformat() if p.published_at else None,
        "created_at": p.created_at.isoformat() if p.created_at else None,
        "updated_at": p.updated_at.isoformat() if p.updated_at else None,
    }
    if full:
        base["content"] = p.content
    return base


# ═══════════════════════════════════════════════════════════════
# PUBLIC ENDPOINTS (cached)
# ═══════════════════════════════════════════════════════════════

@router.get("/published")
def list_published_pages(response: Response, db: Session = Depends(get_db)):
    """Public: list of published pages (for sitemap / nav links)."""
    response.headers["Cache-Control"] = "public, max-age=60"
    cached = cache.get("pages_published")
    if cached is not None:
        return cached
    items = (
        db.query(StaticPage)
        .filter(StaticPage.status == "published")
        .order_by(StaticPage.title.asc())
        .all()
    )
    result = [
        {
            "id": p.id,
            "title": p.title,
            "slug": p.slug,
            "updated_at": p.updated_at.isoformat() if p.updated_at else None,
            "published_at": p.published_at.isoformat() if p.published_at else None,
            "show_in_sitemap": p.show_in_sitemap,
        }
        for p in items
    ]
    cache.set("pages_published", result)
    return result


@router.get("/slug/{slug}")
def get_page_by_slug(slug: str, response: Response, db: Session = Depends(get_db)):
    """Public: single published page by slug."""
    response.headers["Cache-Control"] = "public, max-age=60"
    cache_key = f"page_{slug}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached
    p = db.query(StaticPage).filter(StaticPage.slug == slug).first()
    if not p or p.status != "published":
        raise HTTPException(status_code=404, detail="Page not found")
    result = _page_out(p, full=True)
    cache.set(cache_key, result)
    return result


# ═══════════════════════════════════════════════════════════════
# ADMIN ENDPOINTS
# ═══════════════════════════════════════════════════════════════

class PageIn(BaseModel):
    title: str
    slug: Optional[str] = None
    excerpt: Optional[str] = None
    content: Optional[str] = None
    featured_image: Optional[str] = None
    status: Optional[str] = "draft"
    seo_title: Optional[str] = None
    seo_description: Optional[str] = None
    seo_keywords: Optional[str] = None
    show_in_sitemap: bool = True
    published_at: Optional[datetime] = None


def _is_admin(request: Request, db: Session) -> bool:
    token = request.headers.get("X-Device-Token")
    if not token:
        return False
    return db.query(DeviceSession).filter(
        DeviceSession.device_token == token,
        DeviceSession.is_approved == True,
    ).first() is not None


def _invalidate(slug: str = None) -> None:
    cache.invalidate("pages_published")
    if slug:
        cache.invalidate(f"page_{slug}")


@router.get("")
def list_pages(
    request: Request,
    status: Optional[str] = None,
    search: Optional[str] = None,
    skip: int = 0,
    limit: int = 100,
    db: Session = Depends(get_db),
):
    # Public callers forced to published-only (mirror blogs.py).
    is_admin = _is_admin(request, db)
    effective_status = status if is_admin else "published"

    q = db.query(StaticPage)
    if effective_status:
        q = q.filter(StaticPage.status == effective_status)
    if search:
        q = q.filter(or_(
            StaticPage.title.ilike(f"%{search}%"),
            StaticPage.excerpt.ilike(f"%{search}%"),
        ))
    total = q.count()
    pages = q.order_by(StaticPage.updated_at.desc()).offset(skip).limit(limit).all()
    return {
        "total": total,
        "items": [_page_out(p) for p in pages],
    }


@router.get("/stats")
def page_stats(db: Session = Depends(get_db)):
    total     = db.query(StaticPage).count()
    published = db.query(StaticPage).filter(StaticPage.status == "published").count()
    drafts    = db.query(StaticPage).filter(StaticPage.status == "draft").count()
    archived  = db.query(StaticPage).filter(StaticPage.status == "archived").count()
    return {
        "total": total,
        "published": published,
        "drafts": drafts,
        "archived": archived,
    }


@router.get("/{page_id}")
def get_page(page_id: int, request: Request, db: Session = Depends(get_db)):
    p = db.query(StaticPage).filter(StaticPage.id == page_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Page not found")
    if p.status != "published" and not _is_admin(request, db):
        raise HTTPException(status_code=404, detail="Page not found")
    return _page_out(p, full=True)


@router.post("")
def create_page(payload: PageIn, device: str = Depends(require_device), db: Session = Depends(get_db)):
    # Slug: use provided slug (slugified) or derive from title.
    base = payload.slug if payload.slug and payload.slug.strip() else payload.title
    slug = _unique_slug(base, db)
    now = datetime.now(timezone.utc)
    pub_date = None
    if payload.published_at:
        pub_date = payload.published_at
    elif payload.status == "published":
        pub_date = now

    page = StaticPage(
        title=payload.title.strip(),
        slug=slug,
        excerpt=payload.excerpt,
        content=_sanitize_html(payload.content),
        featured_image=_convert_featured_image(payload.featured_image, db, slug),
        status=payload.status or "draft",
        seo_title=payload.seo_title,
        seo_description=payload.seo_description,
        seo_keywords=payload.seo_keywords,
        show_in_sitemap=payload.show_in_sitemap,
        published_at=pub_date,
    )
    db.add(page)
    db.commit()
    db.refresh(page)
    _invalidate(slug)
    return _page_out(page, full=True)


@router.put("/{page_id}")
def update_page(page_id: int, payload: PageIn, device: str = Depends(require_device), db: Session = Depends(get_db)):
    p = db.query(StaticPage).filter(StaticPage.id == page_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Page not found")

    old_slug = p.slug

    # Slug: if caller provided a custom slug, slugify + ensure unique; else regenerate from title.
    if payload.slug and payload.slug.strip() and _slugify(payload.slug) != _slugify(p.title):
        new_slug = _unique_slug(payload.slug, db, exclude_id=page_id)
    else:
        new_slug = _unique_slug(payload.title, db, exclude_id=page_id)

    p.title = payload.title.strip()
    p.slug = new_slug
    p.excerpt = payload.excerpt
    p.content = _sanitize_html(payload.content)
    p.featured_image = _convert_featured_image(payload.featured_image, db, new_slug)
    p.seo_title = payload.seo_title
    p.seo_description = payload.seo_description
    p.seo_keywords = payload.seo_keywords
    p.show_in_sitemap = payload.show_in_sitemap

    # Status transitions + publish date (mirror blogs.py).
    old_status = p.status
    new_status = payload.status or old_status
    p.status = new_status
    if payload.published_at:
        p.published_at = payload.published_at
    elif new_status == "published" and old_status != "published":
        p.published_at = datetime.now(timezone.utc)
    elif new_status != "published" and not payload.published_at:
        p.published_at = None

    db.commit()
    db.refresh(p)

    # Invalidate both old and new slug caches (slug may have changed).
    _invalidate(old_slug)
    if new_slug != old_slug:
        _invalidate(new_slug)
    return _page_out(p, full=True)


@router.post("/{page_id}/publish")
def publish_page(page_id: int, device: str = Depends(require_device), db: Session = Depends(get_db)):
    p = db.query(StaticPage).filter(StaticPage.id == page_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Page not found")
    p.status = "published"
    p.published_at = datetime.now(timezone.utc)
    db.commit()
    _invalidate(p.slug)
    return {"message": "published", "id": page_id}


@router.post("/{page_id}/archive")
def archive_page(page_id: int, device: str = Depends(require_device), db: Session = Depends(get_db)):
    p = db.query(StaticPage).filter(StaticPage.id == page_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Page not found")
    p.status = "archived"
    p.published_at = None
    db.commit()
    _invalidate(p.slug)
    return {"message": "archived", "id": page_id}


@router.post("/{page_id}/draft")
def draft_page(page_id: int, device: str = Depends(require_device), db: Session = Depends(get_db)):
    p = db.query(StaticPage).filter(StaticPage.id == page_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Page not found")
    p.status = "draft"
    p.published_at = None
    db.commit()
    _invalidate(p.slug)
    return {"message": "moved to draft", "id": page_id}


@router.delete("/{page_id}")
def delete_page(page_id: int, device: str = Depends(require_device), db: Session = Depends(get_db)):
    p = db.query(StaticPage).filter(StaticPage.id == page_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Page not found")
    slug = p.slug
    db.delete(p)
    db.commit()
    _invalidate(slug)
    return {"message": "deleted"}


@router.post("/migrate-base64-images", dependencies=[Depends(require_device)])
def migrate_base64_images(db: Session = Depends(get_db)):
    """One-time migration (IIN-188): convert data-URI featured images on static
    pages to uploaded CDN/local URLs and strip any inline data-URI images that
    remain in page content.

    Privacy/Terms carried multi-MB base64 featured images which the page route
    then embedded into og:image, twitter:image, JSON-LD and the RSC payload —
    ~8 copies per render (24 MB HTML for privacy-policy).
    """
    migrated_images = 0
    migrated_content = 0
    failed: list[dict] = []
    pages = db.query(StaticPage).filter(StaticPage.featured_image.like("data:%")).all()
    for p in pages:
        url = _convert_featured_image(p.featured_image, db, p.slug)
        if url:
            p.featured_image = url
            migrated_images += 1
        else:
            p.featured_image = None
            failed.append({"type": "featured_image", "id": p.id, "slug": p.slug, "reason": "conversion failed — image removed"})

    # Content: sanitizer now blocks data URIs, but clean up any legacy rows.
    for p in db.query(StaticPage).filter(StaticPage.content.like("%data:image%")).all():
        cleaned, n = re.subn(r'<img[^>]*src="data:image/[^"]*"[^>]*>', "", p.content or "")
        if n:
            p.content = cleaned
            migrated_content += n
            _invalidate(p.slug)

    db.commit()
    return {
        "migrated_featured_images": migrated_images,
        "stripped_content_images": migrated_content,
        "failed": failed,
        "total_pages_scanned": len(pages),
    }
