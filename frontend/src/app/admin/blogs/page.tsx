"use client";
import React, { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/apiFetch";
import { API_BASE_URL } from "@/lib/config";
import { AdminProvider } from "../components/ProtectedAdmin";

/* ─── Types ─── */
interface BlogPost {
  id: number;
  title: string;
  slug: string;
  excerpt: string | null;
  featured_image: string | null;
  category_name: string | null;
  category_color: string | null;
  subcategory_name: string | null;
  tags: string | null;
  author_name: string;
  status: "draft" | "published" | "archived";
  is_featured: boolean;
  reading_time: number;
  views: number;
  published_at: string | null;
  created_at: string;
}
interface Stats {
  total: number;
  published: number;
  drafts: number;
  archived: number;
  featured: number;
  total_views: number;
}
interface ViewPoint { date: string; views: number; unique_viewers: number; }
interface Analytics {
  days: number;
  series: ViewPoint[];
  totals: { views: number; unique_viewers: number; avg_per_day: number };
  top_posts: { id: number; title: string; slug: string; views: number }[];
}

const STATUS_TABS = ["all", "published", "draft", "archived"] as const;
type StatusTab = (typeof STATUS_TABS)[number];
const RANGE_OPTIONS = [7, 30, 90] as const;

function statusBadge(status: string) {
  const map: Record<string, { bg: string; color: string; label: string }> = {
    published: { bg: "#d1fae5", color: "#065f46", label: "Published" },
    draft:     { bg: "#fef3c7", color: "#92400e", label: "Draft" },
    archived:  { bg: "#f1f5f9", color: "#64748b", label: "Archived" },
  };
  const s = map[status] ?? { bg: "#f1f5f9", color: "#64748b", label: status };
  return (
    <span style={{
      background: s.bg, color: s.color,
      padding: "2px 10px", borderRadius: 100,
      fontSize: 11, fontWeight: 600,
    }}>{s.label}</span>
  );
}

/* ─── Traffic chart — hand-rolled SVG (no chart lib in this codebase) ─── */
function TrafficChart({ series }: { series: ViewPoint[] }) {
  const W = 760, H = 230, P = { t: 18, r: 18, b: 30, l: 44 };
  const iw = W - P.l - P.r, ih = H - P.t - P.b;
  const max = Math.max(4, ...series.map(s => s.views));
  const niceMax = Math.ceil(max / 5) * 5;
  const x = (i: number) => P.l + (series.length > 1 ? (i / (series.length - 1)) * iw : iw / 2);
  const y = (v: number) => P.t + (1 - v / niceMax) * ih;
  const line = series.map((s, i) => `${x(i).toFixed(1)},${y(s.views).toFixed(1)}`).join(" ");
  const uniqLine = series.map((s, i) => `${x(i).toFixed(1)},${y(s.unique_viewers).toFixed(1)}`).join(" ");
  const area = `${P.l},${(H - P.b).toFixed(1)} ${line} ${x(series.length - 1).toFixed(1)},${(H - P.b).toFixed(1)}`;
  const labelEvery = Math.max(1, Math.ceil(series.length / 8));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => Math.round(niceMax * f));
  const fmtDay = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", display: "block" }}>
      <defs>
        <linearGradient id="viewsFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#6366f1" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#6366f1" stopOpacity="0.02" />
        </linearGradient>
      </defs>
      {/* gridlines + y labels */}
      {ticks.map(t => (
        <g key={t}>
          <line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} stroke="#f1f5f9" strokeWidth="1" />
          <text x={P.l - 8} y={y(t) + 4} textAnchor="end" fontSize="10" fill="#94a3b8">{t}</text>
        </g>
      ))}
      {/* x labels */}
      {series.map((s, i) => i % labelEvery === 0 ? (
        <text key={s.date} x={x(i)} y={H - 8} textAnchor="middle" fontSize="10" fill="#94a3b8">{fmtDay(s.date)}</text>
      ) : null)}
      {/* area + lines */}
      {series.length > 1 && <polygon points={area} fill="url(#viewsFill)" />}
      <polyline points={line} fill="none" stroke="#6366f1" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
      <polyline points={uniqLine} fill="none" stroke="#10b981" strokeWidth="1.6" strokeDasharray="4 3" strokeLinejoin="round" strokeLinecap="round" />
      {/* hover dots with native tooltips */}
      {series.map((s, i) => (
        <circle key={s.date} cx={x(i)} cy={y(s.views)} r={series.length > 45 ? 8 : 10} fill="transparent">
          <title>{`${fmtDay(s.date)} — ${s.views} views · ${s.unique_viewers} unique`}</title>
        </circle>
      ))}
      {series.map((s, i) => (
        <circle key={`d${s.date}`} cx={x(i)} cy={y(s.views)} r="2.4" fill="#6366f1" pointerEvents="none" />
      ))}
    </svg>
  );
}

