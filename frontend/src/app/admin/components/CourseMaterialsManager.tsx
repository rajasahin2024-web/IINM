"use client";
import { apiFetch } from "@/lib/apiFetch";
import React, { useEffect, useState, useCallback, useRef, Fragment } from "react";
import { API_BASE_URL, resolveAssetUrl } from "@/lib/config";
import HlsVideoPlayer from "../../courses/[slug]/HlsVideoPlayer";
import R2FileManager from "./R2FileManager";
import AddMaterialModal, { presignAndUpload } from "./AddMaterialModal";
import EbookUploadModal from "./EbookUploadModal";
import AdminPdfPreview from "./AdminPdfPreview";
import { useToast } from "./ToastProvider";

// ─── Types ────────────────────────────────────────────────────────────────────

interface MaterialDocument {
  id: number;
  material_id: number;
  title: string;
  description: string | null;
  file_type: string;
  source_type: string;
  file_url: string | null;
  file_key: string | null;
  mime_type: string | null;
  file_size: number | null;
  order_position: number;
}

interface Material {
  id: number;
  title: string;
  description: string | null;
  lesson_coverage?: string | null;
  tags: string | null;
  file_type: "video" | "pdf" | "image" | "document" | "youtube" | "ebook";
  source_type?: "upload" | "youtube" | "google_drive" | string;
  supporting_documents?: MaterialDocument[];
  file_url: string | null;
  hls_url: string | null;
  hls_status: string | null;
  hls_error: string | null;
  youtube_url: string | null;
  thumbnail_url: string | null;
  file_size: number | null;
  order_position: number;
  ebook_cover_url?: string | null;
  ebook_toc?: { title?: string; page?: number }[] | null;
  ebook_page_count?: number | null;
  has_ebook_file?: boolean;
  created_at: string;
}

