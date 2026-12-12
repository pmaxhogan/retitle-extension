import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS, type Limits } from "../../../src/background/limits.ts";
import {
  generate,
  health,
  lookup,
  parseRetryAfter,
  probeLookup,
  type Server,
} from "../../../src/background/protocol.ts";
import { MAX_TITLE_LENGTH } from "../../../src/background/sanitize.ts";
import { createFetch, reply, SERVER, TOKEN, type Handler } from "./helpers.ts";

const NOW = 1_800_000_000_000;
const server: Server = { origin: SERVER, token: TOKEN };
const KEY_A = "a".repeat(32);
const KEY_B = "b".repeat(32);
const fast: Limits = {
  ...DEFAULT_LIMITS,
  lookupTimeoutMs: 30,
  generateTimeoutMs: 30,
  healthTimeoutMs: 30,
};

function run<T>(
  handler: Handler,
  use: (f: typeof fetch, calls: ReturnType<typeof createFetch>["calls"]) => Promise<T>,
) {
  const net = createFetch(handler);
  return use(net.fetch, net.calls);
}

describe("parseRetryAfter", () => {
  const p = (header: string | null) => parseRetryAfter(header, NOW, DEFAULT_LIMITS);

  it("reads seconds", () => {
    expect(p("120")).toBe(120);
    expect(p(" 7 ")).toBe(7);
  });

  it("holds seconds to 1 .. 3600", () => {
    expect(p("0")).toBe(1);
    expect(p("999999")).toBe(3600);
  });

  it("is 300 when absent or unreadable", () => {
    expect(p(null)).toBe(300);
    expect(p("")).toBe(300);
    expect(p("soon")).toBe(300);
    expect(p("-5")).toBe(300);
    expect(p("1.5")).toBe(300);
    expect(p("12345678901")).toBe(300);
  });

  it("reads an HTTP date, capped, and distrusts one in the past", () => {
    expect(p(new Date(NOW + 90_000).toUTCString())).toBe(90);
    expect(p(new Date(NOW + 10 * 3600_000).toUTCString())).toBe(3600);
    expect(p(new Date(NOW - 90_000).toUTCString())).toBe(300);
  });
});

