/**
 * The retitle client protocol as a `reader`: look up, generate, health. Every function
 * takes the `fetch` to use, never throws, and answers with a value. The server's answer is
 * untrusted: shapes and lengths are checked here, and nothing it says is passed on as it is.
 */
import type { Limits } from "./limits.ts";
import { sanitizeTitle } from "./sanitize.ts";

export type Fetch = typeof fetch;

export interface Server {
  /** `https://host` or `http://localhost:port`, from `normaliseServerUrl`. */
  origin: string;
  /** Empty: send no Authorization header. */
  token: string;
}

/** Why a request did not give an answer about the video. Texts hold no id and no token. */
export type Fail =
  | { kind: "unauthorized" }
  /** Stop every request for `retryAfter` seconds. */
  | { kind: "backoff"; retryAfter: number; error: string }
  /** This one request got nothing useful; nothing else is held back. */
  | { kind: "refused"; retryIn: number; error: string };

export type LookupEntry =
  | { kind: "title"; title: string }
  /** `retryAfter` is the server's absolute Unix time, when it gave a usable one. */
  | { kind: "none"; retryAfter: number | undefined };

export type LookupResult =
  { ok: true; entries: Map<string, LookupEntry> } | { ok: false; fail: Fail };

export type GenerateOutcome =
  | { status: "ok"; title: string }
  | { status: "none" | "need" | "pending"; retryAfter: number | undefined };

export type GenerateResult = { ok: true; outcome: GenerateOutcome } | { ok: false; fail: Fail };

export type HealthResult =
  | { type: "ok"; promptVersion: number | null }
  | { type: "network"; timedOut: boolean }
  | { type: "not_retitle" };

export type HttpResult =
  | { type: "response"; status: number; retryAfter: string | null; json: unknown }
  | { type: "network"; timedOut: boolean };

const ENTRY_KEY = /^[0-9a-f]{32}$/;

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * The `Retry-After` header as seconds from now: a number of seconds or an HTTP date.
 * Missing, unreadable or a date in the past is `limits.defaultBackoff`; anything else is held to 1 second to
 * `limits.maxBackoff`.
 */
export function parseRetryAfter(header: string | null, nowMs: number, limits: Limits): number {
  const text = header?.trim() ?? "";
  let seconds = Number.NaN;
  if (/^\d{1,9}$/.test(text)) {
    seconds = Number(text);
  } else if (/^[A-Za-z]{3}, /.test(text)) {
    // An HTTP date such as "Wed, 21 Oct 2026 07:28:00 GMT". One in the past is not trusted.
    const date = Date.parse(text);
    if (!Number.isNaN(date) && date > nowMs) seconds = Math.ceil((date - nowMs) / 1000);
  }
  if (Number.isNaN(seconds)) return limits.defaultBackoff;
  return Math.min(Math.max(seconds, 1), limits.maxBackoff);
}

async function http(
  doFetch: Fetch,
  url: string,
  server: Server,
  options: { method: "GET" | "POST"; body?: string; timeoutMs: number; maxChars: number },
): Promise<HttpResult> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs);
  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (server.token !== "") headers.Authorization = `Bearer ${server.token}`;
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    const response = await doFetch(url, {
      method: options.method,
      headers,
      body: options.body,
      mode: "cors",
      credentials: "omit",
      // The token must never follow a redirect to another origin: a redirect is an error.
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    const text = await response.text();
    let json: unknown;
    if (text.length <= options.maxChars) {
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
    }
    return {
      type: "response",
      status: response.status,
      retryAfter: response.headers.get("Retry-After"),
      json,
    };
  } catch {
    return { type: "network", timedOut };
  } finally {
    clearTimeout(timer);
  }
}

function networkFail(timedOut: boolean, limits: Limits): Fail {
  return {
    kind: "backoff",
    retryAfter: limits.defaultBackoff,
    error: timedOut ? "The server did not answer in time." : "Could not reach the server.",
  };
}

const NOT_UNDERSTOOD = "The server sent an answer this extension does not understand.";

