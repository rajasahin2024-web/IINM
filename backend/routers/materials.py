from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form, Query, Header, BackgroundTasks, Request
from sqlalchemy.orm import Session, selectinload
from sqlalchemy import func
from typing import List, Optional
from pydantic import BaseModel, Field
from datetime import datetime
import os
import uuid
import shutil
import logging
import tempfile
import subprocess
import re
from urllib.parse import urlparse, parse_qs
from dotenv import load_dotenv

load_dotenv()
BASE_URL = os.getenv("BASE_URL", "http://localhost:2007")

from database import get_db
import models
import ebook_storage
from routers.auth import require_device

router = APIRouter(prefix="/api", tags=["materials"])

MAX_FILE_SIZE_BYTES = 500 * 1024 * 1024  # 500 MB

# Extensions that must NEVER be stored — serving them from /uploads would allow
# XSS attacks (HTML/JS execution) or server-side code execution.
BLOCKED_EXTENSIONS = {
    ".html", ".htm", ".xhtml", ".js", ".mjs", ".ts", ".tsx",
    ".jsx", ".php", ".php3", ".php4", ".php5", ".phtml",
    ".asp", ".aspx", ".jsp", ".cgi", ".py", ".rb", ".pl",
    ".sh", ".bat", ".cmd", ".ps1", ".exe", ".dll", ".so",
    ".xml",  # can trigger SSRF in some parsers
}

def _safe_http_url(url: str) -> str:
    """Return a stripped http(s) URL or raise a 400 validation error."""
    value = (url or "").strip()
    parsed = urlparse(value)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise HTTPException(status_code=400, detail="Enter a valid http(s) URL")
    return value


def validate_youtube_url(url: str) -> str:
    """Validate a YouTube watch/share/embed/shorts URL without requiring the YouTube API.

    Private and unlisted videos use the same URL shape as public videos. We do not
    call YouTube or require credentials; access is still controlled by YouTube when
    the student opens the link/embed.
    """
    value = _safe_http_url(url)
    parsed = urlparse(value)
    host = parsed.netloc.lower().split(":", 1)[0]
    valid_host = host in {
        "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com",
        "youtu.be", "www.youtu.be", "youtube-nocookie.com", "www.youtube-nocookie.com",
    }
    if not valid_host:
        raise HTTPException(status_code=400, detail="Enter a valid YouTube link")
    video_id = None
    if host.endswith("youtu.be"):
        video_id = parsed.path.strip("/").split("/")[0]
    elif parsed.path == "/watch":
        video_id = (parse_qs(parsed.query).get("v") or [None])[0]
    else:
        match = re.match(r"^/(embed|shorts|live)/([^/?#]+)", parsed.path)
        if match:
            video_id = match.group(2)
    if not video_id or not re.match(r"^[A-Za-z0-9_-]{6,20}$", video_id):
        raise HTTPException(status_code=400, detail="Enter a valid YouTube video link")
    return value


def validate_google_drive_url(url: str) -> str:
    """Validate a Google Drive/Docs sharing link. This is a no-integration path:
    the link is stored as provided and no Google credential or API is required."""
    value = _safe_http_url(url)
    parsed = urlparse(value)
    host = parsed.netloc.lower().split(":", 1)[0]
    if host not in {"drive.google.com", "docs.google.com"}:
        raise HTTPException(status_code=400, detail="Enter a valid Google Drive or Google Docs link")
    if not parsed.path or parsed.path == "/":
        raise HTTPException(status_code=400, detail="Enter a link to a specific Google Drive file")
    return value


def detect_file_type(filename: str, content_type: str = "") -> str:
    ext = os.path.splitext(filename or "")[1].lower()
    ctype = (content_type or "").lower()
    if ext in [".mp4", ".mov", ".avi", ".mkv", ".webm"] or ctype.startswith("video/"):
        return "video"
    if ext == ".pdf" or ctype == "application/pdf":
        return "pdf"
    if ext in [".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg"] or ctype.startswith("image/"):
        return "image"
    return "document"


def video_pipeline_status(db: Session) -> dict:
    """Admin-facing preflight state for direct-video streaming/transcoding."""
    from hls.ffmpeg_check import get_ffmpeg_status

    ffmpeg = get_ffmpeg_status()
    r2_settings = db.query(models.R2Settings).first()
    storage_configured = bool(
        r2_settings and r2_settings.is_active and r2_settings.account_id
        and r2_settings.access_key_id and r2_settings.secret_access_key and r2_settings.bucket_name
    )
    public_url_configured = bool(r2_settings and (r2_settings.public_url or "").strip())
    hls_enabled = bool(r2_settings and r2_settings.hls_enabled)
    issues = []
    if not ffmpeg["installed"]:
        issues.append("FFmpeg is not installed on the API server")
    if not storage_configured:
        issues.append("Cloudflare R2 storage is not fully configured or active")
    if not public_url_configured:
        issues.append("R2 public URL is missing")
    if not hls_enabled:
        issues.append("HLS transcoding is disabled in R2 settings")
    available = not issues
    if available:
        action = "Video streaming pipeline is ready. Uploads will be transcoded in the background."
    elif not ffmpeg["installed"]:
        action = ffmpeg["install_hint"]
    elif not storage_configured or not public_url_configured:
        action = "Open Settings, Cloud Storage (R2), complete the storage configuration, then retry the video upload."
    else:
        action = "Open Settings, Cloud Storage (R2) and enable HLS transcoding, then retry the video upload."
    return {
        "available": available,
        "ffmpeg_installed": ffmpeg["installed"],
        "ffmpeg_version": ffmpeg["version"],
        "ffmpeg_install_hint": ffmpeg["install_hint"],
        "storage_configured": storage_configured,
        "public_url_configured": public_url_configured,
        "hls_enabled": hls_enabled,
        "issues": issues,
        "recommended_action": action,
    }

def _require_approved_device(
    x_device_token: Optional[str] = Header(None, alias="X-Device-Token"),
    db: Session = Depends(get_db),
) -> str:
    """Require an approved device token to upload or delete materials."""
    if not x_device_token:
        raise HTTPException(status_code=401, detail="X-Device-Token header required")
    from models import DeviceSession
    session = db.query(DeviceSession).filter(
        DeviceSession.device_token == x_device_token,
        DeviceSession.is_approved == True
    ).first()
    if not session:
        raise HTTPException(status_code=401, detail="Unauthorized device")
    return x_device_token

UPLOAD_DIR = "uploads/materials"
THUMB_DIR  = "uploads/thumbnails"
os.makedirs(UPLOAD_DIR, exist_ok=True)
os.makedirs(THUMB_DIR,  exist_ok=True)

R2_MATERIALS_PREFIX = "course-materials/"

# ─── R2 Helper ────────────────────────────────────────────────────────────────

def _get_r2_client(db: Session):
    """Return (boto3_s3_client, r2_settings) when R2 is active; else (None, None)."""
    try:
        import boto3
        r2 = db.query(models.R2Settings).first()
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


# ─── HLS Background Transcode ──────────────────────────────────────────────────

def _generate_thumbnail(video_path: str, output_jpg: str) -> bool:
    """Grab a frame ~1s into the video as a JPEG thumbnail via FFmpeg."""
    try:
        result = subprocess.run(
            ["ffmpeg", "-y", "-ss", "00:00:01", "-i", video_path,
             "-vframes", "1", "-vf", "scale=1280:-2", "-q:v", "3", output_jpg],
            capture_output=True, text=True, timeout=120,
        )
        return result.returncode == 0 and os.path.exists(output_jpg)
    except Exception as e:
        logging.warning(f"Thumbnail generation failed: {e}")
        return False


def _set_hls_status(db: Session, material_id: int, status: str, error: Optional[str] = None):
    """Update hls_status/hls_error on a material row (own transaction)."""
    try:
        mat = db.query(models.CourseMaterial).filter(models.CourseMaterial.id == material_id).first()
        if mat:
            mat.hls_status = status
            mat.hls_error = error
            db.commit()
    except Exception as e:
        db.rollback()
        logging.error(f"Failed to set hls_status={status} for material {material_id}: {e}")


def _r2_key_of_url(url: Optional[str], public_url: str) -> Optional[str]:
    """Extract the R2 object key from a public URL (module-level helper)."""
    if not url or not public_url:
        return None
    pub = public_url.rstrip("/")
    if not url.startswith(pub):
        return None
    return url[len(pub):].lstrip("/")


