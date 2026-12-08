# SEO Control Plane — API contracts & cache windows

**Source:** IIN-183 approved plan, Task 2 (IIN-187). Owner: CTO.
**Consumers:** Task 3 (schema/GEO renderer), Task 4 (sitemap/robots/llms/redirects manager), Task 7 (QA + admin guide).

This document is the contract for every `/api/seo/*` endpoint the admin SEO
control plane exposes, the validation rules applied on write, and the exact
cache invalidation + revalidation windows that determine when an admin save
becomes visible in public output.

---

## 1. Data model

### `site_settings` (SEO/AEO + organization identity columns)

| Column | Type | Public GET | Notes |
|---|---|---|---|
| `og_image_url` | Text | yes | rewritten to absolute URL |
| `twitter_handle` | String(255) | yes | |
| `canonical_base_url` | String(255) | yes | normalized to `scheme://host` on save |
| `google_site_verification` | String(255) | yes | |
| `default_robots_index` | Boolean | yes | default `true` |
| `organization_schema` | Text | yes | JSON-LD override, validated on save |
| `llms_txt` | Text | yes | manual llms.txt override |
| `llms_full_enabled` | Boolean | yes | default `true`; gates `/llms-full.txt` |
| `ai_bot_allow` | Text | yes | JSON `{GPTBot: true, ...}` |
| `gsc_refresh_token` | Text | **never** | write-only |
| `org_legal_name`, `org_alternate_name`, `org_type` | String | yes | entity identity |
| `org_phone`, `org_email` | String | yes | basic email format enforced |
| `org_address_line1/2`, `org_city`, `org_state`, `org_country`, `org_postal_code` | String | yes | PostalAddress inputs |
| `org_latitude`, `org_longitude` | Float | yes | ranges −90..90 / −180..180 enforced |
| `org_same_as` | Text | yes | JSON array of http(s) URLs, validated |
| `org_founder_name`, `org_founding_date`, `org_accreditation` | String/Text | yes | only verified data, never guessed |

### `seo_page_meta` (per static page key)

Existing: `page_key` (unique), `seo_title`, `seo_description`, `seo_keywords`,
`canonical_path`, `og_image_url`, `schema_json`, `updated_at`.

New (Task 2 migration `seoctrl000001`):

| Column | Type | Default when NULL | Notes |
|---|---|---|---|
| `robots_index` | Boolean | `true` | page-level noindex control |
| `robots_follow` | Boolean | `true` | |
| `include_in_sitemap` | Boolean | `true` | static-page sitemap inclusion |
| `include_in_llms` | Boolean | `true` | reserved for llms content curation (Task 4) |
| `schema_enabled` | Boolean | `true` | gates `schema_json` rendering |
| `meta_updated_at` | DateTime(tz) | — | stamped on every admin save |

Known page keys editable in Pages SEO Admin: `home`, `courses_list`, `blog_list`,
`about_us`, `about_iinm`, `mission_vision`, `certification`, `sample_certificate`,
`our_team`, `contact_us`, `career`, `notice`, `micro_courses`, `admission`,
`verification`, `webinar`.

### `redirects`

`from_path` (unique), `to_path`, `status_code` (301|302|307|308), `is_active`, `created_at`.

---

## 2. Endpoints

Base prefix: `/api/seo`. Reads are public; writes require device auth
(`require_device`). Error format: `{ "detail": "message" }` with proper HTTP
status (400 validation, 404 missing, 409 conflict).

### Site settings

- `GET /api/seo/site` — global SEO/AEO settings + organization identity.
  Cached under `seo_site` (TTL 300s). `gsc_refresh_token` never returned.
- `PUT /api/seo/site` — partial update (`exclude_unset`). Validation:
  - `organization_schema` must parse as JSON object (or array of objects),
    each with `@context` and `@type`, ≤100 KB → else **400** with the parse error.
  - `canonical_base_url` normalized to `scheme://host` (scheme added if missing).
  - `org_same_as` must be a JSON array of absolute http(s) URLs.
  - `org_email` must contain `@` and a dotted domain.
  - `org_latitude`/`org_longitude` range-checked.
  - Invalidates: `seo_site`, `site_settings`, `seo_llms_txt`, `seo_llms_full`.

