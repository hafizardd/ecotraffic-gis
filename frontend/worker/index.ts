/**
 * Edge cache for the dashboard's read-only API, in front of the static assets.
 *
 * The Workers Cache API ignores `stale-while-revalidate`, so this Worker keeps
 * its own deadlines. Both come from the backend's Cache-Control header and count
 * from when the backend was asked, so no copy outlives the backend's window,
 * neither here nor in the browser that received it.
 */

export interface Env {
  API_ORIGIN: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
}
interface Context {
  waitUntil(promise: Promise<unknown>): void;
}
type EdgeState = "HIT" | "STALE" | "MISS" | "REVALIDATED";

const CACHE_NAME = "dashboard-api";
const FRESH_UNTIL = "x-fresh-until";
const STALE_UNTIL = "x-stale-until";
// The rest describes one exchange with the Space (CORS, cookies, request IDs).
const KEPT_HEADERS = ["content-type", "etag", "cache-control", "retry-after"];

/** Mirrors `is_cacheable_path` in backend/app/core/cache.py. */
export function isCacheablePath(path: string): boolean {
  return (
    path === "/api/cameras" ||
    /^\/api\/cameras\/[^/]*(\/emissions)?$/.test(path) ||
    path.startsWith("/api/emissions/") ||
    path.startsWith("/api/segments/") ||
    (path.startsWith("/api/analytics/emissions/") && !path.endsWith("/export"))
  );
}

function seconds(cacheControl: string, directive: string): number {
  const match = new RegExp(`(?:^|[\\s,])${directive}=(\\d+)`).exec(
    cacheControl,
  );
  return match ? Number(match[1]) : 0;
}

/** True for `fetch(cache: "no-cache")`, which browsers send as `max-age=0`. */
function wantsRevalidation(request: Request): boolean {
  const directives = (request.headers.get("cache-control") ?? "").toLowerCase();
  return directives
    .split(",")
    .some((item) => ["no-cache", "max-age=0"].includes(item.trim()));
}

function etagMatches(request: Request, etag: string | null): boolean {
  const opaque = etag?.replace(/^W\//, "");
  return (request.headers.get("if-none-match") ?? "")
    .split(",")
    .map((item) => item.trim().replace(/^W\//, ""))
    .some((item) => item !== "" && (item === "*" || item === opaque));
}

function reply(
  request: Request,
  response: Response,
  body: BodyInit | null,
  state: EdgeState,
): Response {
  const headers = new Headers(response.headers);
  headers.set("x-edge-cache", state);
  if (response.ok && etagMatches(request, headers.get("etag"))) {
    headers.delete("content-type");
    return new Response(null, { status: 304, headers });
  }
  return new Response(body, { status: response.status, headers });
}

function replyFromCache(request: Request, cached: Response): Response | null {
  const now = Date.now();
  const freshFor = Number(cached.headers.get(FRESH_UNTIL)) - now;
  const staleFor = Number(cached.headers.get(STALE_UNTIL)) - now;
  if (!(staleFor > 0)) {
    return null;
  }
  const headers = new Headers();
  for (const name of ["content-type", "etag"]) {
    const value = cached.headers.get(name);
    if (value) {
      headers.set(name, value);
    }
  }
  const maxAge = Math.max(0, Math.floor(freshFor / 1000));
  const staleSeconds = Math.floor(staleFor / 1000) - maxAge;
  headers.set(
    "cache-control",
    maxAge > 0
      ? `public, max-age=${maxAge}, stale-while-revalidate=${staleSeconds}`
      : "no-cache",
  );
  return reply(
    request,
    new Response(null, { headers }),
    cached.body,
    freshFor > 0 ? "HIT" : "STALE",
  );
}

/** Ask the Space, and store the answer when the backend calls it fresh. */
async function fetchAndStore(
  key: string,
  env: Env,
  ctx: Context,
  revalidate: boolean,
): Promise<{ response: Response; body: ArrayBuffer; backendState: string }> {
  const { pathname, search } = new URL(key);
  const askedAt = Date.now();
  const upstream = await fetch(new URL(pathname + search, env.API_ORIGIN), {
    headers: {
      accept: "application/json",
      ...(revalidate ? { "cache-control": "no-cache" } : {}),
    },
  });
  // Reading it all first means a broken transfer is never stored.
  const body = await upstream.arrayBuffer();
  const headers = new Headers();
  for (const name of KEPT_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) {
      headers.set(name, value);
    }
  }
  const response = new Response(null, { status: upstream.status, headers });

  const cacheControl = headers.get("cache-control") ?? "";
  const maxAge = seconds(cacheControl, "max-age");
  // The backend marks stale copies `no-cache`: those have no max-age.
  if (
    upstream.status === 200 &&
    maxAge > 0 &&
    headers.get("content-type")?.startsWith("application/json")
  ) {
    const lifetime = maxAge + seconds(cacheControl, "stale-while-revalidate");
    const stored = new Headers(headers);
    stored.set("cache-control", `public, max-age=${lifetime}`);
    stored.set(FRESH_UNTIL, String(askedAt + maxAge * 1000));
    stored.set(STALE_UNTIL, String(askedAt + lifetime * 1000));
    ctx.waitUntil(
      caches
        .open(CACHE_NAME)
        .then((cache) =>
          cache.put(key, new Response(body, { headers: stored })),
        )
        .catch((error) => console.warn("edge_cache_put_failed", error)),
    );
  }
  return {
    response,
    body,
    backendState: upstream.headers.get("x-cache") ?? "",
  };
}

function refreshInBackground(key: string, env: Env, ctx: Context) {
  // Without `no-cache` the backend may answer with its own stale copy, which
  // must not be stored. It also merges concurrent refreshes of one URL.
  ctx.waitUntil(
    fetchAndStore(key, env, ctx, true).catch((error) =>
      console.warn("edge_cache_refresh_failed", error),
    ),
  );
}

async function readCache(key: string): Promise<Response | undefined> {
  try {
    const cache = await caches.open(CACHE_NAME);
    return await cache.match(key);
  } catch (error) {
    console.warn("edge_cache_match_failed", error);
    return undefined;
  }
}

async function serveDashboardRead(
  request: Request,
  url: URL,
  env: Env,
  ctx: Context,
): Promise<Response> {
  url.searchParams.sort();
  const key = url.toString();
  const revalidate = wantsRevalidation(request);
  if (!revalidate) {
    const cached = await readCache(key);
    const hit = cached && replyFromCache(request, cached);
    if (hit) {
      if (hit.headers.get("x-edge-cache") === "STALE") {
        refreshInBackground(key, env, ctx);
      }
      return hit;
    }
  }
  try {
    const { response, body, backendState } = await fetchAndStore(
      key,
      env,
      ctx,
      revalidate,
    );
    if (backendState === "STALE") {
      refreshInBackground(key, env, ctx);
    }
    return reply(request, response, body, revalidate ? "REVALIDATED" : "MISS");
  } catch (error) {
    console.warn("edge_cache_origin_failed", error);
    // No x-edge-cache header, so the frontend asks the Space itself.
    return Response.json({ detail: "Backend unreachable" }, { status: 502 });
  }
}

const worker = {
  async fetch(request: Request, env: Env, ctx: Context): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && isCacheablePath(url.pathname)) {
      return serveDashboardRead(request, url, env, ctx);
    }
    return env.ASSETS.fetch(request);
  },
};

export default worker;