def _transcode_video_hls_background(material_id: int, source_key: str):
    """Background task: transcode a video to HLS and upload to R2.

    Downloads the source object from R2 straight to a temp file (streaming —
    the video never sits in RAM), transcodes with FFmpeg, uploads the HLS
    output back to R2 and finally deletes the source object (the HLS
    renditions fully replace it).

    Runs after the upload response is sent. Uses its own DB session
    (the request session is closed by then).
    """
    from hls.ffmpeg_check import is_ffmpeg_installed
    from hls.video_transcode import transcode_to_hls, DEFAULT_QUALITIES
    from hls.r2_hls_upload import upload_hls_to_r2
    from database import SessionLocal

    db = SessionLocal()
    temp_input = None
    temp_hls_dir = None
    try:
        # Check HLS is enabled + FFmpeg installed
        r2_settings = db.query(models.R2Settings).first()
        if not r2_settings or not r2_settings.hls_enabled or not r2_settings.is_active:
            logging.info(f"HLS transcode skipped (disabled) for material {material_id}")
            _set_hls_status(db, material_id, "failed", "HLS transcoding is disabled in settings")
            return
        if not is_ffmpeg_installed():
            logging.warning(f"HLS transcode skipped (no FFmpeg) for material {material_id}")
            _set_hls_status(db, material_id, "failed", "FFmpeg is not installed on the server")
            return
        if not r2_settings.public_url or not r2_settings.bucket_name:
            logging.warning(f"HLS transcode skipped (no R2 public_url) for material {material_id}")
            _set_hls_status(db, material_id, "failed", "R2 storage is not fully configured")
            return

        s3, r2 = _get_r2_client(db)
        if not s3 or not r2:
            logging.error(f"R2 client unavailable for HLS transcode (material {material_id})")
            _set_hls_status(db, material_id, "failed", "R2 client unavailable")
            return

        _set_hls_status(db, material_id, "processing")

        # Parse qualities
        qualities = [q.strip() for q in (r2_settings.hls_qualities or "").split(",") if q.strip()] or DEFAULT_QUALITIES

        # Stream the source object from R2 to a temp file (no RAM buffering)
        ext = os.path.splitext(source_key)[1] or ".mp4"
        temp_input = tempfile.NamedTemporaryFile(delete=False, suffix=ext)
        temp_input.close()
        s3.download_file(Bucket=r2.bucket_name, Key=source_key, Filename=temp_input.name)

        # ── Auto-generate a thumbnail if the user didn't provide one ──
        mat = db.query(models.CourseMaterial).filter(models.CourseMaterial.id == material_id).first()
        if mat and not mat.thumbnail_url:
            thumb_name = f"{uuid.uuid4()}.jpg"
            thumb_tmp = os.path.join(tempfile.gettempdir(), f"thumb_{thumb_name}")
            if _generate_thumbnail(temp_input.name, thumb_tmp):
                try:
                    t_key = f"{R2_MATERIALS_PREFIX}thumbnails/{thumb_name}"
                    with open(thumb_tmp, "rb") as tf:
                        s3.put_object(
                            Bucket=r2.bucket_name, Key=t_key, Body=tf.read(),
                            ContentType="image/jpeg",
                        )
                    mat.thumbnail_url = f"{r2.public_url.rstrip('/')}/{t_key}"
                    db.commit()
                    logging.info(f"Auto thumbnail generated for material {material_id}")
                except Exception as e:
                    logging.warning(f"Thumbnail upload failed for material {material_id}: {e}")
                finally:
                    if os.path.exists(thumb_tmp):
                        os.remove(thumb_tmp)

        # Transcode to HLS
        hls_uuid = uuid.uuid4().hex
        temp_hls_dir = os.path.join(tempfile.gettempdir(), f"hls_{hls_uuid}")
        master_path, transcode_err = transcode_to_hls(temp_input.name, temp_hls_dir, qualities)
        if not master_path:
            logging.error(f"HLS transcode failed for material {material_id}: {transcode_err}")
            _set_hls_status(db, material_id, "failed", transcode_err or "FFmpeg transcode failed")
            return

        # Upload HLS output to R2
        r2_prefix = f"course-materials/hls/{hls_uuid}"
        master_url = upload_hls_to_r2(
            s3_client=s3,
            bucket_name=r2.bucket_name,
            public_url=r2.public_url,
            local_dir=temp_hls_dir,
            r2_prefix=r2_prefix,
        )
        # upload_hls_to_r2 already deletes temp_hls_dir
        temp_hls_dir = None

        if not master_url:
            logging.error(f"HLS upload returned no master_url for material {material_id}")
            _set_hls_status(db, material_id, "failed", "HLS upload to storage failed")
            return

        # Success — HLS renditions fully replace the source object.
        # Keep file_url as the original source URL for semantic clarity
        # (the source object itself is deleted from R2 below).
        # The frontend prefers hls_url for playback; file_url is only a
        # fallback used while HLS is not yet ready.
        mat = db.query(models.CourseMaterial).filter(models.CourseMaterial.id == material_id).first()
        if mat:
            mat.hls_url = master_url
            mat.hls_status = "ready"
            mat.hls_error = None
            db.commit()
            logging.info(f"HLS ready for material {material_id}: {master_url}")

        # Delete the now-redundant source object from R2
        try:
            s3.delete_object(Bucket=r2.bucket_name, Key=source_key)
            logging.info(f"Deleted source object {source_key} (material {material_id})")
        except Exception as e:
            logging.warning(f"Failed to delete source object {source_key}: {e}")

    except Exception as e:
        logging.error(f"HLS background transcode error for material {material_id}: {e}")
        _set_hls_status(db, material_id, "failed", str(e)[:500])
    finally:
        # Clean up temp input file
        if temp_input and os.path.exists(temp_input.name):
            os.unlink(temp_input.name)
        # Clean up temp HLS dir if still exists (upload failed before cleanup)
        if temp_hls_dir and os.path.exists(temp_hls_dir):
            shutil.rmtree(temp_hls_dir, ignore_errors=True)
        db.close()


# ─── SCHEMAS ──────────────────────────────────────────────────────────────────

class MaterialDocumentResponse(BaseModel):
    id: int
    material_id: int
    title: str
    description: Optional[str] = None
    file_type: str = "document"
    source_type: str = "upload"
    file_url: Optional[str] = None
    file_key: Optional[str] = None
    mime_type: Optional[str] = None
    file_size: Optional[int] = None
    order_position: int = 0
    created_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class MaterialResponse(BaseModel):
    id: int
    title: str
    description: Optional[str] = None
    lesson_coverage: Optional[str] = None
    tags: Optional[str] = None
    file_type: str
    source_type: str = "upload"
    supporting_documents: List[MaterialDocumentResponse] = Field(default_factory=list)
    file_url: Optional[str] = None
    hls_url: Optional[str] = None
    hls_status: Optional[str] = None
    hls_error: Optional[str] = None
    youtube_url: Optional[str] = None
    thumbnail_url: Optional[str] = None
    file_size: Optional[int] = None
    order_position: int = 0
    ebook_cover_url: Optional[str] = None
    ebook_toc: Optional[list] = None
    ebook_page_count: Optional[int] = None
    has_ebook_file: bool = False

    created_at: datetime

    class Config:
        from_attributes = True

# ─── ROUTES ───────────────────────────────────────────────────────────────────

@router.get("/materials/tags")
def get_all_tags(device: str = Depends(require_device), db: Session = Depends(get_db)):
    rows = db.query(models.CourseMaterial.tags).filter(
        models.CourseMaterial.tags.isnot(None),
        models.CourseMaterial.tags != ""
    ).all()
    tag_set: set[str] = set()
    for (tag_str,) in rows:
        for t in tag_str.split(","):
            t = t.strip()
            if t:
                tag_set.add(t)
    return sorted(tag_set)


@router.get("/materials", response_model=List[MaterialResponse])
def get_all_materials(
    file_type: Optional[str] = Query(None),
    source_type: Optional[str] = Query(None),
    search:    Optional[str] = Query(None),
    tag:       Optional[str] = Query(None),
    device: str = Depends(require_device),
    db: Session = Depends(get_db)
):
    """Global content library — no course filter required."""
    query = db.query(models.CourseMaterial).options(selectinload(models.CourseMaterial.supporting_documents))
    if file_type and file_type != "all":
        query = query.filter(models.CourseMaterial.file_type == file_type)
    if source_type and source_type != "all":
        query = query.filter(models.CourseMaterial.source_type == source_type)
    if search:
        pattern = f"%{search}%"
        query = query.filter(
            (models.CourseMaterial.title.ilike(pattern))
            | (models.CourseMaterial.description.ilike(pattern))
            | (models.CourseMaterial.lesson_coverage.ilike(pattern))
        )
    if tag:
        query = query.filter(models.CourseMaterial.tags.ilike(f"%{tag}%"))
    return query.order_by(models.CourseMaterial.order_position.asc(), models.CourseMaterial.id.desc()).all()




@router.get("/materials/video-pipeline-status")
def get_video_pipeline_status(device: str = Depends(require_device), db: Session = Depends(get_db)):
    """Preflight streaming/transcoding availability before a direct video upload."""
    return video_pipeline_status(db)


# ─── Presigned Direct-to-R2 Upload ────────────────────────────────────────────

class PresignRequest(BaseModel):
    filename: str
    content_type: str = "application/octet-stream"
    size: int