/** What a status that carries no answer means. 2xx the caller handles itself. */
function failFromStatus(
  status: number,
  retryAfter: string | null,
  nowMs: number,
  limits: Limits,
): Fail {
  if (status === 401) return { kind: "unauthorized" };
  if (status === 429) {
    return {
      kind: "backoff",
      retryAfter: parseRetryAfter(retryAfter, nowMs, limits),
      error: "The server is limiting requests.",
    };
  }
  if (status >= 500) {
    return {
      kind: "backoff",
      retryAfter: parseRetryAfter(retryAfter, nowMs, limits),
      error:
        status === 503
          ? "The server is paused or busy."
          : `The server had an error (status ${status}).`,
    };
  }
  if (status === 400) {
    return {
      kind: "refused",
      retryIn: limits.far,
      error: "The server refused the request as malformed.",
    };
  }
  if (status === 403 || status === 413) {
    return {
      kind: "refused",
      retryIn: limits.badRequestRetry,
      error: `The server refused the request (status ${status}).`,
    };
  }
  return {
    kind: "refused",
    retryIn: limits.refusedRetry,
    error: `The server answered with status ${status}.`,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** `GET /v1/titles/{prefix}`. */
export async function lookup(
  doFetch: Fetch,
  server: Server,
  prefix: string,
  nowMs: number,
  limits: Limits,
): Promise<LookupResult> {
  const result = await http(doFetch, `${server.origin}/v1/titles/${prefix}`, server, {
    method: "GET",
    timeoutMs: limits.lookupTimeoutMs,
    maxChars: limits.maxBodyChars,
  });
  if (result.type === "network") return { ok: false, fail: networkFail(result.timedOut, limits) };
  if (result.status !== 200) {
    return { ok: false, fail: failFromStatus(result.status, result.retryAfter, nowMs, limits) };
  }
  const body = asRecord(result.json);
  const entries = asRecord(body?.entries);
  if (body === null || body.v !== 1 || entries === null) {
    return {
      ok: false,
      fail: { kind: "backoff", retryAfter: limits.defaultBackoff, error: NOT_UNDERSTOOD },
    };
  }
  const parsed = new Map<string, LookupEntry>();
  let seen = 0;
  for (const key of Object.keys(entries)) {
    if (++seen > limits.maxBucketEntries) break;
    if (!ENTRY_KEY.test(key)) continue;
    const raw = asRecord(entries[key]);
    if (raw === null) continue;
    if ("title" in raw) {
      const title = sanitizeTitle(raw.title);
      if (title !== null) parsed.set(key, { kind: "title", title });
    } else if (raw.none === true) {
      parsed.set(key, {
        kind: "none",
        retryAfter: isNumber(raw.retryAfter) ? raw.retryAfter : undefined,
      });
    }
  }
  return { ok: true, entries: parsed };
}

/** `POST /v1/titles` with just the video id: a reader never supplies anything. */
export async function generate(
  doFetch: Fetch,
  server: Server,
  videoId: string,
  nowMs: number,
  limits: Limits,
): Promise<GenerateResult> {
  const result = await http(doFetch, `${server.origin}/v1/titles`, server, {
    method: "POST",
    body: JSON.stringify({ videoId }),
    timeoutMs: limits.generateTimeoutMs,
    maxChars: limits.maxBodyChars,
  });
  if (result.type === "network") return { ok: false, fail: networkFail(result.timedOut, limits) };
  if (result.status !== 200 && result.status !== 202) {
    return { ok: false, fail: failFromStatus(result.status, result.retryAfter, nowMs, limits) };
  }
  const body = asRecord(result.json);
  const status = body?.status;
  const retryAfter = isNumber(body?.retryAfter) ? body.retryAfter : undefined;
  if (body === null) {
    return {
      ok: false,
      fail: { kind: "backoff", retryAfter: limits.defaultBackoff, error: NOT_UNDERSTOOD },
    };
  }
  if (status === "ok") {
    const title = sanitizeTitle(body.title);
    if (title === null) {
      return {
        ok: false,
        fail: {
          kind: "refused",
          retryIn: limits.refusedRetry,
          error: "The server sent a title this extension will not show.",
        },
      };
    }
    return { ok: true, outcome: { status: "ok", title } };
  }
  if (status === "none" || status === "need" || status === "pending") {
    return { ok: true, outcome: { status, retryAfter } };
  }
  if (result.status === 202 && status === undefined) {
    return { ok: true, outcome: { status: "pending", retryAfter } };
  }
  return {
    ok: false,
    fail: { kind: "backoff", retryAfter: limits.defaultBackoff, error: NOT_UNDERSTOOD },
  };
}

/** `GET /healthz`: no token is sent. */
export async function health(
  doFetch: Fetch,
  origin: string,
  limits: Limits,
): Promise<HealthResult> {
  const result = await http(
    doFetch,
    `${origin}/healthz`,
    { origin, token: "" },
    {
      method: "GET",
      timeoutMs: limits.healthTimeoutMs,
      maxChars: limits.maxBodyChars,
    },
  );
  if (result.type === "network") return result;
  const body = asRecord(result.json);
  if (
    result.status !== 200 ||
    body === null ||
    body.ok !== true ||
    typeof body.version !== "string"
  ) {
    return { type: "not_retitle" };
  }
  return { type: "ok", promptVersion: isNumber(body.promptVersion) ? body.promptVersion : null };
}

/** The look up the options page uses to check a token: only the status is read. */
export async function probeLookup(
  doFetch: Fetch,
  server: Server,
  limits: Limits,
): Promise<{ type: "network"; timedOut: boolean } | { type: "response"; status: number }> {
  const result = await http(doFetch, `${server.origin}/v1/titles/0000`, server, {
    method: "GET",
    timeoutMs: limits.lookupTimeoutMs,
    maxChars: 0,
  });
  return result.type === "network" ? result : { type: "response", status: result.status };
}
