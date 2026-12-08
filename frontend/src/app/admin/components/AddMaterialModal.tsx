"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "@/lib/apiFetch";
import { uploadDirect } from "@/lib/uploadDirect";
import { uploadWithProgress } from "@/lib/uploadWithProgress";
import { API_BASE_URL } from "@/lib/config";
import { useToast } from "./ToastProvider";

type SourceMode = "upload" | "youtube" | "drive" | "banner";

type PipelineStatus = {
  available: boolean;
  ffmpeg_installed: boolean;
  ffmpeg_version: string | null;
  ffmpeg_install_hint: string | null;
  storage_configured: boolean;
  public_url_configured: boolean;
  hls_enabled: boolean;
  issues: string[];
  recommended_action: string;
};

type SupportItem = {
  localId: string;
  kind: "file" | "link";
  title: string;
  file?: File;
  url?: string;
};

interface AddMaterialModalProps {
  onClose: () => void;
  onSuccess: (material?: unknown) => void;
  existingTags: string[];
}

function formatBytes(bytes: number | null | undefined) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function detectFileType(file: File | null) {
  if (!file) return null;
  if (file.type.startsWith("video/")) return "video";
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) return "pdf";
  if (file.type.startsWith("image/")) return "image";
  return "document";
}

function getYouTubeId(url: string): string | null {
  const match = url.match(/(?:youtube\.com\/(?:watch\?.*v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{6,20})/);
  return match?.[1] ?? null;
}

function isGoogleDriveUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return ["drive.google.com", "docs.google.com"].includes(u.hostname.toLowerCase()) && u.pathname.length > 1;
  } catch {
    return false;
  }
}

function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function fileNameTitle(name: string) {
  return name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || name;
}

export async function presignAndUpload(file: File, onProgress?: (pct: number) => void) {
  try {
    const presignRes = await apiFetch(`${API_BASE_URL}/materials/presign`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: file.name,
        content_type: file.type || "application/octet-stream",
        size: file.size,
      }),
    });
    if (!presignRes.ok) return null;
    const presign = await presignRes.json();
    const uploaded = await uploadDirect(
      presign.upload_url,
      file,
      file.type || "application/octet-stream",
      onProgress,
    );
    if (!uploaded.ok) return null;
    return { file_url: presign.file_url as string, file_key: presign.file_key as string };
  } catch {
    return null;
  }
}

function FieldLabel({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <div className="am-label-row">
      <label className="am-label">{children}</label>
      {hint && <span className="am-hint">{hint}</span>}
    </div>
  );
}

