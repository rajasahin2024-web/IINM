/**
 * Central Schema.org / JSON-LD builders — single source of truth for the
 * organization entity and shared schema shapes emitted across the site.
 *
 * Rules (IIN-190 Task 3):
 * - Only admin-controlled verified fields are emitted; unknown fields are
 *   omitted, never guessed (no fabricated addresses, phones, or ratings).
 * - Unverified trust claims (`aggregateRating`, `review`) are stripped from
 *   any admin override until a verified review feed exists.
 * - Every template builds its Organization/EducationalOrganization data from
 *   here so entity identity is consistent sitewide.
 */

export interface SiteIdentityInput {
  site_name?: string | null;
  logo_url?: string | null;
  meta_description?: string | null;
}

export interface OrgContactInput {
  phone1?: string | null;
  phone2?: string | null;
  email1?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  pin_code?: string | null;
  country?: string | null;
  map_lat?: string | null;
  map_lng?: string | null;
  facebook_url?: string | null;
  instagram_url?: string | null;
  linkedin_url?: string | null;
  youtube_url?: string | null;
  twitter_url?: string | null;
}

/**
 * Structured organization identity fields (Task 2 control-plane contract,
 * exposed by GET /api/seo/site). When set, these win over the contact-page
 * fallbacks — they are the admin-curated entity fields.
 */
export interface OrgIdentityFields {
  org_legal_name?: string | null;
  org_alternate_name?: string | null;
  org_type?: string | null;
  org_phone?: string | null;
  org_email?: string | null;
  org_address_line1?: string | null;
  org_address_line2?: string | null;
  org_city?: string | null;
  org_state?: string | null;
  org_country?: string | null;
  org_postal_code?: string | null;
  org_latitude?: number | null;
  org_longitude?: number | null;
  org_same_as?: string | null; // JSON array of profile/social URLs
  org_founder_name?: string | null;
  org_founding_date?: string | null;
  [key: string]: unknown;
}

export interface OrganizationBuilderInput {
  baseUrl: string;
  site?: SiteIdentityInput | null;
  contact?: OrgContactInput | null;
  /** Structured org identity fields from the SEO control plane (Task 2). */
  orgIdentity?: OrgIdentityFields | null;
  /** Raw admin override JSON string (SiteSettings.organization_schema). */
  overrideJson?: string | null;
  /** "@type" for the entity (default EducationalOrganization). */
  entityType?: string;
}

/** Keys that must never be published without a verified data source. */
const BLOCKED_TRUST_KEYS = new Set(["aggregateRating", "review"]);

/** Recursively drop unverified trust-claim keys from a schema object. */
export function stripBlockedTrustKeys<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (BLOCKED_TRUST_KEYS.has(k)) continue;
    out[k] =
      v && typeof v === "object" && !Array.isArray(v)
        ? stripBlockedTrustKeys(v as Record<string, unknown>)
        : v;
  }
  return out as T;
}