type FilterType = "all" | "video" | "youtube" | "drive" | "pdf" | "image" | "document" | "ebook";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatBytes(bytes: number | null) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function getYouTubeId(url: string): string | null {
  const regExp =
    /(?:youtube\.com\/(?:[^/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?/\s]{11})/;
  const match = url.match(regExp);
  return match ? match[1] : null;
}

function getYouTubeThumbnail(url: string): string | null {
  const id = getYouTubeId(url);
  return id ? `https://img.youtube.com/vi/${id}/hqdefault.jpg` : null;
}

function getDrivePreviewUrl(url: string): string {
  const fileMatch = url.match(/\/file\/d\/([A-Za-z0-9_-]+)/);
  if (fileMatch) return `https://drive.google.com/file/d/${fileMatch[1]}/preview`;
  return url;
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function TypeBadge({ type }: { type: string }) {
  const cfg: Record<string, { bg: string; color: string; label: string }> = {
    video:    { bg: "#ede9fe", color: "#7c3aed", label: "VIDEO" },
    youtube:  { bg: "#fee2e2", color: "#dc2626", label: "YOUTUBE" },
    pdf:      { bg: "#fef3c7", color: "#d97706", label: "PDF" },
    image:    { bg: "#d1fae5", color: "#059669", label: "IMAGE" },
    document: { bg: "#dbeafe", color: "#2563eb", label: "DOC" },
    ebook:    { bg: "#f5f3ff", color: "#7c3aed", label: "EBOOK" },
  drive:    { bg: "#ecfeff", color: "#0891b2", label: "DRIVE" },
  };
  const c = cfg[type] || { bg: "#f1f5f9", color: "#64748b", label: type.toUpperCase() };
  return (
    <span style={{
      background: c.bg,
      color: c.color,
      fontSize: 10,
      fontWeight: 700,
      padding: "2px 7px",
      borderRadius: 5,
      letterSpacing: "0.6px",
    }}>{c.label}</span>
  );
}

function TagBadge({ tag, onClick }: { tag: string; onClick?: () => void }) {
  return (
    <span
      onClick={onClick}
      style={{
        background: "#f1f5f9",
        color: "#475569",
        fontSize: 11,
        fontWeight: 600,
        padding: "3px 8px",
        borderRadius: 12,
        cursor: onClick ? "pointer" : "default",
        transition: "all 0.15s",
        border: "1px solid #e2e8f0",
      }}
      onMouseEnter={(e) => {
        if (onClick) {
          e.currentTarget.style.background = "#e2e8f0";
          e.currentTarget.style.borderColor = "#cbd5e1";
        }
      }}
      onMouseLeave={(e) => {
        if (onClick) {
          e.currentTarget.style.background = "#f1f5f9";
          e.currentTarget.style.borderColor = "#e2e8f0";
        }
      }}
    >
      #{tag}
    </span>
  );
}

function HlsStatusBadge({ status }: { status: string }) {
  if (status === "processing" || status === "pending") {
    return (
      <span style={{
        position: "absolute", top: 8, right: 8,
        background: "rgba(99,102,241,0.95)", color: "#fff",
        fontSize: 10, fontWeight: 700, padding: "3px 8px",
        borderRadius: 5, letterSpacing: "0.5px",
        display: "flex", alignItems: "center", gap: 5,
      }}>
        <span style={{
          width: 8, height: 8, borderRadius: "50%", border: "2px solid #fff",
          borderTopColor: "transparent", display: "inline-block",
          animation: "spin 0.8s linear infinite",
        }} />
        {status === "pending" ? "QUEUED" : "PROCESSING"}
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span style={{
        position: "absolute", top: 8, right: 8,
        background: "rgba(239,68,68,0.95)", color: "#fff",
        fontSize: 10, fontWeight: 700, padding: "3px 8px",
        borderRadius: 5, letterSpacing: "0.5px",
      }}>HLS FAILED</span>
    );
  }
  if (status === "ready") {
    return (
      <span style={{
        position: "absolute", top: 8, right: 8,
        background: "rgba(5,150,105,0.95)", color: "#fff",
        fontSize: 10, fontWeight: 700, padding: "3px 8px",
        borderRadius: 5, letterSpacing: "0.5px",
      }}>HLS</span>
    );
  }
  return null;
}

function CardThumbnail({ material }: { material: Material }) {
  const thumbBg: Record<string, string> = {
    video:    "linear-gradient(135deg, #312e81 0%, #1e1b4b 100%)",
    youtube:  "linear-gradient(135deg, #7f1d1d 0%, #450a0a 100%)",
    pdf:      "linear-gradient(135deg, #78350f 0%, #451a03 100%)",
    image:    "linear-gradient(135deg, #14532d 0%, #052e16 100%)",
    document: "linear-gradient(135deg, #1e3a5f 0%, #0c1a2e 100%)",
    ebook:    "linear-gradient(135deg, #4c1d95 0%, #2e1065 100%)",
  };

  const bg = thumbBg[material.file_type] || thumbBg.document;

  if (material.file_type === "ebook" && material.ebook_cover_url) {
    return (
      <div style={{ position: "relative", aspectRatio: "16/9", width: "100%", flexShrink: 0, overflow: "hidden", background: "#2e1065" }}>
        <img src={resolveAssetUrl(material.ebook_cover_url)} alt={material.title} style={{ display: "block", width: "100%", height: "100%", objectFit: "cover" }} />
        <div style={{ position: "absolute", bottom: 8, left: 8 }}><TypeBadge type={material.file_type} /></div>
      </div>
    );
  }

  if (material.file_type === "image" && material.file_url) {
    return (
      <div style={{ position: "relative", aspectRatio: "16/9", width: "100%", flexShrink: 0, overflow: "hidden" }}>
        <img src={material.file_url} alt={material.title} style={{ display: "block", width: "100%", height: "100%", objectFit: "cover" }} />
        <div style={{ position: "absolute", bottom: 8, left: 8 }}><TypeBadge type={material.file_type} /></div>
      </div>
    );
  }

  if (material.file_type === "youtube" && material.youtube_url) {
    const thumb = material.thumbnail_url || getYouTubeThumbnail(material.youtube_url);
    if (thumb) {
      return (
        <div style={{ position: "relative", aspectRatio: "16/9", width: "100%", flexShrink: 0, overflow: "hidden", background: "#000" }}>
          <img src={thumb} alt={material.title} style={{ display: "block", width: "100%", height: "100%", objectFit: "cover", opacity: 0.85 }} />
          <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <div style={{ width: 48, height: 48, borderRadius: "50%", background: "rgba(220,38,38,0.92)", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 4px 20px rgba(0,0,0,0.4)" }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="white"><polygon points="5,3 19,12 5,21" /></svg>
            </div>
          </div>
          <div style={{ position: "absolute", bottom: 8, left: 8 }}><TypeBadge type={material.file_type} /></div>
        </div>
      );
    }
  }

  if (material.file_type === "video" && material.thumbnail_url) {
    return (
      <div style={{ position: "relative", aspectRatio: "16/9", width: "100%", flexShrink: 0, overflow: "hidden", background: "#000" }}>
        <img src={material.thumbnail_url} alt={material.title} style={{ display: "block", width: "100%", height: "100%", objectFit: "cover", opacity: 0.85 }} />
        <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div style={{ width: 48, height: 48, borderRadius: "50%", background: "rgba(99,102,241,0.92)", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 4px 20px rgba(0,0,0,0.4)" }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="white"><polygon points="5,3 19,12 5,21" /></svg>
          </div>
        </div>
        <div style={{ position: "absolute", bottom: 8, left: 8 }}><TypeBadge type={material.file_type} /></div>
        {material.hls_status && <HlsStatusBadge status={material.hls_status} />}
      </div>
    );
  }

  const icons: Record<string, React.ReactNode> = {
    video: <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#a5b4fc" strokeWidth="1.5"><circle cx="12" cy="12" r="10" /><polygon points="10,8 16,12 10,16" fill="#a5b4fc" stroke="none" /></svg>,
    youtube: <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#fca5a5" strokeWidth="1.5"><path d="M22.54 6.42A2.78 2.78 0 0 0 20.6 4.47C18.88 4 12 4 12 4s-6.88 0-8.6.46A2.78 2.78 0 0 0 1.46 6.42 29 29 0 0 0 1 12a29 29 0 0 0 .46 5.58A2.78 2.78 0 0 0 3.4 19.53C5.12 20 12 20 12 20s6.88 0 8.59-.46a2.78 2.78 0 0 0 1.95-1.95A29 29 0 0 0 23 12a29 29 0 0 0-.46-5.58z" fill="#fca5a5" stroke="none" /><polygon points="9.75,15.02 15.5,12 9.75,8.98" fill="#450a0a" /></svg>,
    pdf: <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#fcd34d" strokeWidth="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14,2 14,8 20,8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /><polyline points="10,9 9,9 8,9" /></svg>,
    image: <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#6ee7b7" strokeWidth="1.5"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21,15 16,10 5,21" /></svg>,
    document: <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#93c5fd" strokeWidth="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14,2 14,8 20,8" /></svg>,
    ebook: <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#c4b5fd" strokeWidth="1.5"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></svg>,
  };

  return (
    <div style={{ aspectRatio: "16/9", width: "100%", flexShrink: 0, background: bg, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", position: "relative", overflow: "hidden" }}>
      <div style={{ position: "absolute", inset: 0, background: "radial-gradient(circle at 50% 50%, rgba(255,255,255,0.06) 0%, transparent 70%)" }} />
      {icons[material.file_type] || icons.document}
      <div style={{ position: "absolute", bottom: 8, left: 8 }}><TypeBadge type={material.file_type} /></div>
      {material.file_type === "video" && material.hls_status && <HlsStatusBadge status={material.hls_status} />}
    </div>
  );
}

// ─── Upload Modal (Now Global) ────────────────────────────────────────────────

// UploadModal Extracted

// ─── Material Card ────────────────────────────────────────────────────────────

interface MaterialCardProps {
  material: Material;
  index: number;
  onDelete: (material: Material) => void;
  onEdit: (material: Material) => void;
  onTagClick: (tag: string) => void;
  onPreview: (material: Material) => void;
  onRetranscode: (material: Material) => void;
  isSelected: boolean;
  onToggleSelect: () => void;
}

function MaterialCard({ 
  material, index, onDelete, onEdit, onTagClick, onPreview, onRetranscode, isSelected, onToggleSelect 
}: MaterialCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false); };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const handleView = () => {
    onPreview(material);
    setMenuOpen(false);
  };

  const displayType = material.source_type === "google_drive" ? "drive" : material.file_type;
  const meta = [
    material.file_size ? formatBytes(material.file_size) : null,
    material.file_type === "ebook" && material.ebook_page_count ? `${material.ebook_page_count}p` : null,
    material.supporting_documents?.length ? `${material.supporting_documents.length} supporting file${material.supporting_documents.length === 1 ? "" : "s"}` : null,
    material.file_type === "ebook" && !material.has_ebook_file ? "no file" : null,
  ].filter(Boolean).join(" · ");
  const tagsList = material.tags ? material.tags.split(",").map(t => t.trim()).filter(Boolean) : [];
  const summary = material.lesson_coverage || material.description || "";

  return (
    <div
      className="cm-card cm-material-row"
      style={{
        background: isSelected ? "#f8faff" : "#fff",
        border: `1px solid ${isSelected ? "#818cf8" : "#e2e8f0"}`,
        boxShadow: isSelected ? "0 4px 14px rgba(99,102,241,0.10)" : "0 1px 2px rgba(15,23,42,0.03)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0, flex: 1 }}>
        <button
          type="button"
          aria-label={isSelected ? `Deselect ${material.title}` : `Select ${material.title}`}
          onClick={(e) => { e.stopPropagation(); onToggleSelect(); }}
          style={{
            width: 18, height: 18, borderRadius: 5, flexShrink: 0, cursor: "pointer",
            border: `1.5px solid ${isSelected ? "#6366f1" : "#cbd5e1"}`,
            background: isSelected ? "#6366f1" : "#fff",
            display: "flex", alignItems: "center", justifyContent: "center", padding: 0,
          }}
        >
          {isSelected && <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3.5"><polyline points="20 6 9 17 4 12"/></svg>}
        </button>

        <div className="cm-row-thumb" onClick={handleView}>
          <CardThumbnail material={material} />
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <TypeBadge type={displayType} />
            <button type="button" onClick={handleView} style={{ border: "none", background: "transparent", padding: 0, cursor: "pointer", minWidth: 0, textAlign: "left" }}>
              <h3 style={{ margin: 0, fontSize: 13.5, fontWeight: 650, color: "#0f172a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 520 }}>
                {material.title}
              </h3>
            </button>
            {material.file_type === "video" && material.hls_status && (
              <span style={{ position: "static", fontSize: 10, fontWeight: 650, color: material.hls_status === "ready" ? "#047857" : material.hls_status === "failed" ? "#b91c1c" : "#4f46e5", textTransform: "uppercase", letterSpacing: ".35px", flexShrink: 0 }}>
                {material.hls_status === "ready" ? "HLS ready" : material.hls_status === "failed" ? "stream issue" : material.hls_status}
              </span>
            )}
          </div>
          {summary && (
            <p style={{ margin: "3px 0 0", fontSize: 12, lineHeight: 1.4, color: "#64748b", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={summary}>
              {summary}
            </p>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4, minWidth: 0, flexWrap: "wrap" }}>
            <span style={{ fontSize: 11, color: "#94a3b8" }}>{meta || formatDate(material.created_at)}</span>
            {tagsList.slice(0, 3).map(t => <TagBadge key={t} tag={t} onClick={() => onTagClick(t)} />)}
            {tagsList.length > 3 && <span style={{ fontSize: 10.5, color: "#94a3b8" }}>+{tagsList.length - 3}</span>}
          </div>
        </div>
      </div>

      <div className="cm-row-actions" style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
        <span style={{ fontSize: 11, color: "#94a3b8", minWidth: 68, textAlign: "right" }}>{formatDate(material.created_at)}</span>
        <button onClick={handleView} title="View / Open" style={{ width: 30, height: 30, borderRadius: 7, border: "1px solid #e2e8f0", background: "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: "#4f46e5" }}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
        </button>
        <button onClick={() => onEdit(material)} title="Edit" style={{ width: 30, height: 30, borderRadius: 7, border: "1px solid #e2e8f0", background: "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: "#64748b" }}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17 3a2.828 2.828 0 114 4L7.5 20.5 2 22l1.5-5.5L17 3z" /></svg>
        </button>
        <div style={{ position: "relative" }} ref={menuRef}>
          <button onClick={() => setMenuOpen(v => !v)} title="More actions" style={{ width: 30, height: 30, borderRadius: 7, border: "1px solid #e2e8f0", background: "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: "#64748b" }}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
          </button>
          {menuOpen && (
            <div style={{ position: "absolute", right: 0, top: "calc(100% + 6px)", background: "#fff", borderRadius: 9, border: "1px solid #e2e8f0", boxShadow: "0 10px 28px rgba(15,23,42,0.14)", minWidth: 142, overflow: "hidden", zIndex: 100 }}>
              <button onClick={handleView} style={{ display: "flex", alignItems: "center", gap: 9, width: "100%", padding: "9px 12px", border: "none", background: "#fff", cursor: "pointer", fontSize: 12.5, color: "#0f172a", textAlign: "left" }}>
                View / Open
              </button>
              <button onClick={() => { onEdit(material); setMenuOpen(false); }} style={{ display: "flex", alignItems: "center", gap: 9, width: "100%", padding: "9px 12px", border: "none", background: "#fff", cursor: "pointer", fontSize: 12.5, color: "#0f172a", textAlign: "left" }}>
                Edit details
              </button>
              {material.file_type === "video" && material.hls_status === "failed" && (
                <button onClick={() => { onRetranscode(material); setMenuOpen(false); }} style={{ display: "flex", alignItems: "center", gap: 9, width: "100%", padding: "9px 12px", border: "none", background: "#fff", cursor: "pointer", fontSize: 12.5, color: "#b45309", textAlign: "left" }}>
                  Retry streaming
                </button>
              )}
              <div style={{ height: 1, background: "#f1f5f9" }} />
              <button onClick={() => { onDelete(material); setMenuOpen(false); }} style={{ display: "flex", alignItems: "center", gap: 9, width: "100%", padding: "9px 12px", border: "none", background: "#fff", cursor: "pointer", fontSize: 12.5, color: "#dc2626", textAlign: "left" }}>
                Delete
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Skeleton Card ────────────────────────────────────────────────────────────

function SkeletonCard() {
  return (
    <div style={{ background: "#fff", borderRadius: 10, border: "1px solid #e2e8f0", padding: "8px 10px", display: "flex", alignItems: "center", gap: 12 }}>
      <style>{`@keyframes shimmer { 0%{background-position:-400px 0} 100%{background-position:400px 0} }`}</style>
      {[112, 1, 2].map((key, i) => (
        <div key={key} style={{
          width: i === 0 ? 112 : i === 1 ? "42%" : "24%",
          height: i === 0 ? 63 : 12,
          borderRadius: 6,
          background: "linear-gradient(90deg, #f1f5f9 25%, #e2e8f0 50%, #f1f5f9 75%)",
          backgroundSize: "800px 100%",
          animation: "shimmer 1.5s infinite",
          flexShrink: i === 0 ? 0 : undefined,
        }} />
      ))}
    </div>
  );
}

// ─── Delete Modal ─────────────────────────────────────────────────────────────

function DeleteModal({ material, onConfirm, onCancel, deleting }: { material: Material; onConfirm: () => void; onCancel: () => void; deleting: boolean }) {
  return (
    <div className="cm-overlay" onClick={e => { if (e.target === e.currentTarget && !deleting) onCancel(); }}>
      <div className="cm-modal">
        <div className="cm-modal-icon">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
            <polyline points="3 6 5 6 21 6"/>
            <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/>
            <path d="M10 11v6M14 11v6"/>
            <path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2"/>
          </svg>
        </div>
        <h3>Delete Material?</h3>
        <div className="cm-modal-code">{material.title}</div>
        <p>This action is <strong>permanent</strong> and cannot be undone.<br/>Are you sure you want to delete this resource?</p>
        <div className="cm-modal-actions">
          <button className="cm-modal-cancel" onClick={onCancel} disabled={deleting}>Cancel</button>
          <button className="cm-modal-delete" onClick={onConfirm} disabled={deleting}>
            {deleting ? "Deleting…" : "Delete"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Edit Modal ───────────────────────────────────────────────────────────────

function EditMaterialModal({ material, onClose, onSuccess }: { material: Material; onClose: () => void; onSuccess: () => void }) {
  const { showToast } = useToast();
  const [title, setTitle] = useState(material.title);
  const [description, setDescription] = useState(material.description || "");
  const [lessonCoverage, setLessonCoverage] = useState(material.lesson_coverage || "");
  const [tagsText, setTagsText] = useState(material.tags ? material.tags.split(",").map(t => t.trim()).filter(Boolean).join(", ") : "");
  const [sourceUrl, setSourceUrl] = useState(material.file_type === "youtube" ? material.youtube_url || "" : material.source_type === "google_drive" ? material.file_url || "" : "");
  const [newFile, setNewFile] = useState<File | null>(null);
  const [newThumb, setNewThumb] = useState<File | null>(null);
  const [thumbPreview, setThumbPreview] = useState<string | null>(null);
  const [documents, setDocuments] = useState<MaterialDocument[]>(material.supporting_documents || []);
  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [linkTitle, setLinkTitle] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [queuedLinks, setQueuedLinks] = useState<{ title: string; url: string }[]>([]);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [regeneratingThumb, setRegeneratingThumb] = useState(false);
  const [aiGeneratingThumb, setAiGeneratingThumb] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const thumbInputRef = useRef<HTMLInputElement>(null);
  const supportInputRef = useRef<HTMLInputElement>(null);

  const isYoutube = material.file_type === "youtube";
  const isDrive = material.source_type === "google_drive";

  const pickThumb = (file: File | null) => {
    setNewThumb(file);
    setThumbPreview(file ? URL.createObjectURL(file) : null);
  };

  const queueSupportFiles = (files: FileList | null) => {
    if (!files?.length) return;
    setQueuedFiles(prev => [...prev, ...Array.from(files)]);
  };

  const queueSupportLink = () => {
    const cleanTitle = linkTitle.trim();
    const cleanUrl = linkUrl.trim();
    try {
      const parsed = new URL(cleanUrl);
      if (!cleanTitle || !["http:", "https:"].includes(parsed.protocol)) throw new Error("invalid");
    } catch {
      setErrors(prev => ({ ...prev, support: "Enter a link title and valid http(s) URL" }));
      return;
    }
    setQueuedLinks(prev => [...prev, { title: cleanTitle, url: cleanUrl }]);
    setLinkTitle("");
    setLinkUrl("");
    setErrors(prev => ({ ...prev, support: "" }));
  };

  const deleteDocument = async (doc: MaterialDocument) => {
    if (!window.confirm(`Remove supporting document “${doc.title}”?`)) return;
    try {
      const res = await apiFetch(`${API_BASE_URL}/materials/${material.id}/documents/${doc.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.detail || "Delete failed");
      setDocuments(prev => prev.filter(item => item.id !== doc.id));
      showToast("Supporting document removed");
    } catch (error: unknown) {
      showToast(error instanceof Error ? error.message : "Could not remove document", "error");
    }
  };

  const uploadQueuedDocuments = async () => {
    const failures: string[] = [];
    const total = queuedFiles.length + queuedLinks.length;
    let index = 0;
    for (const file of queuedFiles) {
      index += 1;
      setProgress(72 + Math.round((index / Math.max(1, total)) * 22));
      try {
        const fd = new FormData();
        fd.append("title", file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ") || file.name);
        const direct = await presignAndUpload(file);
        if (direct) {
          fd.append("file_url", direct.file_url);
          fd.append("file_key", direct.file_key);
        } else {
          fd.append("file", file);
        }
        const res = await apiFetch(`${API_BASE_URL}/materials/${material.id}/documents`, { method: "POST", body: fd });
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.detail || "upload failed");
      } catch (error: unknown) {
        failures.push(`${file.name}: ${error instanceof Error ? error.message : "upload failed"}`);
      }
    }
    for (const link of queuedLinks) {
      index += 1;
      try {
        const fd = new FormData();
        fd.append("title", link.title);
        fd.append("external_url", link.url);
        fd.append("source_type", ["drive.google.com", "docs.google.com"].includes(new URL(link.url).hostname.toLowerCase()) ? "google_drive" : "external");
        const res = await apiFetch(`${API_BASE_URL}/materials/${material.id}/documents`, { method: "POST", body: fd });
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.detail || "link save failed");
      } catch (error: unknown) {
        failures.push(`${link.title}: ${error instanceof Error ? error.message : "link save failed"}`);
      }
    }
    return failures;
  };

  const regenerateThumbnail = async (ai = false) => {
    const setter = ai ? setAiGeneratingThumb : setRegeneratingThumb;
    setter(true);
    try {
      const res = await apiFetch(`${API_BASE_URL}/materials/${material.id}/${ai ? "ai-thumbnail" : "regenerate-thumbnail"}`, { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.detail || "Thumbnail generation failed");
      setThumbPreview(data.thumbnail_url);
      setNewThumb(null);
      showToast(ai ? "AI thumbnail generated" : "Thumbnail regenerated");
      onSuccess();
    } catch (error: unknown) {
      showToast(error instanceof Error ? error.message : "Thumbnail generation failed", "error");
    } finally {
      setter(false);
    }
  };

  const handleSubmit = async () => {
    const nextErrors: Record<string, string> = {};
    if (!title.trim()) nextErrors.title = "Title is required";
    if (isYoutube && !sourceUrl.trim()) nextErrors.sourceUrl = "YouTube URL is required";
    if (isDrive && !sourceUrl.trim()) nextErrors.sourceUrl = "Google Drive URL is required";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;

    setSaving(true);
    setProgress(4);
    try {
      const fd = new FormData();
      fd.append("title", title.trim());
      fd.append("description", description.trim());
      fd.append("lesson_coverage", lessonCoverage.trim());
      fd.append("tags", tagsText.split(",").map(t => t.trim().replace(/^#/, "").toLowerCase()).filter(Boolean).join(","));
      if (isYoutube) fd.append("youtube_url", sourceUrl.trim());
      if (isDrive) fd.append("google_drive_url", sourceUrl.trim());

      if (newFile && !isYoutube && !isDrive) {
        const direct = await presignAndUpload(newFile, pct => setProgress(Math.round(pct * 0.58)));
        if (direct) {
          fd.append("file_url", direct.file_url);
          fd.append("file_key", direct.file_key);
        } else {
          fd.append("file", newFile);
        }
      }
      if (newThumb) fd.append("thumbnail", newThumb);

      setProgress(65);
      const res = await apiFetch(`${API_BASE_URL}/materials/${material.id}`, { method: "PUT", body: fd });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.detail || "Update failed");

      const documentFailures = await uploadQueuedDocuments();
      setProgress(100);
      if (documentFailures.length) {
        showToast(`Material updated, but ${documentFailures.length} supporting item(s) failed`, "error");
      } else {
        showToast(newFile ? "Material updated — streaming will refresh in the background" : "Material updated");
      }
      onSuccess();
      onClose();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Network error. Please try again.";
      setErrors(prev => ({ ...prev, submit: message }));
      showToast(message, "error");
    } finally {
      setSaving(false);
      setProgress(null);
    }
  };

  const inputStyle = (invalid = false): React.CSSProperties => ({
    width: "100%", boxSizing: "border-box", padding: "9px 10px", borderRadius: 8,
    border: `1px solid ${invalid ? "#ef4444" : "#dbe3ec"}`, outline: "none", fontSize: 13,
    color: "#0f172a", background: "#fff", fontFamily: "inherit",
  });
  const labelStyle: React.CSSProperties = { display: "block", fontSize: 11.5, fontWeight: 650, color: "#475569", margin: "0 0 5px" };
  const smallButton: React.CSSProperties = { border: "1px solid #dbe3ec", background: "#fff", borderRadius: 7, color: "#475569", fontSize: 11.5, fontWeight: 650, padding: "6px 9px", cursor: "pointer" };

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 1300, background: "rgba(15,23,42,.48)", display: "flex", alignItems: "center", justifyContent: "center", padding: 22, backdropFilter: "blur(3px)" }} onClick={event => { if (event.target === event.currentTarget && !saving) onClose(); }}>
      <div style={{ width: "min(900px,100%)", maxHeight: "calc(100vh - 44px)", background: "#fff", borderRadius: 14, overflow: "hidden", display: "flex", flexDirection: "column", boxShadow: "0 24px 80px rgba(15,23,42,.28)" }}>
        <div style={{ padding: "14px 18px", borderBottom: "1px solid #e2e8f0", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16.5, fontWeight: 700, color: "#0f172a" }}>Edit material</h3>
            <p style={{ margin: "2px 0 0", fontSize: 11.5, color: "#64748b" }}>{material.file_type}{material.source_type ? ` · ${material.source_type.replace("_", " ")}` : ""}</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} style={{ width: 32, height: 32, borderRadius: 8, border: "1px solid #e2e8f0", background: "#fff", cursor: "pointer", color: "#64748b", fontSize: 19 }}>×</button>
        </div>

        <div style={{ overflowY: "auto", padding: "16px 18px", background: "#f8fafc" }}>
          <section style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 11, padding: 13, marginBottom: 11 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div style={{ gridColumn: "1 / -1" }}>
                <label style={labelStyle}>Title</label>
                <input value={title} onChange={event => { setTitle(event.target.value); setErrors(prev => ({ ...prev, title: "" })); }} style={inputStyle(!!errors.title)} />
                {errors.title && <p style={{ margin: "4px 0 0", fontSize: 11, color: "#dc2626" }}>{errors.title}</p>}
              </div>
              <div>
                <label style={labelStyle}>Context / description</label>
                <textarea value={description} onChange={event => setDescription(event.target.value)} rows={3} style={{ ...inputStyle(), resize: "vertical", lineHeight: 1.45 }} />
              </div>
              <div>
                <label style={labelStyle}>Topics or lessons covered</label>
                <textarea value={lessonCoverage} onChange={event => setLessonCoverage(event.target.value)} rows={3} style={{ ...inputStyle(), resize: "vertical", lineHeight: 1.45 }} />
              </div>
              <div style={{ gridColumn: "1 / -1" }}>
                <label style={labelStyle}>Tags <span style={{ color: "#94a3b8", fontWeight: 500 }}>(comma separated)</span></label>
                <input value={tagsText} onChange={event => setTagsText(event.target.value)} style={inputStyle()} placeholder="math, grade-6, fractions" />
              </div>
            </div>
          </section>

          <section style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 11, padding: 13, marginBottom: 11 }}>
            <h4 style={{ margin: "0 0 10px", fontSize: 11.5, color: "#334155", textTransform: "uppercase", letterSpacing: ".5px" }}>Source</h4>
            {(isYoutube || isDrive) ? (
              <div>
                <label style={labelStyle}>{isYoutube ? "YouTube video URL" : "Google Drive file URL"}</label>
                <input value={sourceUrl} onChange={event => { setSourceUrl(event.target.value); setErrors(prev => ({ ...prev, sourceUrl: "" })); }} style={inputStyle(!!errors.sourceUrl)} />
                {errors.sourceUrl && <p style={{ margin: "4px 0 0", fontSize: 11, color: "#dc2626" }}>{errors.sourceUrl}</p>}
                <p style={{ margin: "6px 0 0", fontSize: 11, color: "#64748b" }}>{isYoutube ? "Private and unlisted links are supported; YouTube still controls viewer access." : "Stored as a sharing link only — no Google integration or credential is used."}</p>
              </div>
            ) : (
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <button type="button" onClick={() => fileInputRef.current?.click()} style={smallButton}>{newFile ? "Replace chosen file" : "Replace file"}</button>
                <span style={{ fontSize: 11.5, color: newFile ? "#0f172a" : "#94a3b8" }}>{newFile ? `${newFile.name} · ${formatBytes(newFile.size)}` : "Leave unchanged"}</span>
                <input ref={fileInputRef} type="file" hidden accept="video/*,.pdf,image/*,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rar,.7z" onChange={event => setNewFile(event.target.files?.[0] || null)} />
              </div>
            )}

            {material.file_type !== "document" && material.file_type !== "ebook" && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 12, paddingTop: 11, borderTop: "1px solid #f1f5f9" }}>
                <div style={{ width: 86, height: 48, borderRadius: 7, overflow: "hidden", background: "#f1f5f9", border: "1px solid #e2e8f0", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  {thumbPreview || material.thumbnail_url ? <img src={thumbPreview || material.thumbnail_url || ""} alt="thumbnail" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <span style={{ fontSize: 10, color: "#94a3b8" }}>No image</span>}
                </div>
                <button type="button" onClick={() => thumbInputRef.current?.click()} style={smallButton}>{newThumb ? "Change thumbnail" : "Upload thumbnail"}</button>
                {material.file_type === "video" && <button type="button" onClick={() => regenerateThumbnail(false)} disabled={regeneratingThumb} style={smallButton}>{regeneratingThumb ? "Generating…" : "From video"}</button>}
                {material.file_type === "video" && <button type="button" onClick={() => regenerateThumbnail(true)} disabled={aiGeneratingThumb} style={smallButton}>{aiGeneratingThumb ? "AI…" : "AI thumbnail"}</button>}
                <input ref={thumbInputRef} type="file" hidden accept="image/*" onChange={event => pickThumb(event.target.files?.[0] || null)} />
              </div>
            )}
          </section>

          <section style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 11, padding: 13, marginBottom: 11 }}>
            <h4 style={{ margin: "0 0 10px", fontSize: 11.5, color: "#334155", textTransform: "uppercase", letterSpacing: ".5px" }}>Supporting documents</h4>
            {documents.length === 0 && queuedFiles.length === 0 && queuedLinks.length === 0 ? (
              <p style={{ margin: "0 0 9px", fontSize: 11.5, color: "#94a3b8" }}>No supporting files attached yet.</p>
            ) : (
              <div style={{ display: "grid", gap: 6, marginBottom: 10 }}>
                {documents.map(doc => (
                  <div key={doc.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 8px", border: "1px solid #e2e8f0", borderRadius: 8, background: "#f8fafc", fontSize: 12 }}>
                    <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "#334155" }}>{doc.title}</span>
                    <span style={{ fontSize: 10.5, color: "#94a3b8", textTransform: "uppercase" }}>{doc.source_type === "google_drive" ? "drive" : doc.file_type}</span>
                    {doc.file_url && <a href={doc.file_url} target="_blank" rel="noreferrer" style={{ fontSize: 11.5, color: "#4f46e5", textDecoration: "none", fontWeight: 650 }}>Open</a>}
                    <button type="button" onClick={() => deleteDocument(doc)} style={{ border: "none", background: "transparent", color: "#dc2626", cursor: "pointer", fontWeight: 700, padding: 2 }}>×</button>
                  </div>
                ))}
                {queuedFiles.map((file, index) => (
                  <div key={`${file.name}-${index}`} style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 8px", border: "1px dashed #c7d2fe", borderRadius: 8, background: "#eef2ff", fontSize: 12 }}>
                    <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{file.name} · queued</span>
                    <button type="button" onClick={() => setQueuedFiles(prev => prev.filter((_, i) => i !== index))} style={{ border: "none", background: "transparent", color: "#dc2626", cursor: "pointer", fontWeight: 700 }}>×</button>
                  </div>
                ))}
                {queuedLinks.map((link, index) => (
                  <div key={`${link.url}-${index}`} style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 8px", border: "1px dashed #c7d2fe", borderRadius: 8, background: "#eef2ff", fontSize: 12 }}>
                    <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{link.title} · queued link</span>
                    <button type="button" onClick={() => setQueuedLinks(prev => prev.filter((_, i) => i !== index))} style={{ border: "none", background: "transparent", color: "#dc2626", cursor: "pointer", fontWeight: 700 }}>×</button>
                  </div>
                ))}
              </div>
            )}
            <div style={{ display: "flex", gap: 7, flexWrap: "wrap", alignItems: "center" }}>
              <button type="button" onClick={() => supportInputRef.current?.click()} style={smallButton}>Add files</button>
              <input ref={supportInputRef} type="file" hidden multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rar,.7z,.json,.psd,.ai,.fig,.sketch,video/*,image/*" onChange={event => { queueSupportFiles(event.target.files); event.target.value = ""; }} />
              <input value={linkTitle} onChange={event => setLinkTitle(event.target.value)} placeholder="Link title" style={{ ...inputStyle(), width: 150, padding: "7px 8px", fontSize: 12 }} />
              <input value={linkUrl} onChange={event => setLinkUrl(event.target.value)} placeholder="Drive/external URL" style={{ ...inputStyle(), flex: 1, minWidth: 180, padding: "7px 8px", fontSize: 12 }} />
              <button type="button" onClick={queueSupportLink} style={smallButton}>Add link</button>
            </div>
            {errors.support && <p style={{ margin: "5px 0 0", fontSize: 11, color: "#dc2626" }}>{errors.support}</p>}
          </section>

          {errors.submit && <div style={{ border: "1px solid #fecaca", background: "#fef2f2", color: "#991b1b", borderRadius: 9, padding: "9px 10px", fontSize: 12 }}>{errors.submit}. Your edits remain in this form so you can retry.</div>}
        </div>

        <div style={{ borderTop: "1px solid #e2e8f0", padding: "12px 18px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, background: "#fff" }}>
          <div style={{ flex: 1, fontSize: 11.5, color: "#64748b" }}>
            {progress !== null ? `Saving… ${progress}%` : `${documents.length + queuedFiles.length + queuedLinks.length} supporting item(s)`}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" onClick={onClose} disabled={saving} style={{ border: "1px solid #dbe3ec", background: "#fff", color: "#475569", borderRadius: 8, padding: "8px 12px", fontSize: 12.5, fontWeight: 650, cursor: "pointer" }}>Cancel</button>
            <button type="button" onClick={handleSubmit} disabled={saving} style={{ border: "none", background: "#4f46e5", color: "#fff", borderRadius: 8, padding: "8px 14px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", opacity: saving ? .6 : 1 }}>{saving ? "Saving…" : "Save changes"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}


const FILTERS: { key: FilterType; label: string }[] = [
  { key: "all", label: "All" },
  { key: "video", label: "Videos" },
  { key: "youtube", label: "YouTube" },
  { key: "drive", label: "Drive" },
  { key: "pdf", label: "PDFs" },
  { key: "image", label: "Images" },
  { key: "document", label: "Docs" },
  { key: "ebook", label: "eBooks" },
];

export default function CourseMaterialsManager() {
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState<"library" | "bucket" | "orphans">("library");
  const [materials, setMaterials] = useState<Material[]>([]);
  const [existingTags, setExistingTags] = useState<string[]>([]);
  const [filter, setFilter] = useState<FilterType>("all");
  const [search, setSearch] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [showUpload, setShowUpload] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Material | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [editTarget, setEditTarget] = useState<Material | null>(null);
  const [activePreview, setActivePreview] = useState<Material | null>(null);
  const [showEbookUpload, setShowEbookUpload] = useState(false);
  const [ebookEditTarget, setEbookEditTarget] = useState<Material | null>(null);
  const [ebookPreview, setEbookPreview] = useState<Material | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);

  // Debounce search
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 350);
    return () => clearTimeout(t);
  }, [search]);

  const fetchTags = useCallback(async () => {
    try {
      const res = await apiFetch(`${API_BASE_URL}/materials/tags`);
      if (res.ok) setExistingTags(await res.json());
    } catch { /* silent */ }
  }, []);

  const fetchMaterials = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (filter !== "all") {
        if (filter === "drive") params.append("source_type", "google_drive");
        else params.append("file_type", filter);
      }
      if (debouncedSearch) params.append("search", debouncedSearch);
      if (tagFilter) params.append("tag", tagFilter);
      
      const res = await apiFetch(`${API_BASE_URL}/materials?${params}`);
      if (res.ok) {
        const data = await res.json();
        data.sort((a: Material, b: Material) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
        setMaterials(data);
      }
    } catch { /* silent */ } finally {
      setLoading(false);
    }
  }, [filter, debouncedSearch, tagFilter]);

  useEffect(() => {
    fetchTags();
    fetchMaterials();
  }, [fetchTags, fetchMaterials]);

  const handleRetranscode = useCallback(async (material: Material) => {
    try {
      const res = await apiFetch(`${API_BASE_URL}/materials/${material.id}/retranscode`, { method: "POST" });
      if (res.ok) {
        setMaterials(prev => prev.map(m => (m.id === material.id ? { ...m, hls_status: "pending", hls_error: null } : m)));
      }
    } catch { /* silent */ }
  }, []);

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    setDeletingId(deleteTarget.id);
    try {
      const res = await apiFetch(`${API_BASE_URL}/materials/${deleteTarget.id}`, { method: "DELETE" });
      if (res.ok) {
        setMaterials(prev => prev.filter(m => m.id !== deleteTarget.id));
        fetchTags(); // Update tags in case we deleted the last instance of a tag
        showToast("Material deleted successfully.");
      } else {
        showToast("Failed to delete material.", "error");
      }
    } catch {
      showToast("Network error while deleting.", "error");
    } finally { 
      setDeletingId(null); 
      setDeleteTarget(null);
    }
  }, [deleteTarget, fetchTags]);

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    setIsBulkDeleting(true);
    let successCount = 0;
    try {
      await Promise.all(
        selectedIds.map(async id => {
          const res = await apiFetch(`${API_BASE_URL}/materials/${id}`, { method: "DELETE" });
          if (res.ok) successCount++;
        })
      );
      showToast(`Successfully deleted ${successCount} material(s).`);
      setSelectedIds([]);
      fetchMaterials();
      fetchTags();
    } catch {
      showToast("An error occurred during bulk deletion.", "error");
    } finally {
      setIsBulkDeleting(false);
    }
  };

  const toggleSelect = (id: number) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  return (
    <div className="manager-content">
      <style>{`
        @keyframes spin { 0%{ transform:rotate(0deg) } 100%{ transform:rotate(360deg) } }
        .cm-card:hover { border-color: #cbd5e1; box-shadow: 0 4px 14px rgba(15,23,42,0.06); }
        .cm-filter-btn { padding: 6px 11px; border-radius: 999px; font-size: 11.5px; font-weight: 650; border: 1.5px solid transparent; cursor: pointer; transition: all 0.18s; }
        .cm-filter-btn.active { background: #6366f1; color: #fff; border-color: #6366f1; box-shadow: 0 2px 8px rgba(99,102,241,0.3); }
        .cm-filter-btn.inactive { background: #fff; color: #64748b; border-color: #e2e8f0; }
        .cm-filter-btn.inactive:hover { border-color: #6366f1; color: #6366f1; }
        .cm-upload-btn:hover { opacity: 0.92; transform: translateY(-1px); }
        .cm-grid { display: flex; flex-direction: column; gap: 8px; }
        .cm-material-row { border-radius: 10px; padding: 8px 10px; display: flex; align-items: center; justify-content: space-between; gap: 12px; transition: border-color .15s ease, box-shadow .15s ease, background-color .15s ease; }
        .cm-row-thumb { width: 112px; aspect-ratio: 16/9; flex-shrink: 0; overflow: hidden; border-radius: 7px; cursor: pointer; background: #0f172a; position: relative; }
        .cm-row-thumb > div { width: 100%; height: 100%; }
        @media (max-width: 760px) {
          .cm-material-row { align-items: stretch; flex-direction: column; }
          .cm-material-row > div:first-child { width: 100%; box-sizing: border-box; }
          .cm-row-thumb { width: 96px; }
          .cm-row-actions { width: 100%; justify-content: flex-end; }
        }
        /* ── Edit Modal (fullscreen on all devices) ── */
        .cm-edit-modal {
          background: #fff; border-radius: 0; padding: 0;
          width: 100%; max-width: 100%; height: 100%; max-height: 100%;
          overflow-y: auto; box-shadow: none;
          animation: cm-slide-up .2s ease;
          display: flex; flex-direction: column;
        }
        .cm-edit-modal-inner { flex: 1; overflow-y: auto; padding: 24px; max-width: 720px; margin: 0 auto; width: 100%; box-sizing: border-box; }
        @media (max-width: 700px) {
          .cm-edit-modal-inner { padding: 16px; }
        }
        .cm-modal-save { padding: 10px 24px; border-radius: 8px; border: none; background: linear-gradient(135deg, #6366f1, #4f46e5); color: #fff; font-size: .875rem; font-weight: 700; cursor: pointer; transition: opacity .15s; font-family: inherit; }
        .cm-modal-save:hover { opacity: .92; }
        .cm-modal-save:disabled { opacity: .55; cursor: not-allowed; }
        /* ── Mobile ── */
        @media (max-width: 700px) {
          .cm-header-row { flex-direction: column !important; align-items: stretch !important; }
          .cm-header-title h1 { font-size: 20px !important; }
          .cm-header-desc { font-size: 12.5px !important; }
          .cm-upload-btn { width: 100%; justify-content: center; padding: 12px 22px !important; }
          .cm-tabs { width: 100% !important; overflow-x: auto; -webkit-overflow-scrolling: touch; scrollbar-width: none; }
          .cm-tabs::-webkit-scrollbar { display: none; }
          .cm-tabs button { flex: 1 0 auto; padding: 8px 12px !important; font-size: 12px !important; white-space: nowrap; }
          .cm-stats { gap: 10px !important; margin-top: 16px !important; }
          .cm-stats > div { flex: 1 1 calc(50% - 10px); min-width: 0 !important; padding: 10px 12px !important; }
          .cm-stats p:first-child { font-size: 9.5px !important; }
          .cm-stats p:last-child { font-size: 15px !important; }
          .cm-toolbar { padding: 14px !important; }
          .cm-search-row { flex-direction: column !important; align-items: stretch !important; gap: 10px !important; }
          .cm-search-box { min-width: 0 !important; }
          .cm-filter-strip { min-width: 0; max-width: 100%; }
          .cm-bulk-banner { flex-direction: column !important; align-items: flex-start !important; gap: 10px !important; }
        }
        @media (max-width: 700px) {
          .cm-preview-shell { padding: 0 !important; border-radius: 0 !important; max-width: 100% !important; width: 100% !important; height: 100% !important; max-height: 100% !important; }
          .cm-preview-head { padding: 12px 14px !important; }
          .cm-preview-body { height: calc(100% - 56px) !important; }
          .cm-preview-body iframe, .cm-preview-body img { height: 100% !important; border-radius: 0 !important; }
        }
        /* ── Delete Modal ── */
        .cm-overlay { position: fixed; inset: 0; background: rgba(0,0,0,.45); z-index: 5000; display: flex; align-items: stretch; justify-content: stretch; animation: cm-fade-in .18s ease; backdrop-filter: blur(2px); }
        @keyframes cm-fade-in { from{opacity:0} to{opacity:1} }
        .cm-modal { background: #fff; border-radius: 16px; padding: 32px 28px; max-width: 400px; width: calc(100% - 32px); box-shadow: 0 20px 60px rgba(0,0,0,.2); animation: cm-slide-up .2s ease; text-align: center; }
        @keyframes cm-slide-up { from{opacity:0;transform:translateY(16px)} to{opacity:1;transform:translateY(0)} }
        .cm-modal-icon { width: 56px; height: 56px; border-radius: 50%; background: #fef2f2; display: flex; align-items: center; justify-content: center; margin: 0 auto 18px; color: #dc2626; }
        .cm-modal h3 { font-size: 1.1rem; font-weight: 700; color: #111827; margin: 0 0 8px; }
        .cm-modal p  { font-size: .875rem; color: #6b7280; margin: 0 0 24px; line-height: 1.6; }
        .cm-modal-code { display: inline-block; padding: 4px 12px; border-radius: 5px; background: #eff6ff; color: #6366f1; font-size: .82rem; font-weight: 700; margin: 0 0 20px; word-break: break-all; }
        .cm-modal-actions { display: flex; gap: 10px; justify-content: center; }
        .cm-modal-cancel { padding: 10px 24px; border-radius: 8px; border: 1.5px solid #e5e7eb; background: #fff; color: #374151; font-size: .875rem; font-weight: 600; cursor: pointer; transition: all .15s; font-family: inherit; flex: 1; }
        .cm-modal-cancel:hover { background: #f3f4f6; }
        .cm-modal-delete { padding: 10px 24px; border-radius: 8px; border: none; background: #dc2626; color: #fff; font-size: .875rem; font-weight: 700; cursor: pointer; transition: background .15s; font-family: inherit; flex: 1; }
        .cm-modal-delete:hover { background: #b91c1c; }
        .cm-modal-delete:disabled { opacity: .55; cursor: not-allowed; }
      `}</style>
      
      {deleteTarget && (
        <DeleteModal
          material={deleteTarget}
          onConfirm={confirmDelete}
          onCancel={() => setDeleteTarget(null)}
          deleting={deletingId === deleteTarget.id}
        />
      )}

      {showUpload && (
        <AddMaterialModal
          existingTags={existingTags}
          onClose={() => setShowUpload(false)}
          onSuccess={() => {
            fetchMaterials();
            fetchTags();
          }}
        />
      )}

      {editTarget && (
        <EditMaterialModal
          material={editTarget}
          onClose={() => setEditTarget(null)}
          onSuccess={fetchMaterials}
        />
      )}

      {(showEbookUpload || ebookEditTarget) && (
        <EbookUploadModal
          material={ebookEditTarget}
          onClose={() => { setShowEbookUpload(false); setEbookEditTarget(null); }}
          onSuccess={() => { fetchMaterials(); fetchTags(); }}
        />
      )}

      {ebookPreview && (
        <EbookPreviewModal material={ebookPreview} onClose={() => setEbookPreview(null)} />
      )}

      {/* Header */}
      <div style={{ marginBottom: 14 }}>
        <div className="cm-header-row" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 16 }}>
          <div>
            <div className="cm-header-title" style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
              <div style={{ width: 32, height: 32, borderRadius: 8, background: "#eef2ff", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#6366f1" strokeWidth="2.5"><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18" /><path d="M9 21V9" /></svg>
              </div>
              <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700, color: "#0f172a" }}>Course Media</h1>
            </div>
            <p className="cm-header-desc" style={{ margin: "4px 0 0", fontSize: 13.5, color: "#64748b", maxWidth: 600 }}>
              A compact repository for curriculum videos, documents, external links, and supporting files. Search, filter, preview, and attach materials across courses.
            </p>
          </div>

          <div style={{ display: "flex", gap: 12 }}>
            {activeTab === "library" && (
              <>
                <button
                  className="cm-upload-btn"
                  onClick={() => setShowUpload(true)}
                  style={{
                    display: "flex", alignItems: "center", gap: 8,
                    padding: "9px 15px", borderRadius: 9, border: "none",
                    background: "linear-gradient(135deg, #6366f1, #4f46e5)",
                    color: "#fff", fontWeight: 650, fontSize: 12.5, cursor: "pointer",
                    boxShadow: "0 2px 8px rgba(79,70,229,0.20)", transition: "all 0.18s",
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
                  Add to Library
                </button>
                <button
                  className="cm-upload-btn"
                  onClick={() => setShowEbookUpload(true)}
                  style={{
                    display: "flex", alignItems: "center", gap: 8,
                    padding: "9px 15px", borderRadius: 9, border: "none",
                    background: "linear-gradient(135deg, #7c3aed, #6d28d9)",
                    color: "#fff", fontWeight: 650, fontSize: 12.5, cursor: "pointer",
                    boxShadow: "0 2px 8px rgba(124,58,237,0.18)", transition: "all 0.18s",
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></svg>
                  Add eBook
                </button>
              </>
            )}
          </div>
        </div>

        {/* Tab Switcher */}
        <div className="cm-tabs" style={{ display: "flex", gap: 4, marginTop: 14, background: "#f1f5f9", padding: 4, borderRadius: 10, width: "fit-content" }}>
          <button onClick={() => setActiveTab("library")}
            style={{
              padding: "7px 13px", borderRadius: 7, border: "none", fontSize: 12, fontWeight: 650, cursor: "pointer",
              background: activeTab === "library" ? "#fff" : "transparent",
              color: activeTab === "library" ? "#0f172a" : "#64748b",
              boxShadow: activeTab === "library" ? "0 1px 4px rgba(0,0,0,0.08)" : "none",
              transition: "all 0.18s",
            }}>
            Content Library
          </button>
          <button onClick={() => setActiveTab("bucket")}
            style={{
              padding: "7px 13px", borderRadius: 7, border: "none", fontSize: 12, fontWeight: 650, cursor: "pointer",
              background: activeTab === "bucket" ? "#fff" : "transparent",
              color: activeTab === "bucket" ? "#0f172a" : "#64748b",
              boxShadow: activeTab === "bucket" ? "0 1px 4px rgba(0,0,0,0.08)" : "none",
              transition: "all 0.18s",
            }}>
            Cloud Storage (R2)
          </button>
          <button onClick={() => setActiveTab("orphans")}
            style={{
              padding: "7px 13px", borderRadius: 7, border: "none", fontSize: 12, fontWeight: 650, cursor: "pointer",
              background: activeTab === "orphans" ? "#fff" : "transparent",
              color: activeTab === "orphans" ? "#0f172a" : "#64748b",
              boxShadow: activeTab === "orphans" ? "0 1px 4px rgba(0,0,0,0.08)" : "none",
              transition: "all 0.18s",
            }}>
            Orphaned Files
          </button>
        </div>

        {activeTab === "library" && (!loading || materials.length > 0) && (
          <p style={{ margin: "8px 0 0", fontSize: 11.5, color: "#94a3b8" }}>
            {materials.length} item{materials.length === 1 ? "" : "s"} · {existingTags.length} tag{existingTags.length === 1 ? "" : "s"} · {filter === "all" ? "all sources" : filter}
          </p>
        )}
      </div>

      {activeTab === "library" && (
        <>
          {/* Global Search & Tag Filters */}
      <div className="cm-toolbar" style={{ background: "#fff", borderRadius: 12, padding: "12px", border: "1px solid #e2e8f0", boxShadow: "0 1px 2px rgba(15,23,42,0.03)", marginBottom: 14 }}>

        {/* Search Bar Row */}
        <div className="cm-search-row" style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: existingTags.length > 0 ? 10 : 0 }}>
          
          <div className="cm-search-box" style={{ position: "relative", flex: 1, minWidth: 260 }}>
            <svg style={{ position: "absolute", left: 14, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.5"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
            <input
              value={search} onChange={e => setSearch(e.target.value)}
              onFocus={() => setSearchFocused(true)} onBlur={() => setSearchFocused(false)}
              placeholder="Search library titles and descriptions..."
              style={{
                width: "100%", padding: "9px 12px 9px 36px", borderRadius: 9, fontSize: 13, color: "#0f172a",
                border: `1.5px solid ${searchFocused ? "#6366f1" : "#e2e8f0"}`, outline: "none", background: "#f8fafc",
                boxSizing: "border-box", boxShadow: searchFocused ? "0 0 0 3px #eef2ff" : "none", transition: "all 0.18s",
              }}
            />
            {search && (
              <button onClick={() => setSearch("")} style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)", border: "none", background: "none", cursor: "pointer", color: "#94a3b8", fontSize: 18, lineHeight: 1, padding: 4 }}>×</button>
            )}
          </div>

          <div className="cm-filter-strip" style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 2 }}>
            {FILTERS.map(f => (
              <button key={f.key} className={`cm-filter-btn ${filter === f.key ? "active" : "inactive"}`} onClick={() => setFilter(f.key)}>
                {f.label}
              </button>
            ))}
          </div>

        </div>

        {/* Global Tags Row */}
        {existingTags.length > 0 && (
          <div>
            <p style={{ margin: "0 0 10px", fontSize: 12, fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.5px" }}>Filter by Tags</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <button 
                onClick={() => setTagFilter("")} 
                style={{
                  background: tagFilter === "" ? "#1e293b" : "#f1f5f9",
                  color: tagFilter === "" ? "#fff" : "#64748b",
                  border: "none", padding: "4px 12px", borderRadius: 14, fontSize: 12, fontWeight: 600, cursor: "pointer", transition: "all 0.15s"
                }}
              >
                All Tags
              </button>
              {existingTags.map(tag => (
                <button 
                  key={tag}
                  onClick={() => setTagFilter(tagFilter === tag ? "" : tag)} 
                  style={{
                    background: tagFilter === tag ? "#6366f1" : "#fff",
                    color: tagFilter === tag ? "#fff" : "#4f46e5",
                    border: `1px solid ${tagFilter === tag ? "#6366f1" : "#c7d2fe"}`,
                    padding: "3px 12px", borderRadius: 14, fontSize: 12, fontWeight: 600, cursor: "pointer", transition: "all 0.15s"
                  }}
                >
                  #{tag}
                </button>
              ))}
            </div>
          </div>
        )}

      </div>

      {/* Loading skeletons */}
      {loading && (
        <div className="cm-grid">
          {Array.from({ length: 6 }).map((_, i) => <SkeletonCard key={i} />)}
        </div>
      )}

      {/* Empty states */}
      {!loading && materials.length === 0 && (
        <div style={{ textAlign: "center", padding: "34px 20px", background: "#fff", borderRadius: 12, border: "1px solid #f1f5f9" }}>
          <div style={{ width: 48, height: 48, borderRadius: 12, background: "#eef2ff", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 10px" }}>
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#6366f1" strokeWidth="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14,2 14,8 20,8" /><line x1="12" y1="18" x2="12" y2="12" /><line x1="9" y1="15" x2="15" y2="15" /></svg>
          </div>
          <h3 style={{ margin: "0 0 8px", fontSize: 14, fontWeight: 650, color: "#1e293b" }}>
            {search || filter !== "all" || tagFilter ? "No matches found" : "Your Library is Empty"}
          </h3>
          <p style={{ margin: "0 0 14px", fontSize: 12, color: "#94a3b8", maxWidth: 400, marginLeft: "auto", marginRight: "auto" }}>
            {search || filter !== "all" || tagFilter
              ? "Try tweaking your search terms, clearing filters, or selecting a different tag."
              : "Start building your centralized knowledge base by uploading your first video, PDF, or document."}
          </p>
          {(!search && filter === "all" && !tagFilter) && (
            <button onClick={() => setShowUpload(true)} style={{ padding: "10px 24px", borderRadius: 10, border: "none", background: "linear-gradient(135deg, #6366f1, #4f46e5)", color: "#fff", fontWeight: 700, fontSize: 13, cursor: "pointer", boxShadow: "0 4px 14px rgba(99,102,241,0.35)" }}>
              Upload First Material
            </button>
          )}
          {(search || filter !== "all" || tagFilter) && (
            <button onClick={() => { setSearch(""); setFilter("all"); setTagFilter(""); }} style={{ padding: "8px 18px", borderRadius: 8, border: "1px solid #e2e8f0", background: "#fff", color: "#64748b", fontWeight: 600, fontSize: 12.5, cursor: "pointer" }}>
              Clear All Filters
            </button>
          )}
        </div>
      )}

      {/* Materials Grid */}
      {!loading && materials.length > 0 && (
        <>
          {/* Bulk Actions Banner */}
          <div className="cm-bulk-banner" style={{
            background: selectedIds.length > 0 ? "#f0f9ff" : "#f8fafc",
            border: `1px solid ${selectedIds.length > 0 ? "#bae6fd" : "#e2e8f0"}`,
            borderRadius: 10,
            padding: "8px 12px",
            marginBottom: 12,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 10,
            transition: "all 0.2s"
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input 
                  type="checkbox" 
                  checked={materials.length > 0 && selectedIds.length === materials.length}
                  onChange={(e) => {
                    if (e.target.checked) setSelectedIds(materials.map(m => m.id));
                    else setSelectedIds([]);
                  }}
                  style={{ width: 18, height: 18, accentColor: "#6366f1", cursor: "pointer" }}
                />
                <span style={{ fontSize: 12.5, fontWeight: 650, color: "#334155" }}>Select All</span>
              </label>
              {selectedIds.length > 0 && (
                <span style={{ fontSize: 11.5, color: "#0284c7", fontWeight: 650, background: "#e0f2fe", padding: "4px 10px", borderRadius: 20 }}>
                  {selectedIds.length} item{selectedIds.length > 1 ? "s" : ""} selected
                </span>
              )}
            </div>
            
            {selectedIds.length > 0 && (
              <div style={{ display: "flex", gap: 10 }}>
                <button 
                  onClick={() => setSelectedIds([])}
                  style={{ padding: "7px 11px", borderRadius: 7, border: "1px solid #cbd5e1", background: "#fff", color: "#64748b", fontSize: 12, fontWeight: 650, cursor: "pointer" }}
                >
                  Clear Selection
                </button>
                <button 
                  onClick={handleBulkDelete}
                  disabled={isBulkDeleting}
                  style={{ padding: "7px 11px", borderRadius: 7, border: "none", background: "#ef4444", color: "#fff", fontSize: 13, fontWeight: 600, cursor: isBulkDeleting ? "not-allowed" : "pointer", display: "flex", alignItems: "center", gap: 6, opacity: isBulkDeleting ? 0.7 : 1 }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>
                  {isBulkDeleting ? "Deleting..." : "Delete Selected"}
                </button>
              </div>
            )}
          </div>

          <div className="cm-grid">
            {materials.map((m, index) => (
              <div key={m.id} style={{ opacity: deletingId === m.id ? 0.5 : 1, transition: "opacity 0.2s" }}>
                <MaterialCard
                  material={m}
                  index={index}
                  onDelete={setDeleteTarget}
                  onEdit={(m) => m.file_type === "ebook" ? setEbookEditTarget(m) : setEditTarget(m)}
                  onTagClick={(t) => setTagFilter(tagFilter === t ? "" : t)}
                  onPreview={(m) => m.file_type === "ebook" ? setEbookPreview(m) : setActivePreview(m)}
                  onRetranscode={handleRetranscode}
                  isSelected={selectedIds.includes(m.id)}
                  onToggleSelect={() => toggleSelect(m.id)}
                />
              </div>
            ))}
          </div>
        </>
      )}
      </>
      )}

      {/* ── Bucket File Manager ── */}
      {activeTab === "bucket" && (
        <div style={{ background: "#fff", borderRadius: 16, border: "1px solid #f1f5f9", overflow: "hidden", minHeight: 650, boxShadow: "0 2px 10px rgba(0,0,0,0.02)" }}>
          <R2FileManager initialPrefix="course-materials/" />
        </div>
      )}

      {/* ── Orphaned Files ── */}
      {activeTab === "orphans" && <OrphanedFilesPanel />}


      {activePreview && (
        <MediaPreviewModal material={activePreview} onClose={() => setActivePreview(null)} />
      )}
    </div>
  );
}

// ─── Media Preview Modal ────────────────────────────────────────────────────

function MediaPreviewModal({ material, onClose }: { material: Material; onClose: () => void }) {
  // Close on Escape key
  React.useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  const ytId = material.youtube_url ? getYouTubeId(material.youtube_url) : null;

  const typeColors: Record<string, { bg: string; color: string }> = {
    video:    { bg: "#ede9fe", color: "#7c3aed" },
    youtube:  { bg: "#fee2e2", color: "#dc2626" },
    pdf:      { bg: "#fef3c7", color: "#d97706" },
    image:    { bg: "#d1fae5", color: "#059669" },
    document: { bg: "#dbeafe", color: "#2563eb" },
  };
  const tc = typeColors[material.file_type] || { bg: "#f1f5f9", color: "#64748b" };

  const renderPlayer = () => {
    if (material.file_type === "youtube" && ytId) {
      return (
        <div style={{ position: "relative", paddingBottom: "56.25%", height: 0, width: "100%" }}>
          <iframe
            src={`https://www.youtube.com/embed/${ytId}?autoplay=1&rel=0`}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", border: "none", borderRadius: 10 }}
          />
        </div>
      );
    }
    if (material.file_type === "video" && material.file_url) {
      // Prefer HLS adaptive streaming when an hls_url is available (set by the
      // backend's background FFmpeg transcode). Falls back to the raw file_url
      // (mp4/mov/webm/...) via the native <video> element inside HlsVideoPlayer.
      // The 16:9 wrapper keeps the player at the true video box ratio; the
      // video element letterboxes (object-fit: contain) inside it.
      return (
        <div style={{
          width: "100%", aspectRatio: "16 / 9", maxHeight: "72vh",
          margin: "0 auto", background: "#000", position: "relative",
          display: "flex", alignItems: "center", justifyContent: "center",
          overflow: "hidden",
        }}>
          <HlsVideoPlayer
            src={material.file_url}
            hlsUrl={material.hls_url || undefined}
            poster={material.thumbnail_url || undefined}
            autoPlay
            className="cm-preview-video"
          />
        </div>
      );
    }
    if (material.file_type === "pdf" && material.file_url) {
      return (
        <iframe
          src={`${material.file_url}#toolbar=0`}
          style={{ width: "100%", height: "72vh", border: "none", borderRadius: 10 }}
          title={material.title}
          onContextMenu={e => e.preventDefault()}
        />
      );
    }
    if (material.file_type === "image" && material.file_url) {
      return (
        <img
          src={material.file_url}
          alt={material.title}
          style={{ maxWidth: "100%", maxHeight: "72vh", borderRadius: 10, display: "block", margin: "0 auto", objectFit: "contain" }}
          onContextMenu={e => e.preventDefault()}
        />
      );
    }
    if (material.source_type === "google_drive" && material.file_url) {
      return (
        <div style={{ position: "relative", width: "100%", height: "72vh", background: "#fff", borderRadius: 10, overflow: "hidden" }}>
          <div style={{ position: "absolute", top: 12, left: 12, zIndex: 10, display: "flex", gap: 8, alignItems: "center" }}>
            <a href={material.file_url} target="_blank" rel="noreferrer"
              style={{ padding: "7px 14px", background: "#0891b2", color: "#fff", textDecoration: "none", borderRadius: 8, fontSize: 12, fontWeight: 600 }}>
              Open in Google Drive ↗
            </a>
          </div>
          <iframe
            src={getDrivePreviewUrl(material.file_url)}
            style={{ width: "100%", height: "100%", border: "none" }}
            title={material.title}
          />
        </div>
      );
    }
    if (material.file_type === "document" && material.file_url) {
      return (
        <div style={{ position: "relative", width: "100%", height: "72vh" }}>
          <div style={{ position: "absolute", top: 12, left: 12, zIndex: 10 }}>
            <a href={material.file_url} target="_blank" rel="noreferrer"
              style={{ padding: "7px 14px", background: "#4f46e5", color: "#fff", textDecoration: "none", borderRadius: 8, fontSize: 12, fontWeight: 600 }}>
              Open / Download ↗
            </a>
          </div>
          <iframe
            src={`https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(material.file_url)}`}
            style={{ width: "100%", height: "100%", border: "none", borderRadius: 10 }}
            title={material.title}
          />
        </div>
      );
    }
    return (
      <div style={{ textAlign: "center", padding: "60px 20px", color: "#94a3b8" }}>
        <p style={{ margin: 0, fontSize: 14 }}>No preview available for this file type.</p>
        {material.file_url && (
          <a href={material.file_url} target="_blank" rel="noopener noreferrer"
            style={{ display: "inline-block", marginTop: 14, padding: "8px 20px", background: "#6366f1", color: "#fff", borderRadius: 8, fontSize: 13, fontWeight: 600, textDecoration: "none" }}>
            Open File ↗
          </a>
        )}
      </div>
    );
  };

  return (
    <div
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      style={{
        position: "fixed", inset: 0, zIndex: 6000,
        background: "rgba(10,15,30,0.88)",
        backdropFilter: "blur(8px)",
        display: "flex", alignItems: "center", justifyContent: "center",
        padding: "20px", animation: "cm-fade-in 0.18s ease",
      }}
    >
      <style>{`
        @keyframes cm-preview-up { from { opacity:0; transform:translateY(24px); } to { opacity:1; transform:translateY(0); } }
        .cm-preview-video { height: 100% !important; }
      `}</style>
      <div className="cm-preview-shell" style={{
        background: "#0f172a", borderRadius: 18, width: "100%", maxWidth: 960,
        boxShadow: "0 40px 100px rgba(0,0,0,0.7)",
        animation: "cm-preview-up 0.22s cubic-bezier(.4,0,.2,1)",
        overflow: "hidden",
      }}>
        {/* Header */}
        <div className="cm-preview-head" style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "14px 20px", background: "#1e293b", borderBottom: "1px solid #334155",
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
            <span style={{ background: tc.bg, color: tc.color, fontSize: 10, fontWeight: 800, padding: "3px 9px", borderRadius: 6, letterSpacing: "0.5px", flexShrink: 0 }}>
              {material.file_type.toUpperCase()}
            </span>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#f1f5f9", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {material.title}
            </h3>
          </div>
          <button
            onClick={onClose}
            title="Close (Esc)"
            style={{
              background: "#334155", border: "none", borderRadius: 8,
              width: 32, height: 32, cursor: "pointer",
              display: "flex", alignItems: "center", justifyContent: "center",
              color: "#94a3b8", transition: "all 0.15s", flexShrink: 0, marginLeft: 12,
            }}
            onMouseEnter={e => { e.currentTarget.style.background = "#ef4444"; e.currentTarget.style.color = "#fff"; }}
            onMouseLeave={e => { e.currentTarget.style.background = "#334155"; e.currentTarget.style.color = "#94a3b8"; }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
        {/* Player */}
        <div className="cm-preview-body" style={{ padding: material.file_type === "video" ? "0" : "20px", background: "#0f172a" }}>
          {renderPlayer()}
        </div>
      </div>
    </div>
  );
}

// ─── Private eBook Preview ──────────────────────────────────────────────────
// eBook bytes are served only via the authenticated /materials/{id}/ebook/file
// endpoint — fetch them with apiFetch (device-token header) and hand pdf.js a
// blob URL. No public URL is ever minted or rendered.

function EbookPreviewModal({ material, onClose }: { material: Material; onClose: () => void }) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    (async () => {
      try {
        const res = await apiFetch(`${API_BASE_URL}/materials/${material.id}/ebook/file`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setBlobUrl(url);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load eBook");
      }
    })();
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [material.id]);

  if (error) {
    return (
      <div onClick={e => { if (e.target === e.currentTarget) onClose(); }}
        style={{ position: "fixed", inset: 0, zIndex: 6000, background: "rgba(10,15,30,0.88)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
        <div style={{ background: "#fff", borderRadius: 16, padding: "32px 28px", maxWidth: 380, textAlign: "center" }}>
          <p style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", margin: "0 0 6px" }}>Could not load eBook</p>
          <p style={{ fontSize: 12.5, color: "#64748b", margin: "0 0 18px" }}>{error}</p>
          <button onClick={onClose} style={{ padding: "9px 22px", borderRadius: 8, border: "1px solid #e2e8f0", background: "#fff", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Close</button>
        </div>
      </div>
    );
  }

  if (!blobUrl) {
    return (
      <div style={{ position: "fixed", inset: 0, zIndex: 6000, background: "rgba(10,15,30,0.88)", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <p style={{ color: "#94a3b8", fontSize: 14, fontWeight: 600 }}>Loading private eBook…</p>
      </div>
    );
  }

  return <AdminPdfPreview url={blobUrl} title={material.title} onClose={onClose} />;
}

// ─── Orphaned Files Panel ───────────────────────────────────────────────────

interface OrphanItem {
  key?: string;
  prefix?: string;
  size?: number;
  object_count?: number;
  last_modified: string;
  material?: { material_id: number; title: string };
}

interface OrphanGroups {
  redundant_sources: OrphanItem[];
  orphan_hls_folders: OrphanItem[];
  unreferenced_files: OrphanItem[];
}

function OrphanedFilesPanel() {
  const { showToast } = useToast();
  const [groups, setGroups] = useState<OrphanGroups | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`${API_BASE_URL}/materials/orphaned`);
      if (res.ok) {
        const data = await res.json();
        setGroups({
          redundant_sources: data.redundant_sources || [],
          orphan_hls_folders: data.orphan_hls_folders || [],
          unreferenced_files: data.unreferenced_files || [],
        });
        setSelected(new Set());
      }
    } catch { /* silent */ } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const allItems: { id: string; item: OrphanItem; kind: string }[] = groups ? [
    ...groups.redundant_sources.map(i => ({ id: i.key!, item: i, kind: "Redundant source" })),
    ...groups.orphan_hls_folders.map(i => ({ id: i.prefix!, item: i, kind: "Orphan HLS folder" })),
    ...groups.unreferenced_files.map(i => ({ id: i.key!, item: i, kind: "Unreferenced file" })),
  ] : [];

  const toggle = (id: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const handleDelete = async () => {
    if (selected.size === 0) return;
    setDeleting(true);
    try {
      const res = await apiFetch(`${API_BASE_URL}/materials/orphaned/delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keys: Array.from(selected) }),
      });
      if (res.ok) {
        const data = await res.json();
        showToast(`Deleted ${data.deleted} object(s)`, "success");
        load();
      } else {
        showToast("Delete failed", "error");
      }
    } catch {
      showToast("Network error", "error");
    } finally {
      setDeleting(false);
    }
  };

  const totalSize = allItems.reduce((sum, x) => sum + (x.item.size || 0), 0);

  return (
    <div style={{ background: "#fff", borderRadius: 16, border: "1px solid #f1f5f9", padding: 24, boxShadow: "0 2px 10px rgba(0,0,0,0.02)" }}>
      <style>{`@keyframes of-spin { 0%{transform:rotate(0)} 100%{transform:rotate(360deg)} }`}</style>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: "#0f172a" }}>Orphaned & Redundant Storage Files</h2>
          <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "#64748b" }}>
            Files left in R2 that no longer serve any purpose — leftover source videos after HLS conversion, HLS folders of deleted materials, and unreferenced uploads.
          </p>
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          <button onClick={load} style={{ padding: "9px 16px", borderRadius: 9, border: "1px solid #e2e8f0", background: "#fff", cursor: "pointer", fontSize: 12.5, fontWeight: 600, color: "#475569" }}>
            ↻ Refresh
          </button>
          <button
            onClick={handleDelete}
            disabled={selected.size === 0 || deleting}
            style={{
              padding: "9px 18px", borderRadius: 9, border: "none", cursor: selected.size === 0 ? "not-allowed" : "pointer",
              background: selected.size === 0 ? "#e2e8f0" : "#ef4444", color: selected.size === 0 ? "#94a3b8" : "#fff",
              fontSize: 12.5, fontWeight: 700, opacity: deleting ? 0.6 : 1,
            }}
          >
            {deleting ? "Deleting..." : `Delete Selected (${selected.size})`}
          </button>
        </div>
      </div>

      {loading ? (
        <div style={{ textAlign: "center", padding: 60, color: "#94a3b8", fontSize: 13 }}>
          <span style={{ display: "inline-block", width: 22, height: 22, border: "3px solid #e2e8f0", borderTopColor: "#6366f1", borderRadius: "50%", animation: "of-spin 0.8s linear infinite" }} />
        </div>
      ) : allItems.length === 0 ? (
        <div style={{ textAlign: "center", padding: 60, color: "#059669" }}>
          <p style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>✓ Storage is clean</p>
          <p style={{ margin: "6px 0 0", fontSize: 12.5, color: "#94a3b8" }}>No orphaned or redundant files found.</p>
        </div>
      ) : (
        <>
          <p style={{ margin: "0 0 12px", fontSize: 12, color: "#94a3b8" }}>
            {allItems.length} item(s) • {formatBytes(totalSize)} reclaimable
          </p>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "2px solid #f1f5f9" }}>
                  <th style={{ padding: "8px 10px", width: 36 }}></th>
                  <th style={{ padding: "8px 10px", color: "#64748b", fontWeight: 700 }}>Type</th>
                  <th style={{ padding: "8px 10px", color: "#64748b", fontWeight: 700 }}>Path / Folder</th>
                  <th style={{ padding: "8px 10px", color: "#64748b", fontWeight: 700 }}>Size</th>
                  <th style={{ padding: "8px 10px", color: "#64748b", fontWeight: 700 }}>Details</th>
                  <th style={{ padding: "8px 10px", color: "#64748b", fontWeight: 700 }}>Last Modified</th>
                </tr>
              </thead>
              <tbody>
                {allItems.map(({ id, item, kind }) => (
                  <tr key={id} style={{ borderBottom: "1px solid #f8fafc" }}>
                    <td style={{ padding: "8px 10px" }}>
                      <input type="checkbox" checked={selected.has(id)} onChange={() => toggle(id)} style={{ cursor: "pointer" }} />
                    </td>
                    <td style={{ padding: "8px 10px" }}>
                      <span style={{
                        background: kind === "Redundant source" ? "#fef3c7" : kind === "Orphan HLS folder" ? "#fee2e2" : "#dbeafe",
                        color: kind === "Redundant source" ? "#d97706" : kind === "Orphan HLS folder" ? "#dc2626" : "#2563eb",
                        fontSize: 10, fontWeight: 700, padding: "2px 7px", borderRadius: 5,
                      }}>{kind}</span>
                    </td>
                    <td style={{ padding: "8px 10px", fontFamily: "monospace", fontSize: 11, color: "#0f172a", maxWidth: 380, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={id}>
                      {id}
                    </td>
                    <td style={{ padding: "8px 10px", whiteSpace: "nowrap" }}>
                      {item.object_count != null ? `${item.object_count} objects` : formatBytes(item.size ?? 0)}
                    </td>
                    <td style={{ padding: "8px 10px", color: "#64748b" }}>
                      {item.material ? `Material #${item.material.material_id}: ${item.material.title}` : "—"}
                    </td>
                    <td style={{ padding: "8px 10px", whiteSpace: "nowrap", color: "#94a3b8" }}>
                      {new Date(item.last_modified).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