export default function AddMaterialModal({ onClose, onSuccess, existingTags }: AddMaterialModalProps) {
  const { showToast } = useToast();
  const [mode, setMode] = useState<SourceMode>("upload");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [lessonCoverage, setLessonCoverage] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedThumbnail, setSelectedThumbnail] = useState<File | null>(null);
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [driveUrl, setDriveUrl] = useState("");
  const [supportItems, setSupportItems] = useState<SupportItem[]>([]);
  const [linkTitle, setLinkTitle] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState("");
  const [pipeline, setPipeline] = useState<PipelineStatus | null>(null);
  const [pipelineLoading, setPipelineLoading] = useState(false);
  const [pipelineError, setPipelineError] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const thumbInputRef = useRef<HTMLInputElement>(null);
  const supportInputRef = useRef<HTMLInputElement>(null);

  const detectedType = detectFileType(selectedFile);
  const isVideoUpload = mode === "upload" && detectedType === "video";

  useEffect(() => {
    if (!isVideoUpload) {
      setPipeline(null);
      setPipelineError("");
      return;
    }
    let cancelled = false;
    setPipelineLoading(true);
    setPipelineError("");
    apiFetch(`${API_BASE_URL}/materials/video-pipeline-status`)
      .then(async (res) => {
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.detail || "Unable to check streaming server");
        return res.json();
      })
      .then((data) => { if (!cancelled) setPipeline(data); })
      .catch((err) => { if (!cancelled) setPipelineError(err?.message || "Unable to check streaming server"); })
      .finally(() => { if (!cancelled) setPipelineLoading(false); });
    return () => { cancelled = true; };
  }, [isVideoUpload, selectedFile?.name, selectedFile?.size]);

  const tagSuggestions = useMemo(() => {
    const parts = tagsText.split(",");
    const current = (parts[parts.length - 1] || "").trim().toLowerCase();
    if (!current) return [];
    return existingTags.filter((tag) => tag.includes(current) && !tagsText.toLowerCase().split(",").map((t) => t.trim()).includes(tag)).slice(0, 4);
  }, [tagsText, existingTags]);

  const setMainFile = (file: File | null) => {
    setSelectedFile(file);
    if (file && !title.trim() && mode !== "banner") setTitle(fileNameTitle(file.name));
    setErrors((prev) => ({ ...prev, file: "" }));
  };

  const addSupportFiles = (files: FileList | null) => {
    if (!files?.length) return;
    const additions = Array.from(files).map((file) => ({
      localId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      kind: "file" as const,
      title: fileNameTitle(file.name),
      file,
    }));
    setSupportItems((prev) => [...prev, ...additions]);
  };

  const addSupportLink = () => {
    const cleanTitle = linkTitle.trim();
    const cleanUrl = linkUrl.trim();
    if (!cleanTitle || !isHttpUrl(cleanUrl)) {
      setErrors((prev) => ({ ...prev, supportLink: "Enter a document title and valid http(s) link" }));
      return;
    }
    setSupportItems((prev) => [...prev, {
      localId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      kind: "link",
      title: cleanTitle,
      url: cleanUrl,
    }]);
    setLinkTitle("");
    setLinkUrl("");
    setErrors((prev) => ({ ...prev, supportLink: "" }));
  };

  const validate = () => {
    const next: Record<string, string> = {};
    if (mode !== "banner" && !title.trim()) next.title = "Title is required";
    if (mode === "upload" && !selectedFile) next.file = "Choose a file to upload";
    if (mode === "banner" && !selectedFile) next.file = "Choose a banner image";
    if (mode === "youtube") {
      if (!youtubeUrl.trim()) next.youtubeUrl = "YouTube URL is required";
      else if (!getYouTubeId(youtubeUrl.trim())) next.youtubeUrl = "Enter a valid YouTube video URL";
    }
    if (mode === "drive") {
      if (!driveUrl.trim()) next.driveUrl = "Google Drive URL is required";
      else if (!isGoogleDriveUrl(driveUrl.trim())) next.driveUrl = "Enter a valid drive.google.com or docs.google.com file link";
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const submitBanner = async () => {
    if (!selectedFile) return;
    const fd = new FormData();
    fd.append("file", selectedFile);
    setProgressLabel("Uploading banner");
    const result = await uploadWithProgress(`${API_BASE_URL}/about/banners/upload`, fd, setProgress);
    if (!result.ok) throw new Error(result.error || "Banner upload failed");
    showToast("Banner uploaded successfully");
    onSuccess(result.data);
    onClose();
  };

  const createSupportingDocuments = async (materialId: number) => {
    const failures: string[] = [];
    for (let index = 0; index < supportItems.length; index += 1) {
      const item = supportItems[index];
      setProgressLabel(`Adding supporting document ${index + 1} of ${supportItems.length}`);
      setProgress(72 + Math.round((index / Math.max(1, supportItems.length)) * 22));
      try {
        const fd = new FormData();
        fd.append("title", item.title);
        if (item.kind === "link" && item.url) {
          fd.append("external_url", item.url);
          fd.append("source_type", isGoogleDriveUrl(item.url) ? "google_drive" : "external");
        } else if (item.file) {
          const direct = await presignAndUpload(item.file);
          if (direct) {
            fd.append("file_url", direct.file_url);
            fd.append("file_key", direct.file_key);
          } else {
            fd.append("file", item.file);
          }
        }
        const res = await apiFetch(`${API_BASE_URL}/materials/${materialId}/documents`, { method: "POST", body: fd });
        if (!res.ok) {
          const data = await res.json().catch(() => null);
          failures.push(`${item.title}: ${data?.detail || "upload failed"}`);
        }
      } catch {
        failures.push(`${item.title}: network error`);
      }
    }
    return failures;
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!validate() || loading) return;
    setLoading(true);
    setProgress(0);
    setProgressLabel("Preparing upload");
    setErrors((prev) => ({ ...prev, submit: "" }));

    try {
      if (mode === "banner") {
        await submitBanner();
        return;
      }

      const fd = new FormData();
      fd.append("title", title.trim());
      if (description.trim()) fd.append("description", description.trim());
      if (lessonCoverage.trim()) fd.append("lesson_coverage", lessonCoverage.trim());
      const cleanTags = tagsText.split(",").map((tag) => tag.trim().replace(/^#/, "").toLowerCase()).filter(Boolean);
      if (cleanTags.length) fd.append("tags", Array.from(new Set(cleanTags)).join(","));
      if (selectedThumbnail && (mode === "upload" || mode === "youtube")) fd.append("thumbnail", selectedThumbnail);

      if (mode === "youtube") {
        fd.append("youtube_url", youtubeUrl.trim());
      } else if (mode === "drive") {
        fd.append("google_drive_url", driveUrl.trim());
      } else if (selectedFile) {
        setProgressLabel("Uploading source file");
        const direct = await presignAndUpload(selectedFile, (pct) => setProgress(Math.round(pct * 0.65)));
        if (direct) {
          fd.append("file_url", direct.file_url);
          fd.append("file_key", direct.file_key);
        } else {
          fd.append("file", selectedFile);
        }
      }

      setProgressLabel("Saving material");
      setProgress((current) => Math.max(current, 68));
      const result = await uploadWithProgress(`${API_BASE_URL}/materials`, fd, (pct) => {
        if (!fd.has("file")) setProgress(Math.max(68, Math.round(68 + pct * 0.04)));
        else setProgress(Math.round(pct * 0.68));
      });
      if (!result.ok) throw new Error(result.error || "Upload failed");

      const material = result.data;
      let documentFailures: string[] = [];
      if (supportItems.length && material?.id) {
        documentFailures = await createSupportingDocuments(material.id);
      }
      setProgress(100);
      setProgressLabel("Complete");
      if (documentFailures.length) {
        showToast(`Material saved, but ${documentFailures.length} supporting document(s) failed`, "error");
      } else if (isVideoUpload && pipeline && !pipeline.available) {
        showToast("Video saved. Streaming setup is unavailable, so direct playback will be used.", "success");
      } else {
        showToast("Material added to library");
      }
      onSuccess(material);
      onClose();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Network error. Please try again.";
      setErrors((prev) => ({ ...prev, submit: message }));
      showToast(message, "error");
    } finally {
      setLoading(false);
      setProgress(0);
      setProgressLabel("");
    }
  };

  const modeCopy: Record<SourceMode, string> = {
    upload: "Video, PDF, image, document, spreadsheet, ZIP, or project file",
    youtube: "Public, unlisted, or private YouTube video link",
    drive: "Google Drive or Docs file link without a new integration",
    banner: "Image for the public about-page banner carousel",
  };

  return (
    <div className="am-overlay" onClick={(event) => { if (event.target === event.currentTarget && !loading) onClose(); }}>
      <style>{`
        .am-overlay{position:fixed;inset:0;z-index:1200;background:rgba(15,23,42,.48);display:flex;align-items:center;justify-content:center;padding:22px;backdrop-filter:blur(3px)}
        .am-modal{width:min(980px,100%);max-height:calc(100vh - 44px);background:#fff;border-radius:14px;box-shadow:0 24px 80px rgba(15,23,42,.28);display:flex;flex-direction:column;overflow:hidden;font-family:inherit}
        .am-head{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:15px 20px;border-bottom:1px solid #e2e8f0;background:#fff}
        .am-title{margin:0;font-size:17px;line-height:1.25;font-weight:700;color:#0f172a;letter-spacing:-.01em}
        .am-subtitle{margin:3px 0 0;font-size:12px;color:#64748b}
        .am-close{width:34px;height:34px;border:1px solid #e2e8f0;background:#fff;border-radius:8px;color:#64748b;cursor:pointer;font-size:20px;line-height:1}
        .am-close:hover{color:#0f172a;border-color:#cbd5e1}
        .am-body{overflow-y:auto;padding:18px 20px 20px;background:#f8fafc}
        .am-section{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:14px;margin-bottom:12px}
        .am-section-title{font-size:12px;font-weight:700;color:#334155;text-transform:uppercase;letter-spacing:.55px;margin:0 0 11px}
        .am-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}
        .am-span2{grid-column:1/-1}
        .am-label-row{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:5px}
        .am-label{font-size:12px;font-weight:650;color:#475569}
        .am-hint{font-size:10.5px;color:#94a3b8}
        .am-input,.am-textarea{width:100%;box-sizing:border-box;border:1px solid #dbe3ec;border-radius:8px;padding:9px 10px;font-size:13px;color:#0f172a;background:#fff;outline:none;transition:border-color .15s,box-shadow .15s;font-family:inherit}
        .am-input:focus,.am-textarea:focus{border-color:#6366f1;box-shadow:0 0 0 3px #eef2ff}
        .am-input.error,.am-textarea.error{border-color:#ef4444}
        .am-textarea{resize:vertical;min-height:62px;line-height:1.45}
        .am-error{margin:5px 0 0;color:#dc2626;font-size:11.5px}
        .am-mode-row{display:grid;grid-template-columns:repeat(4,1fr);gap:7px}
        .am-mode{border:1px solid #dbe3ec;background:#fff;border-radius:9px;padding:9px 8px;text-align:left;cursor:pointer;transition:border-color .15s,background .15s;color:#475569}
        .am-mode strong{display:block;font-size:12.5px;font-weight:700;color:inherit;margin-bottom:2px}
        .am-mode span{display:block;font-size:10.5px;line-height:1.3;color:#94a3b8}
        .am-mode.active{border-color:#6366f1;background:#eef2ff;color:#4338ca}
        .am-drop{border:1.5px dashed #c7d2fe;border-radius:10px;background:#fbfcff;min-height:116px;display:flex;align-items:center;justify-content:center;text-align:center;padding:14px;cursor:pointer;transition:border-color .15s,background .15s}
        .am-drop.drag,.am-drop:hover{border-color:#6366f1;background:#eef2ff}
        .am-file-name{font-size:13px;font-weight:650;color:#0f172a;margin:0 0 3px;word-break:break-word}
        .am-file-meta{font-size:11.5px;color:#64748b;margin:0}
        .am-drop-empty-title{font-size:13px;font-weight:650;color:#334155;margin:0 0 3px}
        .am-drop-empty-sub{font-size:11.5px;color:#94a3b8;margin:0}
        .am-inline-note{margin-top:8px;font-size:11.5px;line-height:1.45;color:#64748b;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:8px 10px}
        .am-pipeline{margin-top:9px;border-radius:9px;padding:9px 10px;font-size:12px;border:1px solid}
        .am-pipeline.ok{background:#f0fdf4;border-color:#bbf7d0;color:#166534}
        .am-pipeline.warn{background:#fffbeb;border-color:#fde68a;color:#92400e}
        .am-pipeline.error{background:#fef2f2;border-color:#fecaca;color:#991b1b}
        .am-pipeline-title{font-weight:700;margin-bottom:3px}
        .am-pipeline ul{margin:5px 0 0;padding-left:18px}
        .am-thumb-row{display:flex;align-items:center;gap:9px;margin-top:9px}
        .am-small-btn{border:1px solid #dbe3ec;background:#fff;border-radius:8px;color:#475569;font-size:12px;font-weight:650;padding:7px 10px;cursor:pointer}
        .am-small-btn:hover{border-color:#6366f1;color:#4f46e5}
        .am-support-list{display:grid;gap:6px;margin-top:9px}
        .am-support-item{display:flex;align-items:center;gap:8px;padding:7px 9px;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc;font-size:12px;color:#334155}
        .am-support-item span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .am-support-item button{border:none;background:transparent;color:#dc2626;cursor:pointer;font-weight:700;padding:2px 4px}
        .am-link-row{display:grid;grid-template-columns:1fr 1.5fr auto;gap:7px;margin-top:8px}
        .am-foot{border-top:1px solid #e2e8f0;background:#fff;padding:13px 20px;display:flex;align-items:center;justify-content:space-between;gap:12px}
        .am-progress-wrap{flex:1;min-width:0;display:flex;align-items:center;gap:9px;color:#64748b;font-size:11.5px}
        .am-progress{height:5px;background:#e2e8f0;border-radius:999px;overflow:hidden;flex:1;max-width:280px}
        .am-progress>div{height:100%;background:#6366f1;border-radius:999px;transition:width .18s}
        .am-actions{display:flex;gap:8px;align-items:center}
        .am-cancel{border:1px solid #dbe3ec;background:#fff;color:#475569;border-radius:8px;padding:9px 13px;font-size:12.5px;font-weight:650;cursor:pointer}
        .am-submit{border:none;background:#4f46e5;color:#fff;border-radius:8px;padding:9px 15px;font-size:12.5px;font-weight:700;cursor:pointer;box-shadow:0 3px 10px rgba(79,70,229,.2)}
        .am-submit:disabled,.am-cancel:disabled{opacity:.55;cursor:not-allowed}
        .am-submit:not(:disabled):hover{background:#4338ca}
        .am-suggestions{display:flex;gap:5px;flex-wrap:wrap;margin-top:6px}
        .am-suggestion{border:1px solid #c7d2fe;background:#eef2ff;color:#4f46e5;border-radius:999px;font-size:10.5px;padding:3px 8px;cursor:pointer}
        @media(max-width:760px){.am-overlay{padding:0}.am-modal{width:100%;max-height:100vh;height:100vh;border-radius:0}.am-grid{grid-template-columns:1fr}.am-mode-row{grid-template-columns:repeat(2,1fr)}.am-link-row{grid-template-columns:1fr}.am-foot{align-items:stretch;flex-direction:column}.am-actions{justify-content:flex-end}.am-body{padding:14px}}
      `}</style>

      <div className="am-modal" role="dialog" aria-modal="true" aria-labelledby="add-material-title">
        <div className="am-head">
          <div>
            <h2 id="add-material-title" className="am-title">Add to Library</h2>
            <p className="am-subtitle">Create a compact, reusable curriculum material with source, learning context, and supporting files.</p>
          </div>
          <button type="button" className="am-close" onClick={onClose} disabled={loading} aria-label="Close">×</button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1 }}>
          <div className="am-body">
            <section className="am-section">
              <h3 className="am-section-title">Source</h3>
              <div className="am-mode-row">
                {([
                  ["upload", "Upload", "Direct file"],
                  ["youtube", "YouTube", "Private/unlisted"],
                  ["drive", "Google Drive", "Shared link"],
                  ["banner", "Banner", "About page"],
                ] as [SourceMode, string, string][]).map(([key, label, sub]) => (
                  <button key={key} type="button" className={`am-mode ${mode === key ? "active" : ""}`} onClick={() => { setMode(key); setErrors({}); }}>
                    <strong>{label}</strong>
                    <span>{sub}</span>
                  </button>
                ))}
              </div>
              <p className="am-inline-note" style={{ marginTop: 10 }}>{modeCopy[mode]}</p>

              {(mode === "upload" || mode === "banner") && (
                <div style={{ marginTop: 10 }}>
                  <div
                    className={`am-drop ${dragOver ? "drag" : ""}`}
                    onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(event) => { event.preventDefault(); setDragOver(false); setMainFile(event.dataTransfer.files?.[0] || null); }}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      hidden
                      accept={mode === "banner" ? "image/*" : "video/*,.pdf,image/*,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rar,.7z,.json,.psd,.ai,.fig,.sketch"}
                      onChange={(event) => setMainFile(event.target.files?.[0] || null)}
                    />
                    {selectedFile ? (
                      <div>
                        <p className="am-file-name">{selectedFile.name}</p>
                        <p className="am-file-meta">{detectedType || "file"} · {formatBytes(selectedFile.size)} · click to replace</p>
                      </div>
                    ) : (
                      <div>
                        <p className="am-drop-empty-title">Drop a file here or browse</p>
                        <p className="am-drop-empty-sub">{mode === "banner" ? "PNG, JPG, or WebP image" : "Direct video upload is supported. Large files use direct cloud upload when configured."}</p>
                      </div>
                    )}
                  </div>
                  {errors.file && <p className="am-error">{errors.file}</p>}

                  {isVideoUpload && (
                    <div>
                      {pipelineLoading ? (
                        <div className="am-pipeline warn"><div className="am-pipeline-title">Checking streaming server…</div>FFmpeg, storage, and HLS configuration are being validated before upload.</div>
                      ) : pipelineError ? (
                        <div className="am-pipeline error"><div className="am-pipeline-title">Could not verify streaming server</div>{pipelineError}. You can still save the video; it will remain available for direct playback and can be transcoded later.</div>
                      ) : pipeline ? (
                        <div className={`am-pipeline ${pipeline.available ? "ok" : "warn"}`}>
                          <div className="am-pipeline-title">{pipeline.available ? "Streaming pipeline ready" : "Streaming pipeline unavailable"}</div>
                          {pipeline.available ? (
                            <span>FFmpeg {pipeline.ffmpeg_version ? `(${pipeline.ffmpeg_version.split(" ")[2] || "installed"})` : ""} is available. HLS transcoding will start automatically after upload.</span>
                          ) : (
                            <>
                              <ul>{pipeline.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>
                              <div style={{ marginTop: 5 }}>{pipeline.recommended_action} The form will not be cleared if you continue.</div>
                            </>
                          )}
                        </div>
                      ) : null}
                    </div>
                  )}

                  {mode === "upload" && detectedType === "video" && (
                    <div className="am-thumb-row">
                      <button type="button" className="am-small-btn" onClick={() => thumbInputRef.current?.click()}>{selectedThumbnail ? "Replace thumbnail" : "Optional thumbnail"}</button>
                      {selectedThumbnail && <span style={{ fontSize: 11.5, color: "#64748b" }}>{selectedThumbnail.name}</span>}
                      <input ref={thumbInputRef} type="file" hidden accept="image/*" onChange={(event) => setSelectedThumbnail(event.target.files?.[0] || null)} />
                    </div>
                  )}
                </div>
              )}

              {mode === "youtube" && (
                <div style={{ marginTop: 10 }}>
                  <FieldLabel hint="Private videos still require viewer access in YouTube">YouTube video URL</FieldLabel>
                  <input className={`am-input ${errors.youtubeUrl ? "error" : ""}`} value={youtubeUrl} onChange={(event) => { setYoutubeUrl(event.target.value); setErrors((prev) => ({ ...prev, youtubeUrl: "" })); }} placeholder="https://www.youtube.com/watch?v=… or https://youtu.be/…" />
                  {errors.youtubeUrl && <p className="am-error">{errors.youtubeUrl}</p>}
                  <p className="am-inline-note">Works with public, unlisted, and private links. No YouTube API key or OAuth integration is required; playback access remains governed by YouTube.</p>
                  <div className="am-thumb-row">
                    <button type="button" className="am-small-btn" onClick={() => thumbInputRef.current?.click()}>{selectedThumbnail ? "Replace thumbnail" : "Optional thumbnail"}</button>
                    {selectedThumbnail && <span style={{ fontSize: 11.5, color: "#64748b" }}>{selectedThumbnail.name}</span>}
                  </div>
                </div>
              )}

              {mode === "drive" && (
                <div style={{ marginTop: 10 }}>
                  <FieldLabel hint="No Google credentials required">Google Drive file URL</FieldLabel>
                  <input className={`am-input ${errors.driveUrl ? "error" : ""}`} value={driveUrl} onChange={(event) => { setDriveUrl(event.target.value); setErrors((prev) => ({ ...prev, driveUrl: "" })); }} placeholder="https://drive.google.com/file/d/…/view" />
                  {errors.driveUrl && <p className="am-error">{errors.driveUrl}</p>}
                  <p className="am-inline-note">The library stores the shared file link only. Make sure the Drive sharing setting matches the intended audience; students open the file in Google Drive.</p>
                </div>
              )}
            </section>

            {mode !== "banner" && (
              <section className="am-section">
                <h3 className="am-section-title">Material details</h3>
                <div className="am-grid">
                  <div className="am-span2">
                    <FieldLabel>Title</FieldLabel>
                    <input className={`am-input ${errors.title ? "error" : ""}`} value={title} onChange={(event) => { setTitle(event.target.value); setErrors((prev) => ({ ...prev, title: "" })); }} placeholder="e.g. Fractions — concept video" />
                    {errors.title && <p className="am-error">{errors.title}</p>}
                  </div>
                  <div>
                    <FieldLabel hint="Shown in admin and student context">Context / description</FieldLabel>
                    <textarea className="am-textarea" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What this material is and when learners should use it" />
                  </div>
                  <div>
                    <FieldLabel hint="Topics or lessons taught">Lesson coverage</FieldLabel>
                    <textarea className="am-textarea" value={lessonCoverage} onChange={(event) => setLessonCoverage(event.target.value)} placeholder="e.g. Covers fractions, numerator/denominator, and word problems from Lessons 2–4" />
                  </div>
                  <div className="am-span2">
                    <FieldLabel hint="Comma separated">Tags</FieldLabel>
                    <input className="am-input" value={tagsText} onChange={(event) => setTagsText(event.target.value)} placeholder="math, grade-6, fractions" />
                    {tagSuggestions.length > 0 && (
                      <div className="am-suggestions">
                        {tagSuggestions.map((tag) => (
                          <button key={tag} type="button" className="am-suggestion" onClick={() => {
                            const parts = tagsText.split(",");
                            parts[parts.length - 1] = ` ${tag}`;
                            setTagsText(parts.join(",").replace(/^,\s*/, ""));
                          }}>#{tag}</button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </section>
            )}

            {mode !== "banner" && (
              <section className="am-section">
                <h3 className="am-section-title">Supporting documents</h3>
                <button type="button" className="am-small-btn" onClick={() => supportInputRef.current?.click()}>Add files</button>
                <input
                  ref={supportInputRef}
                  type="file"
                  hidden
                  multiple
                  accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rar,.7z,.json,.psd,.ai,.fig,.sketch,video/*,image/*"
                  onChange={(event) => { addSupportFiles(event.target.files); event.target.value = ""; }}
                />
                <div className="am-link-row">
                  <input className="am-input" value={linkTitle} onChange={(event) => setLinkTitle(event.target.value)} placeholder="Link title" />
                  <input className="am-input" value={linkUrl} onChange={(event) => setLinkUrl(event.target.value)} placeholder="Drive or external document URL" />
                  <button type="button" className="am-small-btn" onClick={addSupportLink}>Add link</button>
                </div>
                {errors.supportLink && <p className="am-error">{errors.supportLink}</p>}
                {supportItems.length > 0 && (
                  <div className="am-support-list">
                    {supportItems.map((item) => (
                      <div key={item.localId} className="am-support-item">
                        <span>{item.title}{item.kind === "file" && item.file ? ` · ${formatBytes(item.file.size)}` : " · external link"}</span>
                        <button type="button" onClick={() => setSupportItems((prev) => prev.filter((x) => x.localId !== item.localId))} aria-label={`Remove ${item.title}`}>×</button>
                      </div>
                    ))}
                  </div>
                )}
                <p className="am-inline-note">Attach PDFs, Excel sheets, project files, ZIP archives, or reference links. Admins manage these files; enrolled students only see documents attached to materials in courses they can access.</p>
              </section>
            )}

            {errors.submit && <div className="am-pipeline error"><div className="am-pipeline-title">Upload not completed</div>{errors.submit}. Your entries remain in this form so you can retry.</div>}
          </div>

          <div className="am-foot">
            <div className="am-progress-wrap" aria-live="polite">
              {loading ? (
                <>
                  <div className="am-progress"><div style={{ width: `${progress}%` }} /></div>
                  <span>{progressLabel} · {progress}%</span>
                </>
              ) : (
                <span>{supportItems.length ? `${supportItems.length} supporting item(s) queued` : "Ready to save"}</span>
              )}
            </div>
            <div className="am-actions">
              <button type="button" className="am-cancel" onClick={onClose} disabled={loading}>Cancel</button>
              <button type="submit" className="am-submit" disabled={loading}>{loading ? "Saving…" : mode === "banner" ? "Upload banner" : "Add to Library"}</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