/** Resolve a possibly-relative asset URL against the canonical base URL. */
export function absoluteUrl(
  url: string | null | undefined,
  baseUrl: string
): string | undefined {
  if (!url) return undefined;
  if (/^https?:\/\//i.test(url)) return url;
  return `${baseUrl.replace(/\/$/, "")}${url.startsWith("/") ? "" : "/"}${url}`;
}

function cleanText(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t || undefined;
}

/** First non-empty string among the candidates. */
function firstText(...candidates: unknown[]): string | undefined {
  for (const c of candidates) {
    const t = cleanText(c);
    if (t) return t;
  }
  return undefined;
}

/** Parse the org_same_as JSON array into a clean URL list. */
function parseSameAs(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((u) => cleanText(u))
      .filter((u): u is string => !!u && /^https?:\/\//i.test(u));
  } catch {
    return [];
  }
}

/** Deep-merge override over base; override wins for keys it provides. */
function deepMerge(
  base: Record<string, unknown>,
  override: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(override)) {
    if (v === null || v === undefined) continue; // override never nulls base fields
    const b = out[k];
    if (
      v && typeof v === "object" && !Array.isArray(v) &&
      b && typeof b === "object" && !Array.isArray(b)
    ) {
      out[k] = deepMerge(b as Record<string, unknown>, v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Parse an admin-provided JSON-LD override safely.
 * Returns null when unset/invalid/not an object; strips unverified trust claims.
 */
export function parseSchemaOverride(
  json: string | null | undefined
): Record<string, unknown> | null {
  if (!json || !json.trim()) return null;
  try {
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return stripBlockedTrustKeys(parsed as Record<string, unknown>);
  } catch {
    return null;
  }
}

/**
 * Organization entity WITHOUT "@context" — for nesting inside
 * AboutPage/ContactPage `mainEntity`. Emits only verified fields: structured
 * org identity (Task 2 control plane) wins, contact-page settings are the
 * fallback, and anything unknown is omitted — never guessed.
 */
export function buildOrganizationEntity(
  input: OrganizationBuilderInput
): Record<string, unknown> {
  const { baseUrl, site, contact, orgIdentity } = input;
  const base = baseUrl.replace(/\/$/, "");
  const org: Record<string, unknown> = {
    // Admin-selectable entity type (Organization | EducationalOrganization).
    "@type":
      cleanText(orgIdentity?.org_type) === "Organization"
        ? "Organization"
        : input.entityType || "EducationalOrganization",
    name: cleanText(site?.site_name) || "IINM",
    url: base,
  };
  const legalName = cleanText(orgIdentity?.org_legal_name);
  if (legalName) org.legalName = legalName;
  const alternateName = cleanText(orgIdentity?.org_alternate_name);
  if (alternateName) org.alternateName = alternateName;
  const description = cleanText(site?.meta_description);
  if (description) org.description = description;
  const logo = absoluteUrl(site?.logo_url, base);
  if (logo) org.logo = { "@type": "ImageObject", url: logo };

  const phone = firstText(orgIdentity?.org_phone, contact?.phone1);
  const email = firstText(orgIdentity?.org_email, contact?.email1);

  // Postal address: structured org fields first, contact settings per-field.
  const street = [
    firstText(orgIdentity?.org_address_line1, contact?.address_line1),
    firstText(orgIdentity?.org_address_line2, contact?.address_line2),
  ]
    .filter(Boolean)
    .join(", ");
  const locality = firstText(orgIdentity?.org_city, contact?.city);
  const region = firstText(orgIdentity?.org_state, contact?.state);
  const postalCode = firstText(orgIdentity?.org_postal_code, contact?.pin_code);
  const country = firstText(orgIdentity?.org_country, contact?.country);
  const address: Record<string, unknown> = { "@type": "PostalAddress" };
  if (street) address.streetAddress = street;
  if (locality) address.addressLocality = locality;
  if (region) address.addressRegion = region;
  if (postalCode) address.postalCode = postalCode;
  if (country) address.addressCountry = country;
  if (Object.keys(address).length > 1) org.address = address;

  if (phone) org.telephone = phone;
  if (email) org.email = email;

  // Geo coordinates: structured numbers first, contact map strings as fallback.
  const latRaw = orgIdentity?.org_latitude ?? Number(contact?.map_lat);
  const lngRaw = orgIdentity?.org_longitude ?? Number(contact?.map_lng);
  const geo: Record<string, unknown> = { "@type": "GeoCoordinates" };
  if (latRaw != null && Number.isFinite(latRaw)) geo.latitude = latRaw;
  if (lngRaw != null && Number.isFinite(lngRaw)) geo.longitude = lngRaw;
  if (Object.keys(geo).length > 1) org.geo = geo;

  // sameAs: admin-curated social profiles win; contact social URLs are the
  // fallback. Never emit hardcoded/unverified profile URLs.
  const sameAs = parseSameAs(orgIdentity?.org_same_as);
  if (!sameAs.length && contact) {
    for (const u of [
      contact.facebook_url,
      contact.instagram_url,
      contact.linkedin_url,
      contact.youtube_url,
      contact.twitter_url,
    ]) {
      const t = cleanText(u);
      if (t) sameAs.push(t);
    }
  }
  if (sameAs.length) org.sameAs = sameAs;

  if (phone || email) {
    const contactPoint: Record<string, unknown> = {
      "@type": "ContactPoint",
      contactType: "customer service",
      url: `${base}/contact-us`,
    };
    if (phone) contactPoint.telephone = phone;
    if (email) contactPoint.email = email;
    org.contactPoint = contactPoint;
  }

  const founder = cleanText(orgIdentity?.org_founder_name);
  if (founder) org.founder = { "@type": "Person", name: founder };
  const foundingDate = cleanText(orgIdentity?.org_founding_date);
  if (foundingDate) org.foundingDate = foundingDate;

  const override = parseSchemaOverride(input.overrideJson);
  if (override) {
    // Admin override wins field-by-field; blocked trust keys already stripped.
    return deepMerge(org, override);
  }
  return org;
}

/** Full JSON-LD object (with @context) for the sitewide organization entity. */
export function buildOrganizationSchema(
  input: OrganizationBuilderInput
): Record<string, unknown> {
  return { "@context": "https://schema.org", ...buildOrganizationEntity(input) };
}

/**
 * WebSite schema with a SearchAction that matches the real /courses?search=
 * behavior (the courses page reads the `search` query param).
 */
export function buildWebSiteSchema(
  baseUrl: string,
  siteName?: string | null
): Record<string, unknown> {
  const base = baseUrl.replace(/\/$/, "");
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: cleanText(siteName) || "IINM",
    url: base,
    potentialAction: {
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: `${base}/courses?search={search_term_string}`,
      },
      "query-input": "required name=search_term_string",
    },
  };
}

export interface BreadcrumbEntry {
  name: string;
  url?: string;
}

export function buildBreadcrumbSchema(
  entries: BreadcrumbEntry[]
): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: entries.map((e, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: e.name,
      ...(e.url ? { item: e.url } : {}),
    })),
  };
}