### Page meta

- `GET /api/seo/pages` — list (cached `seo_pages`, TTL 300s). Includes the new
  controls + `meta_updated_at`.
- `GET /api/seo/pages/{page_key}` — single row (defaults when missing).
- `PUT /api/seo/pages/{page_key}` — upsert. Validation:
  - `schema_json_ld` (stored as `schema_json`) — same JSON-LD rules as above → **400** on invalid.
  - `canonical_path` — normalized: leading `/`, duplicate slashes collapsed,
    query/fragment stripped, absolute URLs reduced to their path, `..` rejected, ≤255 chars.
  - Stamps `meta_updated_at` on every save.
  - Invalidates: `seo_pages`, `seo_llms_txt`, `seo_llms_full`.

### Redirects

- `GET /api/seo/redirects` — **active only** (consumed by `frontend/src/middleware.ts`).
  Cached `seo:redirects` (TTL 300s).
- `GET /api/seo/redirects/all` — admin, includes inactive.
- `POST /api/seo/redirects` — validation:
  - `from_path` must be site-relative (leading `/`, no query/fragment/spaces).
  - `to_path` may be absolute http(s) (external) or site-relative.
  - `status_code` ∈ {301, 302, 307, 308}.
  - Duplicate `from_path` → **409**.
  - **Loop prevention:** self-reference, cycles in the active chain, and chains
    deeper than 10 hops → **400** with the offending chain in `detail`.
- `PUT /api/seo/redirects/{id}` — same validation; loop check excludes self.
- `DELETE /api/seo/redirects/{id}`.
- All mutations invalidate: `seo:redirects` (middleware refetches within 60s).

### Course FAQs (AEO)

- `GET /api/seo/courses/{course_id}/faqs` — active DB FAQs, falls back to
  `CourseExtendedContent.faqs_json` (negative IDs mark fallback rows).
- `POST /api/seo/courses/{course_id}/faqs`, `PUT/DELETE /api/seo/course-faqs/{id}`,
  `POST /api/seo/course-faqs/reorder`.
- All FAQ mutations invalidate: `seo_llms_txt`, `seo_llms_full` (FAQs are part
  of the llms output).

### llms.txt / llms-full.txt

- `GET /api/seo/llms-txt` — `{content, source: "manual"|"auto"}` (cached `seo_llms_txt`).
- `PUT /api/seo/llms-txt` — `{content}`; empty string clears the manual override.
  Invalidates `seo_llms_txt`.
- `GET /api/seo/llms-full` — `{enabled: bool, content: string|null}`
  (cached `seo_llms_full`, TTL 300s). When `llms_full_enabled=false`:
  `{"enabled": false, "content": null}` and the frontend route serves **404**.

### Sitemap status / ping

- `GET /api/seo/sitemap-status` — counts + last-modified per section.
- `POST /api/seo/sitemap-ping?engine=google|bing` — admin.

### Validation (new, Task 2)

- `POST /api/seo/validate/schema` — body `{schema_json_ld: string}` →
  `{valid, error, normalized}`. Does **not** save; used by admin editors for
  live feedback. (Task 3 adds `POST /api/seo/schema/validate` for richer
  per-type property checks on top of the same validator.)
- `GET /api/seo/validation/summary` — admin. Powers the SEO Dashboard:
  `{overall: "ok"|"warnings"|"errors", checks: [{name, level, message, fix_path}], error_count, warning_count}`.
  Checks: organization schema JSON, per-page custom schema JSON, canonical base
  URL format, organization identity completeness, redirect-loop graph scan,
  llms-full toggle state, manual llms.txt override notice.

### GSC / AI helpers (unchanged)

`/api/seo/gsc/*`, `/api/seo/score`, `/api/seo/ai/suggest-faqs`,
`/api/seo/ai/generate-org-schema`, `/api/seo/directory-links` (PUT/POST now also
invalidate `seo_llms_full`).