@router.post("/materials/presign")
def presign_material_upload(
    body: PresignRequest,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    """
    Issue a short-lived presigned PUT URL so the browser can upload the file
    directly to R2 — bypassing this server (and any proxy body-size limits)
    entirely. The object is verified when POST /materials confirms the upload.
    """
    if body.size <= 0:
        raise HTTPException(status_code=400, detail="Invalid file size")
    if body.size > MAX_FILE_SIZE_BYTES:
        raise HTTPException(status_code=413, detail="File too large. Maximum allowed size is 500 MB.")

    ext = os.path.splitext(body.filename)[1].lower()
    if ext in BLOCKED_EXTENSIONS:
        raise HTTPException(status_code=400, detail=f"File type '{ext}' is not allowed for security reasons.")

    s3, r2 = _get_r2_client(db)
    if not s3 or not r2:
        raise HTTPException(status_code=503, detail="Storage is not configured")
    pub = (r2.public_url or "").rstrip("/")
    if not pub:
        raise HTTPException(status_code=503, detail="Storage public URL is not configured")

    key = f"{R2_MATERIALS_PREFIX}{uuid.uuid4()}{ext}"
    upload_url = s3.generate_presigned_url(
        "put_object",
        Params={
            "Bucket": r2.bucket_name,
            "Key": key,
            "ContentType": body.content_type,
        },
        ExpiresIn=1800,  # 30 minutes
    )
    return {
        "upload_url": upload_url,
        "file_url": f"{pub}/{key}",
        "file_key": key,
        "expires_in": 1800,
    }


@router.post("/materials/ebook/presign")
def presign_ebook_upload(
    body: PresignRequest,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    """Issue a short-lived presigned PUT URL for a PRIVATE eBook object.
    Unlike /materials/presign this never returns a public URL — the confirmed
    key is stored in CourseMaterial.ebook_file_key and bytes are served only
    via the authenticated reader API."""
    ext = os.path.splitext(body.filename)[1].lower()
    if ext not in ebook_storage.ALLOWED_EBOOK_EXTENSIONS:
        raise HTTPException(status_code=400, detail="eBook files must be PDF")
    if body.size <= 0:
        raise HTTPException(status_code=400, detail="Invalid file size")
    if body.size > ebook_storage.MAX_EBOOK_SIZE_BYTES:
        raise HTTPException(status_code=413, detail="File too large. Maximum allowed size is 200 MB.")

    s3, r2 = _get_r2_client(db)
    if not s3 or not r2:
        raise HTTPException(status_code=503, detail="Storage is not configured")

    key = f"{ebook_storage.EBOOK_R2_PREFIX}{uuid.uuid4()}{ext}"
    upload_url = s3.generate_presigned_url(
        "put_object",
        Params={
            "Bucket": r2.bucket_name,
            "Key": key,
            "ContentType": "application/pdf",
        },
        ExpiresIn=1800,
    )
    return {"upload_url": upload_url, "file_key": key, "expires_in": 1800}


@router.post("/materials/{material_id}/retranscode", response_model=MaterialResponse)
def retranscode_material(
    material_id: int,
    background_tasks: BackgroundTasks = None,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    """Re-run HLS transcoding for a failed/pending video material."""
    mat = db.query(models.CourseMaterial).filter(models.CourseMaterial.id == material_id).first()
    if not mat:
        raise HTTPException(status_code=404, detail="Material not found")
    if mat.file_type != "video":
        raise HTTPException(status_code=400, detail="Only video materials can be transcoded")
    if mat.hls_status not in ("failed", "pending", None):
        raise HTTPException(status_code=409, detail="Transcode already completed or in progress")

    # The source object must still exist in R2 (it is deleted after success)
    s3, r2 = _get_r2_client(db)
    if not s3 or not r2:
        raise HTTPException(status_code=503, detail="Storage is not configured")
    pub = (r2.public_url or "").rstrip("/")
    source_key = None
    if pub and mat.file_url and mat.file_url.startswith(pub):
        candidate = mat.file_url[len(pub):].lstrip("/")
        if not candidate.startswith("course-materials/hls/"):
            try:
                s3.head_object(Bucket=r2.bucket_name, Key=candidate)
                source_key = candidate
            except Exception:
                pass
    if not source_key:
        raise HTTPException(status_code=409, detail="Source file no longer available — please re-upload the video")

    mat.hls_status = "pending"
    mat.hls_error = None
    db.commit()
    db.refresh(mat)

    if background_tasks:
        background_tasks.add_task(
            _transcode_video_hls_background,
            material_id=mat.id,
            source_key=source_key,
        )
    return mat


@router.post("/materials/{material_id}/regenerate-thumbnail", response_model=MaterialResponse)
def regenerate_thumbnail(
    material_id: int,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    """Regenerate a thumbnail from the source video using FFmpeg.

    Works by downloading the source video (or HLS master if source was
    deleted) to a temp file, extracting a frame, uploading the new
    thumbnail to R2, and deleting the old thumbnail object.
    """
    import boto3, tempfile as _tf

    mat = db.query(models.CourseMaterial).filter(models.CourseMaterial.id == material_id).first()
    if not mat:
        raise HTTPException(status_code=404, detail="Material not found")
    if mat.file_type != "video":
        raise HTTPException(status_code=400, detail="Thumbnail regeneration is only available for video materials")

    s3, r2 = _get_r2_client(db)
    if not s3 or not r2:
        raise HTTPException(status_code=503, detail="Storage is not configured")

    pub = (r2.public_url or "").rstrip("/")

    # Determine the source to extract a frame from.
    # Prefer the original source file; fall back to HLS master playlist
    # (FFmpeg can read .m3u8 as input).
    source_url = None
    if mat.file_url and mat.file_url.startswith(pub):
        candidate = mat.file_url[len(pub):].lstrip("/")
        if not candidate.startswith("course-materials/hls/"):
            try:
                s3.head_object(Bucket=r2.bucket_name, Key=candidate)
                source_url = mat.file_url
            except Exception:
                pass
    if not source_url and mat.hls_url:
        source_url = mat.hls_url
    if not source_url:
        raise HTTPException(status_code=409, detail="No source video or HLS stream available to extract a thumbnail from")

    # Download source to temp file (for direct R2 source) or use URL directly for HLS
    temp_input = None
    ff_input = source_url
    if source_url.startswith(pub) and not source_url.endswith(".m3u8"):
        # Download the R2 source object to a temp file
        source_key = source_url[len(pub):].lstrip("/")
        temp_input = tempfile.NamedTemporaryFile(delete=False, suffix=".mp4")
        try:
            s3.download_fileobj(r2.bucket_name, source_key, temp_input)
            temp_input.close()
            ff_input = temp_input.name
        except Exception as e:
            temp_input.close()
            if os.path.exists(temp_input.name):
                os.unlink(temp_input.name)
            raise HTTPException(status_code=500, detail=f"Failed to download source video: {e}")

    # Generate thumbnail with FFmpeg
    thumb_name = f"{uuid.uuid4()}.jpg"
    thumb_tmp = os.path.join(tempfile.gettempdir(), f"thumb_{thumb_name}")
    try:
        ok = _generate_thumbnail(ff_input, thumb_tmp)
        if not ok:
            raise HTTPException(status_code=500, detail="FFmpeg failed to extract a thumbnail frame from the video")

        # Upload new thumbnail to R2
        t_key = f"{R2_MATERIALS_PREFIX}thumbnails/{thumb_name}"
        with open(thumb_tmp, "rb") as tf:
            s3.put_object(Bucket=r2.bucket_name, Key=t_key, Body=tf.read(), ContentType="image/jpeg")
        new_thumb_url = f"{pub}/{t_key}"

        # Delete old thumbnail from R2
        old_key = _r2_key_of_url(mat.thumbnail_url, pub)
        if old_key and old_key.startswith(f"{R2_MATERIALS_PREFIX}thumbnails/"):
            try:
                s3.delete_object(Bucket=r2.bucket_name, Key=old_key)
                logging.info(f"Deleted old thumbnail {old_key} (material {material_id})")
            except Exception as e:
                logging.warning(f"Failed to delete old thumbnail {old_key}: {e}")

        mat.thumbnail_url = new_thumb_url
        db.commit()
        db.refresh(mat)
        logging.info(f"Thumbnail regenerated for material {material_id}: {new_thumb_url}")
        return mat
    finally:
        if os.path.exists(thumb_tmp):
            os.remove(thumb_tmp)
        if temp_input and os.path.exists(temp_input.name):
            os.unlink(temp_input.name)


@router.post("/materials/{material_id}/ai-thumbnail", response_model=MaterialResponse)
async def generate_ai_thumbnail(
    material_id: int,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    """Generate a thumbnail using AI via OpenRouter's Image Generation API.

    Uses the OpenRouter API key from AISettings to generate a visually
    appealing thumbnail based on the material's title and description.
    The generated image is uploaded to R2 and the old thumbnail is deleted.
    """
    import urllib.request as _urllib
    import json as _json
    import base64 as _base64

    mat = db.query(models.CourseMaterial).filter(models.CourseMaterial.id == material_id).first()
    if not mat:
        raise HTTPException(status_code=404, detail="Material not found")

    # Load AI settings — use OpenRouter (already configured by the user)
    from models import AISettings as _AISettings
    ai = db.query(_AISettings).first()
    if not ai or not ai.openrouter_api_key:
        raise HTTPException(status_code=503, detail="AI is not configured — set OpenRouter API key in AI Settings first")
    if not ai.is_active:
        raise HTTPException(status_code=503, detail="AI settings are disabled — enable them in AI Settings first")

    # The selected_model field stores the image generation model slug
    model = ai.selected_model
    if not model:
        raise HTTPException(status_code=503, detail="No image generation model selected — pick one in AI Settings first")

    s3, r2 = _get_r2_client(db)
    if not s3 or not r2:
        raise HTTPException(status_code=503, detail="Storage is not configured")

    pub = (r2.public_url or "").rstrip("/")

    # Build a prompt for thumbnail generation
    title = mat.title or "Educational Video"
    desc = (mat.description or "").strip()
    tags = (mat.tags or "").strip()
    prompt = (
        f"Create a professional, eye-catching YouTube-style video thumbnail. "
        f"Video title: \"{title}\". "
    )
    if desc:
        prompt += f"Description: {desc[:200]}. "
    if tags:
        prompt += f"Topics: {tags}. "
    prompt += (
        "Make it visually appealing with bold text overlay of the title, "
        "relevant imagery, and a modern educational style. "
        "No watermarks, no real faces of identifiable people."
    )

    # Call OpenRouter Image Generation API
    # POST https://openrouter.ai/api/v1/images
    api_url = "https://openrouter.ai/api/v1/images"
    payload = {
        "model": model,
        "prompt": prompt,
        "aspect_ratio": "16:9",
        "n": 1,
    }

    try:
        req_data = _json.dumps(payload).encode("utf-8")
        req = _urllib.Request(
            api_url, data=req_data,
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {ai.openrouter_api_key}",
            },
            method="POST",
        )
        with _urllib.urlopen(req, timeout=120) as resp:
            result = _json.loads(resp.read().decode("utf-8"))
    except _urllib.HTTPError as e:
        err_body = ""
        try:
            err_body = e.read().decode("utf-8")[:1000]
        except Exception:
            pass
        logging.error(f"OpenRouter image API failed for material {material_id}: {e} — {err_body}")
        raise HTTPException(status_code=502, detail=f"AI image generation failed: {e.reason}. {err_body[:300]}")
    except Exception as e:
        logging.error(f"AI thumbnail generation API call failed for material {material_id}: {e}")
        raise HTTPException(status_code=502, detail=f"AI image generation failed: {e}")

    # Extract image data from OpenRouter response
    # Response format: { "data": [ { "b64_json": "..." } ], "usage": {...} }
    image_bytes = None
    try:
        data_list = result.get("data", [])
        if data_list and data_list[0].get("b64_json"):
            image_bytes = _base64.b64decode(data_list[0]["b64_json"])
        elif data_list and data_list[0].get("url"):
            # Some models return a URL instead of base64 — download it
            img_url = data_list[0]["url"]
            img_req = _urllib.Request(img_url)
            with _urllib.urlopen(img_req, timeout=60) as img_resp:
                image_bytes = img_resp.read()
    except Exception as e:
        logging.error(f"Failed to parse AI image response for material {material_id}: {e}")

    if not image_bytes:
        logging.warning(f"AI returned no image for material {material_id}, falling back to FFmpeg thumbnail")
        return regenerate_thumbnail(material_id, device, db)

    # Upload AI-generated thumbnail to R2
    thumb_name = f"{uuid.uuid4()}.jpg"
    t_key = f"{R2_MATERIALS_PREFIX}thumbnails/{thumb_name}"
    try:
        s3.put_object(Bucket=r2.bucket_name, Key=t_key, Body=image_bytes, ContentType="image/jpeg")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to upload AI thumbnail to storage: {e}")

    new_thumb_url = f"{pub}/{t_key}"

    # Delete old thumbnail from R2
    old_key = _r2_key_of_url(mat.thumbnail_url, pub)
    if old_key and old_key.startswith(f"{R2_MATERIALS_PREFIX}thumbnails/"):
        try:
            s3.delete_object(Bucket=r2.bucket_name, Key=old_key)
            logging.info(f"Deleted old thumbnail {old_key} (material {material_id})")
        except Exception as e:
            logging.warning(f"Failed to delete old thumbnail {old_key}: {e}")

    mat.thumbnail_url = new_thumb_url
    db.commit()
    db.refresh(mat)
    logging.info(f"AI thumbnail generated for material {material_id}: {new_thumb_url}")
    return mat


@router.post("/materials", response_model=MaterialResponse)
async def upload_material(
    title:       str                    = Form(...),
    description: Optional[str]          = Form(None),
    lesson_coverage: Optional[str]      = Form(None),
    tags:        Optional[str]          = Form(None),
    youtube_url: Optional[str]          = Form(None),
    google_drive_url: Optional[str]     = Form(None),
    file_url:    Optional[str]          = Form(None),   # presigned-flow: R2 public URL of an already-uploaded object
    file_key:    Optional[str]          = Form(None),   # presigned-flow: R2 object key
    is_ebook:    bool                   = Form(False),  # private eBook upload (PDF only — never a public URL)
    ebook_file_key: Optional[str]       = Form(None),   # presigned ebook flow: confirmed private object key
    ebook_toc:   Optional[str]          = Form(None),   # JSON string: [{"title": "...", "page": 1}]
    ebook_page_count: Optional[int]     = Form(None),
    ebook_cover: Optional[UploadFile]   = File(None),
    file:        Optional[UploadFile]   = File(None),
    thumbnail:   Optional[UploadFile]   = File(None),
    background_tasks: BackgroundTasks   = None,
    device:      str                    = Depends(require_device),
    db: Session = Depends(get_db),
):
    """
    Upload a material.
    - Presigned flow: file already uploaded by the browser directly to R2 —
      pass `file_url` + `file_key` and the object is verified via head_object.
    - Multipart fallback: `file` is stored to R2 (if active) or local uploads/.
    """
    file_url_out  = None
    file_type     = None
    file_size     = None
    thumbnail_url = None
    hls_status    = None
    hls_error     = None
    source_type   = "upload"
    source_key    = None   # R2 key of the source video, when HLS transcode should run
    content       = None   # raw bytes, only in multipart fallback mode
    ebook_key     = None   # private storage key for eBook materials
    ebook_cover_url = None

    if not is_ebook:
        source_count = sum([
            bool(youtube_url and youtube_url.strip()),
            bool(google_drive_url and google_drive_url.strip()),
            bool(file_key and file_url),
            bool(file),
        ])
        if source_count != 1:
            raise HTTPException(status_code=400, detail="Choose exactly one material source: file upload, YouTube link, or Google Drive link")

    if is_ebook:
        # ── Private eBook path — bytes never get a public URL ──────────
        if ebook_file_key and ebook_file_key.strip():
            # Presigned flow: confirm the private object exists in storage
            key = ebook_file_key.strip()
            if not key.startswith(ebook_storage.EBOOK_R2_PREFIX):
                raise HTTPException(status_code=400, detail="Invalid ebook storage key")
            s3, r2 = _get_r2_client(db)
            if not s3 or not r2:
                raise HTTPException(status_code=503, detail="Storage is not configured")
            try:
                head = s3.head_object(Bucket=r2.bucket_name, Key=key)
            except Exception:
                raise HTTPException(status_code=400, detail="Uploaded eBook not found in storage. Please retry the upload.")
            if head.get("ContentLength", 0) > ebook_storage.MAX_EBOOK_SIZE_BYTES:
                raise HTTPException(status_code=413, detail="File too large. Maximum allowed size is 200 MB.")
            file_size = head.get("ContentLength")
            ebook_key = key
        elif file:
            ext = os.path.splitext(file.filename or "")[1].lower()
            if ext not in ebook_storage.ALLOWED_EBOOK_EXTENSIONS:
                raise HTTPException(status_code=400, detail="eBook files must be PDF")
            content = await file.read()
            if len(content) > ebook_storage.MAX_EBOOK_SIZE_BYTES:
                raise HTTPException(status_code=413, detail="File too large. Maximum allowed size is 200 MB.")
            file_size = len(content)
            ebook_key = ebook_storage.store_ebook_file(db, content, ext, "application/pdf")
        else:
            raise HTTPException(status_code=400, detail="An eBook PDF file is required")
        file_type = "ebook"

        if ebook_cover:
            c_ext = os.path.splitext(ebook_cover.filename or "")[1].lower()
            if c_ext not in ebook_storage.ALLOWED_COVER_EXTENSIONS:
                raise HTTPException(status_code=400, detail="Cover must be a JPG, PNG or WebP image")
            ebook_cover_url = ebook_storage.store_ebook_cover(db, await ebook_cover.read(), c_ext or ".jpg")

    elif youtube_url and youtube_url.strip():
        file_type = "youtube"
        source_type = "youtube"
        youtube_url = validate_youtube_url(youtube_url)

    elif google_drive_url and google_drive_url.strip():
        file_type = "document"
        source_type = "google_drive"
        file_url_out = validate_google_drive_url(google_drive_url)

    elif file_key and file_url:
        # ── Presigned flow: verify the browser-uploaded object ─────
        s3, r2 = _get_r2_client(db)
        if not s3 or not r2:
            raise HTTPException(status_code=503, detail="Storage is not configured")
        if not file_key.startswith(R2_MATERIALS_PREFIX):
            raise HTTPException(status_code=400, detail="Invalid storage key")
        ext = os.path.splitext(file_key)[1].lower()
        if ext in BLOCKED_EXTENSIONS:
            raise HTTPException(status_code=400, detail=f"File type '{ext}' is not allowed for security reasons.")
        try:
            head = s3.head_object(Bucket=r2.bucket_name, Key=file_key)
        except Exception:
            raise HTTPException(status_code=400, detail="Uploaded file not found in storage. Please retry the upload.")
        file_size = head.get("ContentLength")
        if file_size and file_size > MAX_FILE_SIZE_BYTES:
            raise HTTPException(status_code=413, detail="File too large. Maximum allowed size is 500 MB.")
        content_type = head.get("ContentType") or ""
        file_url_out = file_url
        source_key = file_key

        if ext in [".mp4", ".mov", ".avi", ".mkv", ".webm"] or content_type.startswith("video/"):
            file_type = "video"
        elif ext == ".pdf" or content_type == "application/pdf":
            file_type = "pdf"
        elif ext in [".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg"] or content_type.startswith("image/"):
            file_type = "image"
        else:
            file_type = "document"

    elif file:
        # ── Size check ────────────────────────────────
        file.file.seek(0, 2)
        file_bytes = file.file.tell()
        file.file.seek(0)
        if file_bytes > MAX_FILE_SIZE_BYTES:
            raise HTTPException(status_code=413, detail="File too large. Maximum allowed size is 500 MB.")

        ext          = os.path.splitext(file.filename)[1].lower()
        content_type = file.content_type or ""

        # ── Block dangerous extensions (XSS / code execution prevention) ──
        if ext in BLOCKED_EXTENSIONS:
            raise HTTPException(
                status_code=400,
                detail=f"File type '{ext}' is not allowed for security reasons."
            )

        if ext in [".mp4", ".mov", ".avi", ".mkv", ".webm"] or content_type.startswith("video/"):
            file_type = "video"
        elif ext == ".pdf" or content_type == "application/pdf":
            file_type = "pdf"
        elif ext in [".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg"] or content_type.startswith("image/"):
            file_type = "image"
        else:
            file_type = "document"

        unique_name = f"{uuid.uuid4()}{ext}"
        content     = await file.read()
        file_size   = len(content)

        # ── Try R2 ────────────────────────────────────
        s3, r2 = _get_r2_client(db)
        r2_uploaded = False
        if s3 and r2:
            r2_key  = f"{R2_MATERIALS_PREFIX}{unique_name}"
            pub      = (r2.public_url or "").rstrip("/")
            if pub:
                s3.put_object(
                    Bucket=r2.bucket_name,
                    Key=r2_key,
                    Body=content,
                    ContentType=content_type or "application/octet-stream",
                )
                file_url_out = f"{pub}/{r2_key}"
                r2_uploaded = True
                source_key = r2_key
            else:
                logging.error("R2 upload skipped: public_url is empty — falling back to local storage")
        if not r2_uploaded:
            # ── Local fallback ────────────────────────
            save_path = os.path.join(UPLOAD_DIR, unique_name)
            with open(save_path, "wb") as buf:
                buf.write(content)
            file_url_out = f"{BASE_URL}/uploads/materials/{unique_name}"
            file_size = os.path.getsize(save_path)
    else:
        raise HTTPException(status_code=400, detail="Either a file or a YouTube URL must be provided")

    # ── Thumbnail ─────────────────────────────────────────────────────────────
    if thumbnail and file_type in ["video", "youtube"]:
        t_ext     = os.path.splitext(thumbnail.filename)[1].lower() or ".jpg"
        t_name    = f"{uuid.uuid4()}{t_ext}"
        t_content = await thumbnail.read()

        s3, r2 = _get_r2_client(db)
        if s3 and r2:
            t_key = f"{R2_MATERIALS_PREFIX}thumbnails/{t_name}"
            s3.put_object(Bucket=r2.bucket_name, Key=t_key, Body=t_content, ContentType="image/jpeg")
            pub           = (r2.public_url or "").rstrip("/")
            thumbnail_url = f"{pub}/{t_key}" if pub else t_key
        else:
            t_path = os.path.join(THUMB_DIR, t_name)
            with open(t_path, "wb") as tbuf:
                tbuf.write(t_content)
            thumbnail_url = f"{BASE_URL}/uploads/thumbnails/{t_name}"

    # ── Normalise tags ────────────────────────────────────────────────────────
    clean_tags = None
    if tags:
        parts      = [t.strip().lstrip("#").lower() for t in tags.replace(",", " ").split() if t.strip()]
        clean_tags = ",".join(dict.fromkeys(parts))

    # ── Get next order position ──────────────────────────────────────────────────
    max_position = db.query(func.max(models.CourseMaterial.order_position)).scalar() or 0
    next_position = max_position + 1

    # Videos with an R2 source are transcoded only when the streaming pipeline is healthy.
    pipeline = video_pipeline_status(db) if file_type == "video" else None
    if file_type == "video" and source_key and pipeline and pipeline["available"]:
        hls_status = "pending"
    elif file_type == "video":
        hls_status = "failed"
        if pipeline and pipeline["issues"]:
            hls_error = "; ".join(pipeline["issues"])
        elif not source_key:
            hls_error = "Streaming storage is unavailable; the original video remains playable directly"

    parsed_toc = None
    if ebook_toc:
        import json as _json
        try:
            parsed_toc = _json.loads(ebook_toc)
            if not isinstance(parsed_toc, list):
                parsed_toc = None
        except Exception:
            raise HTTPException(status_code=400, detail="ebook_toc must be a JSON array")

    material = models.CourseMaterial(
        title=title, description=description, lesson_coverage=lesson_coverage, tags=clean_tags,
        file_type=file_type, source_type=source_type, file_url=file_url_out,
        youtube_url=youtube_url.strip() if youtube_url else None,
        thumbnail_url=thumbnail_url, file_size=file_size,
        order_position=next_position,
        hls_status=hls_status,
        hls_error=hls_error,
        ebook_file_key=ebook_key,
        ebook_cover_url=ebook_cover_url,
        ebook_toc=parsed_toc,
        ebook_page_count=ebook_page_count,
    )
    db.add(material)
    db.commit()
    db.refresh(material)

    # ── Trigger silent HLS transcoding in background (videos on R2 only) ──
    if background_tasks and file_type == "video" and source_key and hls_status == "pending":
        background_tasks.add_task(
            _transcode_video_hls_background,
            material_id=material.id,
            source_key=source_key,
        )

    return material


@router.put("/materials/{material_id}", response_model=MaterialResponse)
async def update_material(
    material_id: int,
    title:       str           = Form(...),
    description: Optional[str] = Form(None),
    lesson_coverage: Optional[str] = Form(None),
    tags:        Optional[str] = Form(None),
    youtube_url: Optional[str] = Form(None),
    google_drive_url: Optional[str] = Form(None),
    file_url:    Optional[str] = Form(None),   # presigned-flow: replacement file already in R2
    file_key:    Optional[str] = Form(None),
    is_ebook:    bool          = Form(False),  # private eBook replacement (PDF only)
    ebook_file_key: Optional[str] = Form(None),
    ebook_toc:   Optional[str] = Form(None),
    ebook_page_count: Optional[int] = Form(None),
    ebook_cover: Optional[UploadFile] = File(None),
    file:        Optional[UploadFile] = File(None),      # multipart fallback replacement
    thumbnail:   Optional[UploadFile] = File(None),      # replacement thumbnail
    background_tasks: BackgroundTasks = None,
    device:      str           = Depends(require_device),
    db: Session = Depends(get_db),
):
    mat = db.query(models.CourseMaterial).filter(models.CourseMaterial.id == material_id).first()
    if not mat:
        raise HTTPException(status_code=404, detail="Material not found")

    mat.title       = title
    mat.description = description
    mat.lesson_coverage = lesson_coverage
    if youtube_url and youtube_url.strip():
        mat.youtube_url = validate_youtube_url(youtube_url)
        mat.file_type = "youtube"
        mat.source_type = "youtube"
        mat.file_url = None
        mat.hls_url = None
        mat.hls_status = None
        mat.hls_error = None
    elif google_drive_url and google_drive_url.strip():
        mat.file_url = validate_google_drive_url(google_drive_url)
        mat.file_type = "document"
        mat.source_type = "google_drive"
        mat.youtube_url = None
        mat.hls_url = None
        mat.hls_status = None
        mat.hls_error = None
    if tags is not None:
        parts   = [t.strip().lstrip("#").lower() for t in tags.replace(",", " ").split() if t.strip()]
        mat.tags = ",".join(dict.fromkeys(parts)) if parts else None

    s3, r2 = _get_r2_client(db)
    pub = (r2.public_url or "").rstrip("/") if r2 else ""

    def _r2_key_of(url: Optional[str]) -> Optional[str]:
        if not url or not pub or not url.startswith(pub):
            return None
        return url[len(pub):].lstrip("/")

    # ── Thumbnail replacement ────────────────────────────────────────────────
    if thumbnail is not None:
        t_ext = os.path.splitext(thumbnail.filename)[1].lower() or ".jpg"
        if t_ext not in (".jpg", ".jpeg", ".png", ".webp"):
            raise HTTPException(status_code=400, detail="Thumbnail must be a JPG, PNG or WebP image")
        t_content = await thumbnail.read()
        t_name = f"{uuid.uuid4()}{t_ext}"
        if s3 and r2 and pub:
            t_key = f"{R2_MATERIALS_PREFIX}thumbnails/{t_name}"
            s3.put_object(Bucket=r2.bucket_name, Key=t_key, Body=t_content,
                          ContentType="image/jpeg")
            old_key = _r2_key_of(mat.thumbnail_url)
            if old_key and old_key.startswith(f"{R2_MATERIALS_PREFIX}thumbnails/"):
                try:
                    s3.delete_object(Bucket=r2.bucket_name, Key=old_key)
                except Exception:
                    pass
            mat.thumbnail_url = f"{pub}/{t_key}"
        else:
            t_path = os.path.join(THUMB_DIR, t_name)
            with open(t_path, "wb") as tbuf:
                tbuf.write(t_content)
            mat.thumbnail_url = f"{BASE_URL}/uploads/thumbnails/{t_name}"

    # ── Private eBook replacement ────────────────────────────────────────────
    if is_ebook:
        import json as _json
        old_ebook_key = mat.ebook_file_key
        if ebook_file_key and ebook_file_key.strip():
            key = ebook_file_key.strip()
            if not key.startswith(ebook_storage.EBOOK_R2_PREFIX):
                raise HTTPException(status_code=400, detail="Invalid ebook storage key")
            if not s3 or not r2:
                raise HTTPException(status_code=503, detail="Storage is not configured")
            try:
                head = s3.head_object(Bucket=r2.bucket_name, Key=key)
            except Exception:
                raise HTTPException(status_code=400, detail="Uploaded eBook not found in storage. Please retry the upload.")
            mat.ebook_file_key = key
            mat.file_size = head.get("ContentLength")
        elif file is not None:
            ext = os.path.splitext(file.filename or "")[1].lower()
            if ext not in ebook_storage.ALLOWED_EBOOK_EXTENSIONS:
                raise HTTPException(status_code=400, detail="eBook files must be PDF")
            content = await file.read()
            if len(content) > ebook_storage.MAX_EBOOK_SIZE_BYTES:
                raise HTTPException(status_code=413, detail="File too large. Maximum allowed size is 200 MB.")
            mat.ebook_file_key = ebook_storage.store_ebook_file(db, content, ext, "application/pdf")
            mat.file_size = len(content)
        if mat.ebook_file_key != old_ebook_key:
            ebook_storage.delete_ebook_file(db, old_ebook_key)
        mat.file_type = "ebook"
        mat.file_url = None
        mat.youtube_url = None
        mat.hls_url = None
        mat.hls_status = None
        mat.hls_error = None
        if ebook_cover is not None:
            c_ext = os.path.splitext(ebook_cover.filename or "")[1].lower()
            if c_ext not in ebook_storage.ALLOWED_COVER_EXTENSIONS:
                raise HTTPException(status_code=400, detail="Cover must be a JPG, PNG or WebP image")
            mat.ebook_cover_url = ebook_storage.store_ebook_cover(db, await ebook_cover.read(), c_ext or ".jpg")
        if ebook_toc is not None:
            try:
                parsed = _json.loads(ebook_toc)
                mat.ebook_toc = parsed if isinstance(parsed, list) else None
            except Exception:
                raise HTTPException(status_code=400, detail="ebook_toc must be a JSON array")
        if ebook_page_count is not None:
            mat.ebook_page_count = ebook_page_count

        db.commit()
        db.refresh(mat)
        return mat

    # ── File (video/document) replacement ────────────────────────────────────
    new_source_key: Optional[str] = None
    new_file_type: Optional[str] = None

    if file_key and file_url:
        if not s3 or not r2:
            raise HTTPException(status_code=503, detail="Storage is not configured")
        if not file_key.startswith(R2_MATERIALS_PREFIX):
            raise HTTPException(status_code=400, detail="Invalid storage key")
        ext = os.path.splitext(file_key)[1].lower()
        if ext in BLOCKED_EXTENSIONS:
            raise HTTPException(status_code=400, detail=f"File type '{ext}' is not allowed for security reasons.")
        try:
            head = s3.head_object(Bucket=r2.bucket_name, Key=file_key)
        except Exception:
            raise HTTPException(status_code=400, detail="Uploaded file not found in storage. Please retry the upload.")
        if head.get("ContentLength", 0) > MAX_FILE_SIZE_BYTES:
            raise HTTPException(status_code=413, detail="File too large. Maximum allowed size is 500 MB.")
        content_type = head.get("ContentType") or ""
        new_source_key = file_key
        new_file_size = head.get("ContentLength")
        new_file_url = file_url
    elif file is not None:
        file.file.seek(0, 2)
        f_bytes = file.file.tell()
        file.file.seek(0)
        if f_bytes > MAX_FILE_SIZE_BYTES:
            raise HTTPException(status_code=413, detail="File too large. Maximum allowed size is 500 MB.")
        ext = os.path.splitext(file.filename)[1].lower()
        if ext in BLOCKED_EXTENSIONS:
            raise HTTPException(status_code=400, detail=f"File type '{ext}' is not allowed for security reasons.")
        content = await file.read()
        content_type = file.content_type or ""
        unique_name = f"{uuid.uuid4()}{ext}"
        if s3 and r2 and pub:
            new_source_key = f"{R2_MATERIALS_PREFIX}{unique_name}"
            s3.put_object(Bucket=r2.bucket_name, Key=new_source_key, Body=content,
                          ContentType=content_type or "application/octet-stream")
            new_file_url = f"{pub}/{new_source_key}"
        else:
            save_path = os.path.join(UPLOAD_DIR, unique_name)
            with open(save_path, "wb") as buf:
                buf.write(content)
            new_file_url = f"{BASE_URL}/uploads/materials/{unique_name}"
        new_file_size = len(content)
    else:
        content_type = None
        new_file_size = None
        new_file_url = None

    if new_source_key and s3 and r2:
        # ── Remove the old media: stale HLS folder + old source object ──
        old_hls_prefix = _r2_key_of(mat.hls_url)
        if old_hls_prefix:
            old_hls_prefix = old_hls_prefix.rsplit("/", 1)[0]
            if old_hls_prefix.startswith(f"{R2_MATERIALS_PREFIX}hls/"):
                try:
                    resp = s3.list_objects_v2(Bucket=r2.bucket_name, Prefix=f"{old_hls_prefix}/")
                    keys = [o["Key"] for o in resp.get("Contents", [])]
                    for i in range(0, len(keys), 1000):
                        s3.delete_objects(Bucket=r2.bucket_name,
                                          Delete={"Objects": [{"Key": k} for k in keys[i:i + 1000]]})
                except Exception as e:
                    logging.warning(f"Failed to delete old HLS folder {old_hls_prefix}: {e}")
        old_source_key = _r2_key_of(mat.file_url)
        if old_source_key and old_source_key != new_source_key and not old_source_key.startswith(f"{R2_MATERIALS_PREFIX}hls/"):
            try:
                s3.delete_object(Bucket=r2.bucket_name, Key=old_source_key)
            except Exception:
                pass

        # ── Recompute file type from the new file ──
        ext = os.path.splitext(new_source_key)[1].lower()
        if ext in [".mp4", ".mov", ".avi", ".mkv", ".webm"] or content_type.startswith("video/"):
            new_file_type = "video"
        elif ext == ".pdf" or content_type == "application/pdf":
            new_file_type = "pdf"
        elif ext in [".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg"] or content_type.startswith("image/"):
            new_file_type = "image"
        else:
            new_file_type = "document"

        mat.file_url = new_file_url
        mat.file_size = new_file_size
        mat.file_type = new_file_type
        mat.source_type = "upload"
        mat.youtube_url = None
        mat.hls_url = None
        mat.hls_error = None
        if new_file_type == "video":
            pipeline = video_pipeline_status(db)
            if pipeline["available"]:
                mat.hls_status = "pending"
            else:
                mat.hls_status = "failed"
                mat.hls_error = "; ".join(pipeline["issues"])
        else:
            mat.hls_status = None

    db.commit()
    db.refresh(mat)

    # ── Re-transcode the replacement video in the background ──
    if background_tasks and new_source_key and mat.file_type == "video" and mat.hls_status == "pending":
        background_tasks.add_task(
            _transcode_video_hls_background,
            material_id=mat.id,
            source_key=new_source_key,
        )

    return mat



# ─── Supporting Documents ─────────────────────────────────────────────────────

def _get_material_or_404(db: Session, material_id: int) -> models.CourseMaterial:
    mat = db.query(models.CourseMaterial).filter(models.CourseMaterial.id == material_id).first()
    if not mat:
        raise HTTPException(status_code=404, detail="Material not found")
    return mat


def _delete_document_storage(db: Session, doc: models.CourseMaterialDocument) -> None:
    """Best-effort removal of a managed supporting-document object."""
    if not doc.file_key or doc.source_type != "upload":
        return
    s3, r2 = _get_r2_client(db)
    if s3 and r2 and doc.file_key.startswith(R2_MATERIALS_PREFIX):
        try:
            s3.delete_object(Bucket=r2.bucket_name, Key=doc.file_key)
        except Exception as e:
            logging.warning(f"Failed to delete supporting document {doc.file_key}: {e}")
        return
    local_path = doc.file_key
    if local_path.startswith("local/"):
        local_path = local_path[len("local/"):]
    if os.path.exists(local_path):
        try:
            os.remove(local_path)
        except OSError:
            pass


async def _store_supporting_upload(
    db: Session,
    file: UploadFile,
) -> tuple[str, str, int, str, str]:
    """Store a supporting document and return (file_url, file_key, size, mime, type)."""
    filename = file.filename or "document"
    ext = os.path.splitext(filename)[1].lower()
    if ext in BLOCKED_EXTENSIONS:
        raise HTTPException(status_code=400, detail=f"File type '{ext}' is not allowed for security reasons.")
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Supporting document is empty")
    if len(content) > MAX_FILE_SIZE_BYTES:
        raise HTTPException(status_code=413, detail="File too large. Maximum allowed size is 500 MB.")
    mime = file.content_type or "application/octet-stream"
    file_type = detect_file_type(filename, mime)
    unique_name = f"{uuid.uuid4()}{ext}"
    s3, r2 = _get_r2_client(db)
    if s3 and r2 and (r2.public_url or "").strip():
        key = f"{R2_MATERIALS_PREFIX}supporting/{unique_name}"
        s3.put_object(Bucket=r2.bucket_name, Key=key, Body=content, ContentType=mime)
        return f"{r2.public_url.rstrip('/')}/{key}", key, len(content), mime, file_type
    os.makedirs(f"{UPLOAD_DIR}/supporting", exist_ok=True)
    rel_path = f"{UPLOAD_DIR}/supporting/{unique_name}"
    with open(rel_path, "wb") as buf:
        buf.write(content)
    return f"{BASE_URL}/{rel_path}", f"local/{rel_path}", len(content), mime, file_type


@router.get("/materials/{material_id}/documents", response_model=List[MaterialDocumentResponse])
def list_material_documents(
    material_id: int,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    _get_material_or_404(db, material_id)
    return db.query(models.CourseMaterialDocument).filter(
        models.CourseMaterialDocument.material_id == material_id
    ).order_by(models.CourseMaterialDocument.order_position.asc(), models.CourseMaterialDocument.id.asc()).all()


@router.post("/materials/{material_id}/documents", response_model=MaterialDocumentResponse)
async def create_material_document(
    material_id: int,
    title: str = Form(...),
    description: Optional[str] = Form(None),
    external_url: Optional[str] = Form(None),
    source_type: str = Form("upload"),
    file_url: Optional[str] = Form(None),
    file_key: Optional[str] = Form(None),
    file: Optional[UploadFile] = File(None),
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    _get_material_or_404(db, material_id)
    title = title.strip()
    if not title:
        raise HTTPException(status_code=400, detail="Document title is required")

    out_url = None
    out_key = None
    out_size = None
    out_mime = None
    out_type = "document"
    out_source = "upload"

    if external_url and external_url.strip():
        host = urlparse(external_url.strip()).netloc.lower().split(":", 1)[0]
        if source_type == "google_drive" or host in {"drive.google.com", "docs.google.com"}:
            out_url = validate_google_drive_url(external_url)
            out_source = "google_drive"
        else:
            out_url = _safe_http_url(external_url)
            out_source = "external"
        out_type = detect_file_type(urlparse(out_url).path, "")
    elif file_key and file_url:
        if not file_key.startswith(R2_MATERIALS_PREFIX):
            raise HTTPException(status_code=400, detail="Invalid storage key")
        ext = os.path.splitext(file_key)[1].lower()
        if ext in BLOCKED_EXTENSIONS:
            raise HTTPException(status_code=400, detail=f"File type '{ext}' is not allowed for security reasons.")
        s3, r2 = _get_r2_client(db)
        if not s3 or not r2:
            raise HTTPException(status_code=503, detail="Storage is not configured")
        try:
            head = s3.head_object(Bucket=r2.bucket_name, Key=file_key)
        except Exception:
            raise HTTPException(status_code=400, detail="Uploaded document not found in storage. Please retry the upload.")
        out_size = head.get("ContentLength")
        if out_size and out_size > MAX_FILE_SIZE_BYTES:
            raise HTTPException(status_code=413, detail="File too large. Maximum allowed size is 500 MB.")
        out_mime = head.get("ContentType") or "application/octet-stream"
        out_url = file_url
        out_key = file_key
        out_type = detect_file_type(file_key, out_mime)
    elif file is not None:
        out_url, out_key, out_size, out_mime, out_type = await _store_supporting_upload(db, file)
    else:
        raise HTTPException(status_code=400, detail="Upload a document file or provide an external link")

    max_position = db.query(func.max(models.CourseMaterialDocument.order_position)).filter(
        models.CourseMaterialDocument.material_id == material_id
    ).scalar() or 0
    doc = models.CourseMaterialDocument(
        material_id=material_id,
        title=title,
        description=description,
        file_type=out_type,
        source_type=out_source,
        file_url=out_url,
        file_key=out_key,
        mime_type=out_mime,
        file_size=out_size,
        order_position=max_position + 1,
    )
    db.add(doc)
    db.commit()
    db.refresh(doc)
    return doc


@router.put("/materials/{material_id}/documents/{document_id}", response_model=MaterialDocumentResponse)
async def update_material_document(
    material_id: int,
    document_id: int,
    title: str = Form(...),
    description: Optional[str] = Form(None),
    external_url: Optional[str] = Form(None),
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    _get_material_or_404(db, material_id)
    doc = db.query(models.CourseMaterialDocument).filter(
        models.CourseMaterialDocument.id == document_id,
        models.CourseMaterialDocument.material_id == material_id,
    ).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Supporting document not found")
    title = title.strip()
    if not title:
        raise HTTPException(status_code=400, detail="Document title is required")
    doc.title = title
    doc.description = description
    if external_url is not None and external_url.strip():
        host = urlparse(external_url.strip()).netloc.lower().split(":", 1)[0]
        if doc.source_type == "google_drive" or host in {"drive.google.com", "docs.google.com"}:
            doc.file_url = validate_google_drive_url(external_url)
            doc.source_type = "google_drive"
        else:
            doc.file_url = _safe_http_url(external_url)
            if doc.source_type == "upload":
                doc.source_type = "external"
        doc.file_key = None
        doc.file_size = None
        doc.mime_type = None
    db.commit()
    db.refresh(doc)
    return doc


@router.delete("/materials/{material_id}/documents/{document_id}")
def delete_material_document(
    material_id: int,
    document_id: int,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    _get_material_or_404(db, material_id)
    doc = db.query(models.CourseMaterialDocument).filter(
        models.CourseMaterialDocument.id == document_id,
        models.CourseMaterialDocument.material_id == material_id,
    ).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Supporting document not found")
    _delete_document_storage(db, doc)
    db.delete(doc)
    db.commit()
    return {"message": "Deleted"}


@router.delete("/materials/{material_id}")
def delete_material(
    material_id: int,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    mat = db.query(models.CourseMaterial).filter(models.CourseMaterial.id == material_id).first()
    if not mat:
        raise HTTPException(status_code=404, detail="Material not found")

    s3, r2 = _get_r2_client(db)
    pub     = (r2.public_url or "").rstrip("/") if r2 else ""

    # ── Collect R2 keys to delete (avoid double-deleting the HLS master) ──
    r2_keys: list[str] = []
    for url in [mat.file_url, mat.thumbnail_url]:
        if not url:
            continue
        if s3 and r2 and pub and url.startswith(pub):
            r2_keys.append(url[len(pub):].lstrip("/"))
        else:
            # Delete from local disk
            for prefix in [f"{BASE_URL}/", "/"]:
                if url.startswith(prefix):
                    relative = url[len(prefix):]
                    break
            else:
                relative = None
            if relative and os.path.exists(relative):
                try:
                    os.remove(relative)
                except OSError:
                    pass

    # ── Delete the whole HLS folder (playlists + segments) from R2 ──
    if s3 and r2 and pub and mat.hls_url and mat.hls_url.startswith(pub):
        # hls_url points to .../hls/{uuid}/master.m3u8 — the folder is everything before the last segment
        hls_prefix = mat.hls_url[len(pub):].lstrip("/").rsplit("/", 1)[0]
        if hls_prefix.startswith(f"{R2_MATERIALS_PREFIX}hls/"):
            try:
                resp = s3.list_objects_v2(Bucket=r2.bucket_name, Prefix=f"{hls_prefix}/")
                keys = [o["Key"] for o in resp.get("Contents", [])]
                for i in range(0, len(keys), 1000):
                    s3.delete_objects(
                        Bucket=r2.bucket_name,
                        Delete={"Objects": [{"Key": k} for k in keys[i:i + 1000]]},
                    )
            except Exception as e:
                logging.warning(f"Failed to delete HLS folder {hls_prefix}: {e}")
        # The master.m3u8 object itself is part of the folder listing above;
        # drop it from the plain-key list so we don't delete it twice.
        r2_keys = [k for k in r2_keys if not k.startswith(f"{hls_prefix}/")]

    for r2_key in r2_keys:
        try:
            s3.delete_object(Bucket=r2.bucket_name, Key=r2_key)
        except Exception:
            pass

    # ── Private eBook object (never had a public URL) ──
    if mat.ebook_file_key:
        ebook_storage.delete_ebook_file(db, mat.ebook_file_key)

    # Managed supporting-document objects are removed before the row cascade.
    for doc in list(mat.supporting_documents):
        _delete_document_storage(db, doc)

    db.delete(mat)
    db.commit()
    return {"message": "Deleted"}


# ─── Private eBook preview (admin) ────────────────────────────────────────────

@router.get("/materials/{material_id}/ebook/file")
def stream_ebook_file_admin(
    material_id: int,
    request: Request,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    """Admin preview of a private eBook file. Range-capable so the PDF viewer
    can paginate; no public URL is ever minted."""
    from fastapi import Response
    mat = db.query(models.CourseMaterial).filter(models.CourseMaterial.id == material_id).first()
    if not mat:
        raise HTTPException(status_code=404, detail="Material not found")
    if not mat.ebook_file_key:
        raise HTTPException(status_code=404, detail="No eBook file attached")

    try:
        obj = ebook_storage.read_ebook_object(db, mat.ebook_file_key, request.headers.get("range"))
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="eBook file not found in storage")

    headers = {
        "Accept-Ranges": "bytes",
        "Content-Length": str(len(obj["content"])),
        "Cache-Control": "private, no-store",
    }
    if obj["content_range"]:
        headers["Content-Range"] = obj["content_range"]
    return Response(content=obj["content"], status_code=obj["status"],
                    media_type=obj["content_type"], headers=headers)


# ─── Orphaned / Redundant Storage Files ───────────────────────────────────────

def _classify_r2_objects(db: Session):
    """Scan R2 course-materials/ and classify objects that are safe to remove.

    Returns (groups, s3, r2) where groups = {
        redundant_sources: [...],  # source videos whose HLS is ready (policy: delete)
        orphan_hls_folders: [...], # HLS folders no material points to
        unreferenced_files: [...], # objects no material references at all
    }
    """
    s3, r2 = _get_r2_client(db)
    if not s3 or not r2:
        return None, None, None
    pub = (r2.public_url or "").rstrip("/")

    materials = db.query(
        models.CourseMaterial.id,
        models.CourseMaterial.title,
        models.CourseMaterial.file_url,
        models.CourseMaterial.thumbnail_url,
        models.CourseMaterial.hls_url,
        models.CourseMaterial.hls_status,
    ).all()

    referenced_keys: set[str] = set()
    for (doc_key,) in db.query(models.CourseMaterialDocument.file_key).filter(
        models.CourseMaterialDocument.file_key.isnot(None)
    ).all():
        if doc_key:
            referenced_keys.add(doc_key)

    referenced_hls_prefixes: set[str] = set()
    redundant_source_keys: dict[str, dict] = {}   # key -> material info
    for m in materials:
        for url in (m.file_url, m.thumbnail_url):
            if url and pub and url.startswith(pub):
                referenced_keys.add(url[len(pub):].lstrip("/"))
        if m.hls_url and pub and m.hls_url.startswith(pub):
            hls_prefix = m.hls_url[len(pub):].lstrip("/").rsplit("/", 1)[0]
            referenced_hls_prefixes.add(hls_prefix)
            referenced_keys.add(m.hls_url[len(pub):].lstrip("/"))
        # Source still on storage while HLS is ready → redundant per policy
        if (m.hls_status == "ready" and m.file_url and m.hls_url
                and m.file_url != m.hls_url and pub and m.file_url.startswith(pub)):
            key = m.file_url[len(pub):].lstrip("/")
            if not key.startswith(f"{R2_MATERIALS_PREFIX}hls/"):
                redundant_source_keys[key] = {"material_id": m.id, "title": m.title}

    groups = {
        "redundant_sources": [],
        "orphan_hls_folders": [],
        "unreferenced_files": [],
    }
    hls_folder_objects: dict[str, list] = {}

    paginator = s3.get_paginator("list_objects_v2")
    for page in paginator.paginate(Bucket=r2.bucket_name, Prefix=R2_MATERIALS_PREFIX, PaginationConfig={"PageSize": 1000}):
        for obj in page.get("Contents", []):
            key = obj["Key"]
            info = {
                "key": key,
                "size": obj["Size"],
                "last_modified": obj["LastModified"].isoformat(),
            }
            if key.startswith(f"{R2_MATERIALS_PREFIX}hls/"):
                # UUID-level folder: course-materials/hls/{uuid} (rendition
                # subfolders like .../{uuid}/0 must count as the same folder)
                folder = "/".join(key.split("/")[:3])
                hls_folder_objects.setdefault(folder, []).append(info)
            elif key in referenced_keys:
                continue
            elif key in redundant_source_keys:
                groups["redundant_sources"].append({**info, "material": redundant_source_keys[key]})
            else:
                groups["unreferenced_files"].append(info)

    for folder, objects in hls_folder_objects.items():
        if folder not in referenced_hls_prefixes:
            groups["orphan_hls_folders"].append({
                "prefix": folder,
                "object_count": len(objects),
                "size": sum(o["size"] for o in objects),
                "last_modified": max(o["last_modified"] for o in objects),
            })

    return groups, s3, r2


@router.get("/materials/orphaned")
def list_orphaned_files(
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    """Storage files that are no longer needed (safe-to-delete candidates)."""
    groups, s3, r2 = _classify_r2_objects(db)
    if groups is None:
        raise HTTPException(status_code=503, detail="Storage is not configured")
    return groups


class OrphanDeleteRequest(BaseModel):
    keys: List[str]


@router.post("/materials/orphaned/delete")
def delete_orphaned_files(
    body: OrphanDeleteRequest,
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    """Delete specific orphaned objects from storage. Referenced keys are
    re-verified immediately before deletion (protects against races)."""
    s3, r2 = _get_r2_client(db)
    if not s3 or not r2:
        raise HTTPException(status_code=503, detail="Storage is not configured")

    # Re-classify to get the current safe-to-delete set
    groups, _, _ = _classify_r2_objects(db)
    safe_keys: set[str] = {g["key"] for g in groups["redundant_sources"]}
    safe_keys.update(g["key"] for g in groups["unreferenced_files"])
    for folder in groups["orphan_hls_folders"]:
        safe_keys.add(folder["prefix"])  # handled as prefix below

    deleted, skipped = 0, 0
    plain_keys = [k for k in body.keys if not k.startswith(f"{R2_MATERIALS_PREFIX}hls/")]
    hls_prefixes = [k for k in body.keys if k.startswith(f"{R2_MATERIALS_PREFIX}hls/")]

    for key in plain_keys:
        if key in safe_keys:
            try:
                s3.delete_object(Bucket=r2.bucket_name, Key=key)
                deleted += 1
            except Exception:
                skipped += 1
        else:
            skipped += 1

    for prefix in hls_prefixes:
        if prefix in safe_keys:
            try:
                resp = s3.list_objects_v2(Bucket=r2.bucket_name, Prefix=f"{prefix}/")
                keys = [o["Key"] for o in resp.get("Contents", [])]
                for i in range(0, len(keys), 1000):
                    s3.delete_objects(
                        Bucket=r2.bucket_name,
                        Delete={"Objects": [{"Key": k} for k in keys[i:i + 1000]]},
                    )
                    deleted += len(keys[i:i + 1000])
            except Exception:
                skipped += 1
        else:
            skipped += 1

    return {"deleted": deleted, "skipped": skipped}


@router.put("/materials/reorder")
def reorder_materials(
    material_orders: List[dict],  # [{"id": 1, "order_position": 0}, {"id": 2, "order_position": 1}, ...]
    device: str = Depends(require_device),
    db: Session = Depends(get_db),
):
    """
    Reorder materials by updating their order_position values.
    Expects a list of objects with 'id' and 'order_position' fields.
    """
    try:
        for item in material_orders:
            material_id = item.get("id")
            new_position = item.get("order_position")
            
            if material_id is None or new_position is None:
                continue
                
            material = db.query(models.CourseMaterial).filter(
                models.CourseMaterial.id == material_id
            ).first()
            
            if material:
                material.order_position = new_position
        
        db.commit()
        return {"message": "Materials reordered successfully"}
        
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Failed to reorder materials: {str(e)}")


# ─── Legacy course-scoped routes removed ──────────────────────────────────────