export interface FaqEntry {
  question?: string | null;
  answer?: string | null;
  q?: string | null;
  a?: string | null;
}

/**
 * FAQPage schema — returns null when there is no visible FAQ content, so the
 * schema is only emitted where matching content exists on the page.
 */
export function buildFaqSchema(
  entries: FaqEntry[] | null | undefined
): Record<string, unknown> | null {
  const clean = (entries || [])
    .map((f) => ({ q: cleanText(f.question ?? f.q), a: cleanText(f.answer ?? f.a) }))
    .filter((f): f is { q: string; a: string } => !!(f.q && f.a));
  if (!clean.length) return null;
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: clean.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };
}

export interface ItemListEntry {
  name: string;
  url: string;
}

/** ItemList for catalog/listing pages. Returns null when the list is empty. */
export function buildItemListSchema(
  listName: string,
  entries: ItemListEntry[],
  extra: Record<string, unknown> = {}
): Record<string, unknown> | null {
  if (!entries.length) return null;
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: listName,
    ...extra,
    itemListElement: entries.map((e, i) => ({
      "@type": "ListItem",
      position: i + 1,
      url: e.url,
      name: e.name,
    })),
  };
}

/** Strip HTML tags and collapse whitespace (for teaches / word counts). */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return "";
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&/gi, "&")
    .replace(/</gi, "<")
    .replace(/>/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

export function countWords(text: string | null | undefined): number {
  if (!text) return 0;
  return text.split(/\s+/).filter(Boolean).length;
}

/** Map internal job_type values to schema.org EmploymentType. */
export function employmentType(jobType: string | null | undefined): string | undefined {
  const map: Record<string, string> = {
    full_time: "FULL_TIME",
    part_time: "PART_TIME",
    contract: "CONTRACTOR",
    internship: "INTERN",
    temporary: "TEMPORARY",
  };
  const t = (jobType || "").trim().toLowerCase();
  return map[t];
}