---

## 3. Cache invalidation & public visibility windows

Backend TTL cache (`backend/cache.py`, process-local, TTL 300s) is invalidated
**deterministically** by every admin write via these key sets:

| Write | Invalidated backend keys |
|---|---|
| `PUT /seo/site` | `seo_site`, `site_settings`, `seo_llms_txt`, `seo_llms_full` |
| `PUT /seo/pages/{key}` | `seo_pages`, `seo_llms_txt`, `seo_llms_full` |
| redirects POST/PUT/DELETE | `seo:redirects` |
| FAQ create/update/delete/reorder | `seo_llms_txt`, `seo_llms_full` |
| `PUT /seo/llms-txt` | `seo_llms_txt` |
| directory-links PUT/reset | `seo:directory_links`, `seo_llms_full` |

Frontend (Next.js) revalidation windows — the documented cache window after
which public output reflects an admin save:

| Public output | Fetch | Window |
|---|---|---|
| Page metadata/canonical/robots (layouts) | `serverFetch("/seo/pages/{key}")` | 300s (120s for /notice) |
| `/robots.txt` | `serverFetch("/seo/site")` | 3600s |
| `/sitemap.xml` | courses/blogs/pages/jobs + `/seo/pages` | 3600s |
| `/llms.txt` | `serverFetch("/seo/llms-txt")` | 3600s |
| `/llms-full.txt` | `serverFetch("/seo/llms-full", 0)` | immediate (`no-store` frontend fetch; backend generated content remains cache-backed) |
| Redirect enforcement | middleware fetch of `/seo/redirects` | 60s in-memory |

So the **maximum observed propagation** for an admin SEO save is the sum of the
backend TTL (≤300s) and the relevant frontend revalidate window above
(e.g. metadata ≤ ~10 min worst case, robots/sitemap/llms ≤ ~65 min).
`llms_full_enabled` is the deliberate exception: `/llms-full.txt` reads the
backend toggle with `no-store`, so disabling/enabling the file is immediate
after the backend write. Task 7's admin guide should quote these windows verbatim.

---

## 4. Public wiring contract (what consumes what)

- `frontend/src/lib/seo.ts` → `getPageSeo({pageKey, fallbackPath, ...})` merges
  `/settings/site` + `/seo/pages/{key}` and returns Next.js `Metadata` +
  parsed `customSchema`. Consumed by the courses, blog, career, notice,
  micro-courses, about-us, contact-us layouts and the home page.
  - `canonical_path` → `alternates.canonical` (normalized, absolute).
  - `robots_index`/`robots_follow` → `metadata.robots` (fallback: site default).
  - `schema_json` + `schema_enabled` → `customSchema` rendered via `<JsonLd/>`
    (one `<script type="application/ld+json">` per object; invalid JSON never
    breaks the page — parse returns null).
- `/llms-full.txt` route returns 404 when `enabled=false` and observes the toggle immediately.
- `/sitemap.xml` respects `include_in_sitemap=false` or `robots_index=false` for static page keys, and `show_in_sitemap=false` for CMS pages.
- `frontend/src/middleware.ts` enforces active redirects (60s refresh) and canonicalizes `www.iinmedu.com` to the apex with a 301 before any route exemptions.

## 5. Migration & rollback

- Migration: `backend/migrations/versions/20261208_0710_seoctrl000001_seo_control_plane_v2.py`
  (revision `seoctrl000001`, down_revision `n3o4p5q6r7s8`).
- Additive only (nullable columns); idempotent; no data modified.
- Backup before production: `pg_dump` per `.devin/rules/migration-rules.md`.
- `downgrade()` is intentionally a no-op because dropping these columns could
  destroy admin-managed SEO data; rollback is code roll-forward or verified
  backup restore, never column drops on production.
- Deploy order: backend migration → backend deploy → frontend deploy
  (cache invalidation happens automatically on first admin save).