function BlogsPage() {
  const router = useRouter();
  const [tab, setTab] = useState<StatusTab>("all");
  const [search, setSearch] = useState("");
  const [posts, setPosts] = useState<BlogPost[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<BlogPost | null>(null);
  const [range, setRange] = useState<number>(30);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const params = new URLSearchParams({ limit: "100" });
      if (tab !== "all") params.set("status", tab);
      if (search.trim()) params.set("search", search.trim());
      const [postsRes, statsRes] = await Promise.all([
        apiFetch(`${API_BASE_URL}/blogs?${params}`),
        apiFetch(`${API_BASE_URL}/blogs/stats`),
      ]);
      if (postsRes.ok) {
        const data = await postsRes.json();
        setPosts(data.items ?? []);
      } else {
        setError(true);
      }
      if (statsRes.ok) setStats(await statsRes.json());
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [tab, search]);

  const loadAnalytics = useCallback(async (days: number) => {
    try {
      const res = await apiFetch(`${API_BASE_URL}/blogs/analytics/views?days=${days}`);
      if (res.ok) setAnalytics(await res.json());
    } catch { /* chart stays hidden */ }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadAnalytics(range); }, [range, loadAnalytics]);

  const quickAction = async (id: number, action: "publish" | "archive" | "draft") => {
    await apiFetch(`${API_BASE_URL}/blogs/${id}/${action}`, { method: "POST" });
    load();
  };

  const deletePost = async () => {
    if (!confirm) return;
    setDeleting(confirm.id);
    await apiFetch(`${API_BASE_URL}/blogs/${confirm.id}`, { method: "DELETE" });
    setConfirm(null);
    setDeleting(null);
    load();
  };

  const statCards = [
    { label: "Total Posts", value: stats?.total ?? 0, color: "#6366f1", icon: "📝" },
    { label: "Published",   value: stats?.published ?? 0, color: "#10b981", icon: "🌐" },
    { label: "Drafts",      value: stats?.drafts ?? 0, color: "#f59e0b", icon: "✏️" },
    { label: "Total Views", value: stats?.total_views ?? 0, color: "#3b82f6", icon: "👁️" },
  ];

  return (
    <div style={{ minHeight: "100vh", background: "#f8fafc" }}>
      <style>{`
        .blog-stat-card { transition: transform 0.15s, box-shadow 0.15s; cursor: default; }
        .blog-stat-card:hover { transform: translateY(-2px); box-shadow: 0 8px 24px rgba(0,0,0,0.10); }
        .blog-card { transition: transform 0.18s ease, box-shadow 0.18s ease; }
        .blog-card:hover { transform: translateY(-4px); box-shadow: 0 14px 34px rgba(15,23,42,0.12); }
        .blog-card:hover .blog-card-img { transform: scale(1.05); }
        .blog-action-btn { border: none; cursor: pointer; border-radius: 6px; padding: 5px 10px; font-size: 12px; font-weight: 500; transition: opacity 0.15s; }
        .blog-action-btn:hover { opacity: 0.8; }
        .tab-btn { border: none; cursor: pointer; padding: 7px 18px; border-radius: 7px; font-size: 13px; font-weight: 500; transition: all 0.15s; }
        .tab-btn.active { background: #0f172a; color: #fff; }
        .tab-btn:not(.active) { background: transparent; color: #64748b; }
        .tab-btn:not(.active):hover { background: #f1f5f9; color: #0f172a; }
        .range-btn { border: none; cursor: pointer; padding: 5px 14px; border-radius: 100px; font-size: 12px; font-weight: 600; transition: all 0.15s; }
        .range-btn.active { background: #6366f1; color: #fff; }
        .range-btn:not(.active) { background: #f1f5f9; color: #64748b; }
        input[type=search]:focus { outline: none; border-color: #6366f1 !important; box-shadow: 0 0 0 3px rgba(99,102,241,0.1); }
      `}</style>

      <div style={{ padding: "28px 36px" }}>
        {/* ── Header ── */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 28 }}>
          <div>
            <h1 style={{ fontSize: 26, fontWeight: 800, color: "#0f172a", margin: 0 }}>Blog Management</h1>
            <p style={{ color: "#64748b", fontSize: 14, marginTop: 4 }}>Write, manage and publish articles for your audience</p>
          </div>
          <div style={{ display: "flex", gap: 10 }}>
            <button
              onClick={() => router.push("/admin/blogs/authors")}
              style={{ background: "#f1f5f9", color: "#475569", border: "none", borderRadius: 8, padding: "9px 18px", fontSize: 13, fontWeight: 600, cursor: "pointer" }}
            >
              👥 Authors
            </button>
            <button
              onClick={() => router.push("/admin/blogs/categories")}
              style={{ background: "#f1f5f9", color: "#475569", border: "none", borderRadius: 8, padding: "9px 18px", fontSize: 13, fontWeight: 600, cursor: "pointer" }}
            >
              📁 Categories
            </button>
            <button
              onClick={() => router.push("/admin/blogs/editor/new")}
              style={{ background: "#6366f1", color: "#fff", border: "none", borderRadius: 8, padding: "9px 20px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}
            >
              + New Post
            </button>
          </div>
        </div>

        {/* ── Stats ── */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 16, marginBottom: 28 }}>
          {statCards.map(s => (
            <div key={s.label} className="blog-stat-card" style={{ background: "#fff", borderRadius: 12, padding: "18px 20px", boxShadow: "0 1px 3px rgba(0,0,0,0.07)", borderLeft: `4px solid ${s.color}` }}>
              <div style={{ fontSize: 22, marginBottom: 6 }}>{s.icon}</div>
              <div style={{ fontSize: 28, fontWeight: 800, color: "#0f172a" }}>{s.value.toLocaleString()}</div>
              <div style={{ fontSize: 12, color: "#64748b", fontWeight: 500, marginTop: 2 }}>{s.label}</div>
            </div>
          ))}
        </div>

        {/* ── Traffic Analytics ── */}
        <div style={{ background: "#fff", borderRadius: 14, padding: "20px 24px", boxShadow: "0 1px 3px rgba(0,0,0,0.06)", marginBottom: 28 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
            <div>
              <div style={{ fontSize: 16, fontWeight: 800, color: "#0f172a" }}>📈 Blog Traffic</div>
              <div style={{ fontSize: 12, color: "#94a3b8", marginTop: 2 }}>Counted pageviews on public blog pages</div>
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              {RANGE_OPTIONS.map(d => (
                <button key={d} className={`range-btn ${range === d ? "active" : ""}`} onClick={() => setRange(d)}>{d}d</button>
              ))}
            </div>
          </div>

          {analytics ? (
            <div style={{ display: "grid", gridTemplateColumns: "2.4fr 1fr", gap: 24 }}>
              <div>
                <TrafficChart series={analytics.series} />
                <div style={{ display: "flex", gap: 18, marginTop: 8, fontSize: 11, color: "#64748b" }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <span style={{ width: 14, height: 3, borderRadius: 2, background: "#6366f1", display: "inline-block" }} /> Pageviews
                  </span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <span style={{ width: 14, height: 0, borderTop: "2px dashed #10b981", display: "inline-block" }} /> Unique viewers
                  </span>
                </div>
              </div>
              <div style={{ borderLeft: "1px solid #f1f5f9", paddingLeft: 20 }}>
                <div style={{ display: "flex", gap: 10, marginBottom: 14 }}>
                  <div style={{ flex: 1, background: "#eef2ff", borderRadius: 10, padding: "10px 12px" }}>
                    <div style={{ fontSize: 20, fontWeight: 800, color: "#4338ca" }}>{analytics.totals.views.toLocaleString()}</div>
                    <div style={{ fontSize: 10.5, color: "#6366f1", fontWeight: 600 }}>views / {analytics.days}d</div>
                  </div>
                  <div style={{ flex: 1, background: "#ecfdf5", borderRadius: 10, padding: "10px 12px" }}>
                    <div style={{ fontSize: 20, fontWeight: 800, color: "#047857" }}>{analytics.totals.unique_viewers.toLocaleString()}</div>
                    <div style={{ fontSize: 10.5, color: "#10b981", fontWeight: 600 }}>unique viewers</div>
                  </div>
                  <div style={{ flex: 1, background: "#fffbeb", borderRadius: 10, padding: "10px 12px" }}>
                    <div style={{ fontSize: 20, fontWeight: 800, color: "#b45309" }}>{analytics.totals.avg_per_day.toLocaleString()}</div>
                    <div style={{ fontSize: 10.5, color: "#f59e0b", fontWeight: 600 }}>avg / day</div>
                  </div>
                </div>
                <div style={{ fontSize: 12, fontWeight: 700, color: "#0f172a", marginBottom: 8, textTransform: "uppercase", letterSpacing: 0.5 }}>Top posts</div>
                {analytics.top_posts.length === 0 ? (
                  <div style={{ fontSize: 12, color: "#94a3b8" }}>No view data yet — data starts collecting as visitors read articles.</div>
                ) : analytics.top_posts.map((t, i) => {
                  const topViews = analytics.top_posts[0]?.views || 1;
                  return (
                    <div key={t.id} style={{ marginBottom: 10 }} title={`${t.views} views`}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginBottom: 3 }}>
                        <a href={`/blog/${t.slug}`} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12, color: "#334155", fontWeight: 600, textDecoration: "none", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {i + 1}. {t.title}
                        </a>
                        <span style={{ fontSize: 11, color: "#64748b", fontWeight: 700, flexShrink: 0 }}>{t.views}</span>
                      </div>
                      <div style={{ height: 5, background: "#f1f5f9", borderRadius: 3, overflow: "hidden" }}>
                        <div style={{ width: `${Math.max(4, (t.views / topViews) * 100)}%`, height: "100%", background: "linear-gradient(90deg,#6366f1,#818cf8)", borderRadius: 3 }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div style={{ padding: "28px 0", textAlign: "center", color: "#94a3b8", fontSize: 13 }}>
              Loading analytics… the chart fills in once pageview data is collected.
            </div>
          )}
        </div>

        {/* ── Filters ── */}
        <div style={{ background: "#fff", borderRadius: 12, padding: "14px 20px", boxShadow: "0 1px 3px rgba(0,0,0,0.06)", marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16 }}>
          <div style={{ display: "flex", gap: 4 }}>
            {STATUS_TABS.map(t => (
              <button key={t} className={`tab-btn ${tab === t ? "active" : ""}`} onClick={() => setTab(t)}>
                {t.charAt(0).toUpperCase() + t.slice(1)}
                {t !== "all" && stats && (
                  <span style={{ marginLeft: 6, background: tab === t ? "rgba(255,255,255,0.2)" : "#f1f5f9", color: tab === t ? "#fff" : "#64748b", borderRadius: 100, padding: "1px 7px", fontSize: 11 }}>
                    {t === "published" ? stats.published : t === "draft" ? stats.drafts : stats.archived}
                  </span>
                )}
              </button>
            ))}
          </div>
          <input
            type="search"
            placeholder="Search posts…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            style={{ border: "1.5px solid #e2e8f0", borderRadius: 8, padding: "7px 14px", fontSize: 13, width: 260, transition: "all 0.2s" }}
          />
        </div>

        {/* ── Post cards ── */}
        {loading ? (
          <div style={{ background: "#fff", borderRadius: 12, padding: "48px 20px", textAlign: "center", color: "#94a3b8", boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>Loading…</div>
        ) : error ? (
          <div style={{ background: "#fff", borderRadius: 12, padding: "60px 20px", textAlign: "center", boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
            <div style={{ fontSize: 40, marginBottom: 12 }}>⚠️</div>
            <div style={{ fontSize: 15, color: "#991b1b", fontWeight: 500, marginBottom: 4 }}>Network error</div>
            <div style={{ fontSize: 13, color: "#94a3b8", marginBottom: 16 }}>Could not reach the server. Please check your connection and try again.</div>
            <button onClick={() => load()} style={{ background: "#6366f1", color: "#fff", border: "none", borderRadius: 8, padding: "8px 20px", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>Retry</button>
          </div>
        ) : posts.length === 0 ? (
          <div style={{ background: "#fff", borderRadius: 12, padding: "60px 20px", textAlign: "center", boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
            <div style={{ fontSize: 40, marginBottom: 12 }}>📝</div>
            <div style={{ fontSize: 15, color: "#64748b", fontWeight: 500 }}>No posts found</div>
            <div style={{ fontSize: 13, color: "#94a3b8", marginTop: 4 }}>Click "New Post" to create your first blog article</div>
          </div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(330px, 1fr))", gap: 18 }}>
            {posts.map(p => (
              <div key={p.id} className="blog-card" style={{ background: "#fff", borderRadius: 14, overflow: "hidden", border: "1px solid #eef2f7", boxShadow: "0 1px 4px rgba(15,23,42,0.06)", display: "flex", flexDirection: "column" }}>
                {/* Cover */}
                <div style={{ position: "relative", height: 150, background: "linear-gradient(135deg,#eef2ff 0%,#f8fafc 60%,#fdf2f8 100%)", overflow: "hidden" }}>
                  {p.featured_image ? (
                    <img className="blog-card-img" src={p.featured_image} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover", transition: "transform 0.4s ease" }} />
                  ) : (
                    <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
                      <span style={{ fontSize: 34, opacity: 0.18 }}>📝</span>
                    </div>
                  )}
                  <div style={{ position: "absolute", top: 10, left: 10, display: "flex", gap: 6 }}>
                    {statusBadge(p.status)}
                    {p.is_featured && (
                      <span style={{ background: "#0f172a", color: "#fbbf24", padding: "2px 10px", borderRadius: 100, fontSize: 11, fontWeight: 600 }}>⭐ Featured</span>
                    )}
                  </div>
                  {p.category_name && (
                    <span style={{ position: "absolute", bottom: 10, left: 10, background: `${p.category_color || "#6366f1"}`, color: "#fff", padding: "3px 10px", borderRadius: 100, fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4, boxShadow: "0 2px 8px rgba(0,0,0,0.18)" }}>
                      {p.category_name}
                    </span>
                  )}
                </div>

                {/* Body */}
                <div style={{ padding: "14px 16px 12px", flex: 1, display: "flex", flexDirection: "column" }}>
                  <div style={{ fontSize: 14.5, fontWeight: 700, color: "#0f172a", lineHeight: 1.35, marginBottom: 5, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                    {p.title}
                  </div>
                  {p.excerpt && (
                    <div style={{ fontSize: 12, color: "#64748b", lineHeight: 1.5, marginBottom: 10, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                      {p.excerpt}
                    </div>
                  )}
                  <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 11.5, color: "#94a3b8", marginTop: "auto", flexWrap: "wrap" }}>
                    <span title="Author">✍️ {p.author_name}</span>
                    <span title="Reading time">📖 {p.reading_time} min</span>
                    <span title="Views">👁️ {p.views.toLocaleString()}</span>
                  </div>
                  <div style={{ fontSize: 11, color: "#cbd5e1", marginTop: 5 }}>
                    {p.published_at
                      ? `Published ${new Date(p.published_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`
                      : `Created ${new Date(p.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`}
                    {p.subcategory_name ? ` · ${p.subcategory_name}` : ""}
                  </div>
                </div>

                {/* Actions */}
                <div style={{ display: "flex", gap: 6, padding: "10px 14px", borderTop: "1px solid #f1f5f9", background: "#fbfdff" }}>
                  <a
                    href={`/blog/${p.slug}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="blog-action-btn"
                    style={{ background: "#f1f5f9", color: "#475569", textDecoration: "none", display: "inline-flex", alignItems: "center" }}
                  >View</a>
                  <button
                    className="blog-action-btn"
                    style={{ background: "#ede9fe", color: "#6d28d9" }}
                    onClick={() => router.push(`/admin/blogs/editor/${p.id}`)}
                  >Edit</button>
                  {p.status !== "published" && (
                    <button className="blog-action-btn" style={{ background: "#d1fae5", color: "#065f46" }} onClick={() => quickAction(p.id, "publish")}>Publish</button>
                  )}
                  {p.status === "published" && (
                    <button className="blog-action-btn" style={{ background: "#fef3c7", color: "#92400e" }} onClick={() => quickAction(p.id, "draft")}>Unpublish</button>
                  )}
                  <button className="blog-action-btn" style={{ background: "#fee2e2", color: "#991b1b", marginLeft: "auto" }} onClick={() => setConfirm(p)}>✕</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── Delete Confirm Modal ── */}
      {confirm && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div style={{ background: "#fff", borderRadius: 16, padding: "32px 28px", maxWidth: 420, width: "90%", boxShadow: "0 20px 60px rgba(0,0,0,0.2)" }}>
            <div style={{ fontSize: 36, marginBottom: 12 }}>🗑️</div>
            <h3 style={{ fontSize: 18, fontWeight: 700, color: "#0f172a", margin: "0 0 8px" }}>Delete Post?</h3>
            <p style={{ fontSize: 14, color: "#64748b", margin: "0 0 24px" }}>
              "<strong>{confirm.title}</strong>" will be permanently deleted. This cannot be undone.
            </p>
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button onClick={() => setConfirm(null)} style={{ border: "1.5px solid #e2e8f0", background: "#fff", borderRadius: 8, padding: "9px 20px", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>Cancel</button>
              <button onClick={deletePost} disabled={deleting === confirm.id} style={{ background: "#ef4444", color: "#fff", border: "none", borderRadius: 8, padding: "9px 20px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                {deleting === confirm.id ? "Deleting…" : "Yes, Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function BlogsPageWrapper() {
  return <AdminProvider><BlogsPage /></AdminProvider>;
}
