import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A stand-in for a retitle server, speaking the client protocol (`docs/protocol.md` in
 * pmaxhogan/retitle) on this computer only. Tests say what it holds for each video and
 * read back what the extension asked for.
 */
export type Held =
  /** Stored already: the look up returns it. */
  | { kind: "title"; title: string }
  /** Stored as "no title" (for example: a community title exists). */
  | { kind: "none" }
  /** Not stored: the look up has no entry and a generate request writes this title. */
  | { kind: "generate"; title: string }
  /** Not stored: a generate request answers that there is no title. */
  | { kind: "generate-none"; reason: string };

export interface Seen {
  /** Every look up, by prefix. */
  lookups: string[];
  /** Every generate request, by video id. */
  generates: string[];
  /** Requests that came without the expected token. */
  refused: number;
  /** Requests answered with the status given to `failWith`. */
  failed: number;
}

export interface MockServer {
  /** For the options page: `http://127.0.0.1:<port>`. */
  origin: string;
  token: string;
  hold(videoId: string, held: Held): void;
  seen: Seen;
  /**
   * Answer with this status (and `Retry-After: 120`) until set back to null: every request,
   * or with `"generate"` only the requests that ask for a new title.
   */
  failWith(status: number | null, only?: "generate"): void;
  close(): Promise<void>;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-expose-headers": "Retry-After",
};

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function send(
  res: ServerResponse,
  status: number,
  body: unknown,
  extra: Record<string, string> = {},
): void {
  res.writeHead(status, { "content-type": "application/json", ...CORS, ...extra });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    return null;
  }
}

export async function startMockServer(token = "e2e-token"): Promise<MockServer> {
  const held = new Map<string, Held>();
  const seen: Seen = { lookups: [], generates: [], refused: 0, failed: 0 };
  let failing: { status: number; only: "generate" | undefined } | null = null;
  const later = (): number => Math.floor(Date.now() / 1000) + 3600;

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "Authorization, Content-Type",
          "access-control-max-age": "86400",
        });
        res.end();
        return;
      }
      if (url.pathname === "/healthz") {
        send(res, 200, { ok: true, version: "e2e", promptVersion: 5 });
        return;
      }
      if (req.headers.authorization !== `Bearer ${token}`) {
        seen.refused++;
        send(res, 401, { error: "unauthorized" });
        return;
      }
      if (failing !== null && (failing.only === undefined || req.method === "POST")) {
        seen.failed++;
        send(
          res,
          failing.status,
          { error: failing.status === 429 ? "rate_limited" : "paused" },
          { "retry-after": "120" },
        );
        return;
      }

      const lookup = /^\/v1\/titles\/([0-9a-f]{4})$/.exec(url.pathname);
      if (req.method === "GET" && lookup) {
        const prefix = lookup[1] ?? "";
        seen.lookups.push(prefix);
        const entries: Record<string, unknown> = {};
        for (const [videoId, value] of held) {
          const hash = sha256Hex(videoId);
          if (!hash.startsWith(prefix)) continue;
          if (value.kind === "title") entries[hash.slice(0, 32)] = { title: value.title };
          if (value.kind === "none")
            entries[hash.slice(0, 32)] = { none: true, retryAfter: later() };
        }
        send(res, 200, { v: 1, entries });
        return;
      }

      if (req.method === "POST" && url.pathname === "/v1/titles") {
        const body = await readJson(req);
        const videoId =
          typeof body === "object" && body !== null
            ? (body as { videoId?: unknown }).videoId
            : undefined;
        if (typeof videoId !== "string" || !/^[\w-]{11}$/.test(videoId)) {
          send(res, 400, { error: "bad_video_id" });
          return;
        }
        seen.generates.push(videoId);
        const value = held.get(videoId);
        if (value?.kind === "generate") {
          held.set(videoId, { kind: "title", title: value.title });
          send(res, 200, { status: "ok", title: value.title });
        } else if (value?.kind === "title") {
          send(res, 200, { status: "ok", title: value.title });
        } else {
          const reason = value?.kind === "generate-none" ? value.reason : "no_transcript";
          held.set(videoId, { kind: "none" });
          send(res, 200, { status: "none", reason, retryAfter: later() });
        }
        return;
      }

      send(res, 404, { error: "not_found" });
    })();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    origin: `http://127.0.0.1:${port}`,
    token,
    hold: (videoId, value) => void held.set(videoId, value),
    seen,
    failWith: (status, only) => {
      failing = status === null ? null : { status, only };
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