describe("lookup", () => {
  it("asks GET /v1/titles/{prefix} with the token, as a plain CORS request", async () => {
    await run(
      () => reply({ v: 1, entries: {} }),
      async (f, calls) => {
        const result = await lookup(f, server, "ab12", NOW, DEFAULT_LIMITS);
        expect(result).toEqual({ ok: true, entries: new Map() });
        const call = calls[0]!;
        expect(call.url).toBe("https://retitle.example.org/v1/titles/ab12");
        expect(call.method).toBe("GET");
        expect(call.headers.Authorization).toBe(`Bearer ${TOKEN}`);
        expect(call.body).toBeUndefined();
        expect(call.init).toMatchObject({
          mode: "cors",
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
          referrerPolicy: "no-referrer",
        });
      },
    );
  });

  it("sends no Authorization header without a token", async () => {
    await run(
      () => reply({ v: 1, entries: {} }),
      async (f, calls) => {
        await lookup(f, { origin: SERVER, token: "" }, "ab12", NOW, DEFAULT_LIMITS);
        expect(calls[0]!.headers).not.toHaveProperty("Authorization");
      },
    );
  });

  it("reads titles and nones, and skips what is malformed", async () => {
    const body = {
      v: 1,
      entries: {
        [KEY_A]: { title: "  A plain title  " },
        [KEY_B]: { none: true, retryAfter: 1_900_000_000 },
        ["c".repeat(32)]: { none: true },
        ["d".repeat(32)]: { none: true, retryAfter: "soon" },
        ["e".repeat(32)]: { title: "" },
        ["f".repeat(32)]: { title: 7 },
        ["0".repeat(32)]: { none: false },
        ["1".repeat(32)]: "text",
        ["2".repeat(32)]: null,
        ["3".repeat(32)]: [],
        "not-a-key": { title: "wrong key" },
        ["A".repeat(32)]: { title: "upper case key" },
        ["4".repeat(31)]: { title: "short key" },
      },
    };
    await run(
      () => reply(body),
      async (f) => {
        const result = await lookup(f, server, "ab12", NOW, DEFAULT_LIMITS);
        expect(result).toEqual({
          ok: true,
          entries: new Map([
            [KEY_A, { kind: "title", title: "A plain title" }],
            [KEY_B, { kind: "none", retryAfter: 1_900_000_000 }],
            ["c".repeat(32), { kind: "none", retryAfter: undefined }],
            ["d".repeat(32), { kind: "none", retryAfter: undefined }],
          ]),
        });
      },
    );
  });

  it("reads at most maxBucketEntries entries", async () => {
    const entries: Record<string, unknown> = {};
    for (let i = 0; i < 10; i++) entries[String(i).padStart(32, "0")] = { title: `t${i}` };
    await run(
      () => reply({ v: 1, entries }),
      async (f) => {
        const result = await lookup(f, server, "ab12", NOW, {
          ...DEFAULT_LIMITS,
          maxBucketEntries: 3,
        });
        expect(result.ok && result.entries.size).toBe(3);
      },
    );
  });

  it("treats anything but the documented shape as a failure that stops requests", async () => {
    const bodies: unknown[] = [
      "not json",
      "[]",
      "null",
      { v: 2, entries: {} },
      { entries: {} },
      { v: 1 },
      { v: 1, entries: [] },
      { v: 1, entries: "x" },
    ];
    for (const body of bodies) {
      await run(
        () => reply(body),
        async (f) => {
          const result = await lookup(f, server, "ab12", NOW, DEFAULT_LIMITS);
          expect(result).toMatchObject({ ok: false, fail: { kind: "backoff", retryAfter: 300 } });
        },
      );
    }
  });

  it("treats a body over the size limit as unreadable", async () => {
    await run(
      () => reply({ v: 1, entries: {} }),
      async (f) => {
        const result = await lookup(f, server, "ab12", NOW, { ...DEFAULT_LIMITS, maxBodyChars: 5 });
        expect(result).toMatchObject({ ok: false, fail: { kind: "backoff" } });
      },
    );
  });

  it.each([
    [401, { kind: "unauthorized" }],
    [429, { kind: "backoff", retryAfter: 17 }],
    [503, { kind: "backoff", retryAfter: 17 }],
    [500, { kind: "backoff", retryAfter: 17 }],
    [502, { kind: "backoff", retryAfter: 17 }],
    [400, { kind: "refused", retryIn: DEFAULT_LIMITS.far }],
    [403, { kind: "refused", retryIn: DEFAULT_LIMITS.badRequestRetry }],
    [413, { kind: "refused", retryIn: DEFAULT_LIMITS.badRequestRetry }],
    [404, { kind: "refused", retryIn: DEFAULT_LIMITS.refusedRetry }],
    [418, { kind: "refused", retryIn: DEFAULT_LIMITS.refusedRetry }],
  ])("maps status %i", async (status, expected) => {
    await run(
      () => reply({ error: "x" }, status, { "Retry-After": "17" }),
      async (f) => {
        const result = await lookup(f, server, "ab12", NOW, DEFAULT_LIMITS);
        expect(result).toMatchObject({ ok: false, fail: expected });
      },
    );
  });

  it("uses 300 seconds for a 429 without Retry-After", async () => {
    await run(
      () => reply({ error: "rate_limited" }, 429),
      async (f) => {
        const result = await lookup(f, server, "ab12", NOW, DEFAULT_LIMITS);
        expect(result).toMatchObject({ ok: false, fail: { kind: "backoff", retryAfter: 300 } });
      },
    );
  });

  it("is a backoff on a network error and on a timeout", async () => {
    await run(
      () => {
        throw new TypeError("Failed to fetch");
      },
      async (f) => {
        const result = await lookup(f, server, "ab12", NOW, DEFAULT_LIMITS);
        expect(result).toMatchObject({
          ok: false,
          fail: { kind: "backoff", retryAfter: 300, error: "Could not reach the server." },
        });
      },
    );
    await run(
      () => new Promise<Response>(() => undefined),
      async (f) => {
        const result = await lookup(f, server, "ab12", NOW, fast);
        expect(result).toMatchObject({
          ok: false,
          fail: { kind: "backoff", retryAfter: 300, error: "The server did not answer in time." },
        });
      },
    );
  });

  it("never puts the token or a body in an error text", async () => {
    await run(
      () => reply(`oops ${TOKEN}`, 500),
      async (f) => {
        const result = await lookup(f, server, "ab12", NOW, DEFAULT_LIMITS);
        expect(JSON.stringify(result)).not.toContain(TOKEN);
      },
    );
  });
});

