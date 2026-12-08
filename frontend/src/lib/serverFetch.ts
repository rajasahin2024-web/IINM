/**
 * serverFetch — Server Component-only fetch helper with DB-down detection.
 *
 * - Uses Next.js fetch caching (ISR) with configurable revalidation.
 * - Returns a sentinel `{ __dbDown: true }` when the API returns 503 or is
 *   unreachable, so callers can redirect to /maintenance.
 * - Returns `null` for non-503 failures (e.g. 404, parse error) so callers
 *   can fall back to empty state without triggering a maintenance redirect.
 *
 * IMPORTANT: Only call this from Server Components or `generateMetadata`.
 * It relies on the server-side `fetch` extension (next: { revalidate }).
 */

import { API_BASE_URL } from "./config";

export interface DbDownSentinel {
  __dbDown: true;
}

export function isDbDown(value: unknown): value is DbDownSentinel {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Record<string, unknown>).__dbDown === true
  );
}

/**
 * Fetch JSON from the backend API on the server side.
 *
 * @param path     API path starting with `/` (e.g. `/settings/site`)
 * @param revalidate  ISR cache duration in seconds (default 300 = 5 min); pass 0 for no-store
 * @returns Parsed JSON, `null` on non-503 failure, or `{ __dbDown: true }` on 503/network error.
 */
export async function serverFetch(
  path: string,
  revalidateSeconds = 300
): Promise<any | null | DbDownSentinel> {
  try {
    const url = `${API_BASE_URL}${path}`;
    const init: RequestInit & { next?: { revalidate: number } } = revalidateSeconds > 0
      ? { next: { revalidate: revalidateSeconds } }
      : { cache: "no-store" };
    const res = await fetch(url, init);

    if (res.status === 503) {
      return { __dbDown: true };
    }

    if (!res.ok) {
      return null;
    }

    try {
      return await res.json();
    } catch {
      // 200 with an empty/invalid body — treat as "no data", not a crash.
      // Some public endpoints (e.g. leadership/public, about/core-values)
      // reply 200 with an empty body when no rows exist.
      return null;
    }
  } catch {
    // Network error — backend unreachable or timed out
    return { __dbDown: true };
  }
}

/**
 * Fetch multiple API endpoints in parallel.
 * Returns a map of path → result (same semantics as serverFetch per entry).
 * If ANY endpoint returns __dbDown, the entire result is marked as DB-down
 * for convenience — check with `isDbDown` on the returned object.
 */
export async function serverFetchAll(
  paths: string[],
  revalidateSeconds = 300
): Promise<Record<string, any | null> | DbDownSentinel> {
  const entries = await Promise.all(
    paths.map(async (path) => [path, await serverFetch(path, revalidateSeconds)] as const)
  );

  const result: Record<string, any | null> = {};
  for (const [path, value] of entries) {
    if (isDbDown(value)) {
      return { __dbDown: true };
    }
    result[path] = value;
  }
  return result;
}