describe("generate", () => {
  const ask = (handler: Handler, limits: Limits = DEFAULT_LIMITS) =>
    run(handler, (f, calls) =>
      generate(f, server, "v0000000001", NOW, limits).then((r) => ({ r, calls })),
    );

  it("posts only the video id as JSON", async () => {
    const { calls } = await ask(() => reply({ status: "ok", title: "A title" }));
    const call = calls[0]!;
    expect(call.url).toBe("https://retitle.example.org/v1/titles");
    expect(call.method).toBe("POST");
    expect(call.headers["Content-Type"]).toBe("application/json");
    expect(call.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(call.body ?? "")).toEqual({ videoId: "v0000000001" });
    expect(call.init).toMatchObject({ mode: "cors", credentials: "omit", redirect: "error" });
  });

  it("reads ok, with the title cleaned", async () => {
    const { r } = await ask(() => reply({ status: "ok", title: " Clean\n title " }));
    expect(r).toEqual({ ok: true, outcome: { status: "ok", title: "Clean title" } });
  });

  it.each(["", 5, null, "x".repeat(MAX_TITLE_LENGTH + 1)])(
    "refuses an ok with title %j",
    async (title) => {
      const { r } = await ask(() => reply({ status: "ok", title }));
      expect(r).toMatchObject({
        ok: false,
        fail: { kind: "refused", retryIn: DEFAULT_LIMITS.refusedRetry },
      });
    },
  );

  it.each(["none", "need", "pending"] as const)(
    "reads %s with and without retryAfter",
    async (status) => {
      const withTime = await ask(() =>
        reply({ status, retryAfter: 1_900_000_000, reason: "community" }),
      );
      expect(withTime.r).toEqual({ ok: true, outcome: { status, retryAfter: 1_900_000_000 } });
      const without = await ask(() => reply({ status, retryAfter: "later" }));
      expect(without.r).toEqual({ ok: true, outcome: { status, retryAfter: undefined } });
    },
  );

  it("reads 202 pending, with or without a status in the body", async () => {
    const named = await ask(() => reply({ status: "pending", retryAfter: 1_900_000_000 }, 202));
    expect(named.r).toEqual({
      ok: true,
      outcome: { status: "pending", retryAfter: 1_900_000_000 },
    });
    const bare = await ask(() => reply({ retryAfter: 1_900_000_001 }, 202));
    expect(bare.r).toEqual({ ok: true, outcome: { status: "pending", retryAfter: 1_900_000_001 } });
  });

  it("fails on an unknown status word, a 200 without one, and a body that is not an object", async () => {
    for (const body of [{ status: "maybe" }, {}, "text", "[]", "null", { status: 7 }]) {
      const { r } = await ask(() => reply(body));
      expect(r).toMatchObject({ ok: false, fail: { kind: "backoff", retryAfter: 300 } });
    }
  });

  it.each([
    [401, { kind: "unauthorized" }],
    [403, { kind: "refused", retryIn: DEFAULT_LIMITS.badRequestRetry }],
    [413, { kind: "refused", retryIn: DEFAULT_LIMITS.badRequestRetry }],
    [400, { kind: "refused", retryIn: DEFAULT_LIMITS.far }],
    [429, { kind: "backoff", retryAfter: 42 }],
    [503, { kind: "backoff", retryAfter: 42 }],
    [504, { kind: "backoff", retryAfter: 42 }],
    [404, { kind: "refused", retryIn: DEFAULT_LIMITS.refusedRetry }],
  ])("maps status %i", async (status, expected) => {
    const { r } = await ask(() => reply({ error: "x" }, status, { "Retry-After": "42" }));
    expect(r).toMatchObject({ ok: false, fail: expected });
  });

  it("is a backoff on a network error and a timeout", async () => {
    const down = await ask(() => {
      throw new TypeError("Failed to fetch");
    });
    expect(down.r).toMatchObject({ ok: false, fail: { kind: "backoff", retryAfter: 300 } });
    const slow = await ask(() => new Promise<Response>(() => undefined), fast);
    expect(slow.r).toMatchObject({
      ok: false,
      fail: { kind: "backoff", error: "The server did not answer in time." },
    });
  });
});

describe("health and probeLookup", () => {
  it("reads the documented health answer without sending the token", async () => {
    await run(
      () => reply({ ok: true, version: "abc", promptVersion: 3 }),
      async (f, calls) => {
        expect(await health(f, SERVER, DEFAULT_LIMITS)).toEqual({ type: "ok", promptVersion: 3 });
        expect(calls[0]!.url).toBe("https://retitle.example.org/healthz");
        expect(calls[0]!.headers).not.toHaveProperty("Authorization");
      },
    );
  });

  it("has a null prompt version when it is missing", async () => {
    await run(
      () => reply({ ok: true, version: "abc" }),
      async (f) => {
        expect(await health(f, SERVER, DEFAULT_LIMITS)).toEqual({
          type: "ok",
          promptVersion: null,
        });
      },
    );
  });

  it.each([
    [{ ok: false, version: "abc" }, 200],
    [{ ok: true }, 200],
    [{ ok: true, version: 5 }, 200],
    ["<html>hello</html>", 200],
    [[], 200],
    [{ ok: true, version: "abc" }, 500],
  ])("says not_retitle for %j with status %i", async (body, status) => {
    await run(
      () => reply(body, status),
      async (f) => {
        expect(await health(f, SERVER, DEFAULT_LIMITS)).toEqual({ type: "not_retitle" });
      },
    );
  });

  it("reports a network error and a timeout", async () => {
    await run(
      () => {
        throw new TypeError("down");
      },
      async (f) => {
        expect(await health(f, SERVER, DEFAULT_LIMITS)).toEqual({
          type: "network",
          timedOut: false,
        });
      },
    );
    await run(
      () => new Promise<Response>(() => undefined),
      async (f) => {
        expect(await health(f, SERVER, fast)).toEqual({ type: "network", timedOut: true });
      },
    );
  });

  it("probes prefix 0000 with the token and reads only the status", async () => {
    await run(
      () => reply({ error: "unauthorized" }, 401),
      async (f, calls) => {
        expect(await probeLookup(f, server, DEFAULT_LIMITS)).toEqual({
          type: "response",
          status: 401,
        });
        expect(calls[0]!.url).toBe("https://retitle.example.org/v1/titles/0000");
        expect(calls[0]!.headers.Authorization).toBe(`Bearer ${TOKEN}`);
      },
    );
    await run(
      () => {
        throw new TypeError("down");
      },
      async (f) => {
        expect(await probeLookup(f, server, DEFAULT_LIMITS)).toEqual({
          type: "network",
          timedOut: false,
        });
      },
    );
  });
});
