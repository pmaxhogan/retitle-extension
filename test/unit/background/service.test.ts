import { describe, expect, it, vi } from "vitest";
import { CACHE_KEY, GATE_KEY } from "../../../src/background/service.ts";
import {
  collidingIds,
  deferred,
  EMPTY_BUCKET,
  FakeStorage,
  keyOf,
  prefixOf,
  reply,
  settle,
  setup,
  SERVER,
  TOKEN,
  vid,
  type Call,
  type Handler,
} from "./helpers.ts";

// The real hash runs on a thread pool, so two videos asked about together could finish in
// either order and a test that counts on the order would fail now and then. A synchronous
// SHA-256 gives the same values and keeps the order of events in every test fixed.
vi.mock("../../../src/shared/hash.ts", async () => {
  const { createHash } = await import("node:crypto");
  const hex = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
  return {
    PREFIX_LENGTH: 4,
    ENTRY_KEY_LENGTH: 32,
    sha256Hex: (text: string): Promise<string> => Promise.resolve(hex(text)),
    hashVideoId: (videoId: string): Promise<{ prefix: string; entryKey: string; full: string }> => {
      const full = hex(videoId);
      return Promise.resolve({ prefix: full.slice(0, 4), entryKey: full.slice(0, 32), full });
    },
  };
});

const ID = vid(1);

/** A server that holds the given entries and answers a generate request with `generateBody`. */
function server(options: {
  entries?: Record<string, unknown>;
  generate?: (call: Call) => Response | Promise<Response>;
}): Handler {
  return (call) => {
    if (call.method === "GET") return reply({ v: 1, entries: options.entries ?? {} });
    return options.generate?.(call) ?? reply({ status: "ok", title: "Generated" });
  };
}

const posts = (calls: Call[]): Call[] => calls.filter((c) => c.method === "POST");
const gets = (calls: Call[]): Call[] => calls.filter((c) => c.method === "GET");

describe("retitle:get - answers without a request", () => {
  it("answers a malformed id none, far away, without any request", async () => {
    const t = setup();
    for (const bad of ["short", "has space!!", "", 5, null, undefined, { id: 1 }]) {
      const answer = await t.service.getTitle(bad);
      expect(answer).toMatchObject({ kind: "none" });
      expect(answer.kind === "none" && answer.retryAt).toBeGreaterThan(t.clock.sec + 86400);
    }
    expect(t.calls).toHaveLength(0);
  });

  it("is off/disabled when the master switch is off, and off/not_configured with no server", async () => {
    const t = setup({ settings: { enabled: false } });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "off", reason: "disabled" });
    t.settings.set({ enabled: true, serverUrl: "" });
    t.service.settingsChanged();
    expect(await t.service.getTitle(ID)).toEqual({ kind: "off", reason: "not_configured" });
    expect(t.calls).toHaveLength(0);
  });
});

describe("retitle:get - look up", () => {
  it("shows a title from the bucket and keeps it", async () => {
    const entries = { [await keyOf(ID)]: { title: "A plain title" } };
    const t = setup({ handler: server({ entries }) });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "title", title: "A plain title" });
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]!.url).toBe(`${SERVER}/v1/titles/${await prefixOf(ID)}`);
    expect(await t.service.getTitle(ID)).toEqual({ kind: "title", title: "A plain title" });
    expect(t.calls).toHaveLength(1);
  });

  it("answers none with the server's retry time, and keeps it until then", async () => {
    const retryAfter = t0() + 7200;
    const entries = { [await keyOf(ID)]: { none: true, retryAfter } };
    const t = setup({ handler: server({ entries }) });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "none", retryAt: retryAfter });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "none", retryAt: retryAfter });
    expect(t.calls).toHaveLength(1);
    // After the retry time the video is looked up again.
    t.clock.advance(7201);
    t.handler.current = server({ entries: { [await keyOf(ID)]: { title: "Now there is one" } } });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "title", title: "Now there is one" });
  });

  it("holds a none retry time the server named to 1 minute .. 7 days, with a default", async () => {
    const keys = await Promise.all([1, 2, 3, 4].map((n) => keyOf(vid(n))));
    const t = setup();
    const answers: unknown[] = [];
    for (const [i, retryAfter] of [
      t0() - 1000,
      t0() + 10 * 86400,
      undefined,
      t0() + 500,
    ].entries()) {
      const key = keys[i]!;
      t.handler.current = server({
        entries: { [key]: retryAfter === undefined ? { none: true } : { none: true, retryAfter } },
      });
      answers.push(await t.service.getTitle(vid(i + 1)));
    }
    const now = t.clock.sec;
    expect(answers).toEqual([
      { kind: "none", retryAt: now + 60 },
      { kind: "none", retryAt: now + 7 * 86400 },
      { kind: "none", retryAt: now + 3600 },
      { kind: "none", retryAt: now + 500 },
    ]);
  });

  it("caches every valid entry of a bucket, for other videos too", async () => {
    const [a, b] = (await collidingIds()) as [string, string];
    const entries = {
      [await keyOf(a)]: { title: "Title A" },
      [await keyOf(b)]: { title: "Title B" },
    };
    const t = setup({ handler: server({ entries }) });
    expect(await t.service.getTitle(a)).toEqual({ kind: "title", title: "Title A" });
    expect(await t.service.getTitle(b)).toEqual({ kind: "title", title: "Title B" });
    expect(t.calls).toHaveLength(1);
  });

  it("ignores a malformed entry and then generates", async () => {
    const entries = { [await keyOf(ID)]: { title: "" } };
    const t = setup({ handler: server({ entries }) });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "title", title: "Generated" });
    expect(posts(t.calls)).toHaveLength(1);
  });
});

describe("retitle:get - generate", () => {
  it("generates on no entry, sends only the video id, and keeps the title", async () => {
    const t = setup({ handler: server({}) });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "title", title: "Generated" });
    expect(posts(t.calls)).toHaveLength(1);
    expect(JSON.parse(posts(t.calls)[0]!.body ?? "")).toEqual({ videoId: ID });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "title", title: "Generated" });
    expect(t.calls).toHaveLength(2);
  });

  it("sends the token only to the configured origin, only as a header", async () => {
    const t = setup({ handler: server({}) });
    await t.service.getTitle(ID);
    for (const call of t.calls) {
      expect(call.url.startsWith(`${SERVER}/`)).toBe(true);
      expect(call.headers.Authorization).toBe(`Bearer ${TOKEN}`);
      expect(call.url).not.toContain(TOKEN);
      expect(call.body ?? "").not.toContain(TOKEN);
    }
  });

  it("sends no Authorization header when no token is set", async () => {
    const t = setup({ handler: server({}), settings: { token: "" } });
    await t.service.getTitle(ID);
    expect(t.calls.every((c) => !("Authorization" in c.headers))).toBe(true);
  });

  it("maps none, with the reason ignored, to a none that is kept", async () => {
    const retryAfter = t0() + 3000;
    const t = setup({
      handler: server({
        generate: () => reply({ status: "none", reason: "community", retryAfter }),
      }),
    });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "none", retryAt: retryAfter });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "none", retryAt: retryAfter });
    expect(posts(t.calls)).toHaveLength(1);
  });

  it("maps need, which a reader cannot supply, to a none until the retry time", async () => {
    const t = setup({
      handler: server({ generate: () => reply({ status: "need", retryAfter: t0() + 900 }) }),
    });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "none", retryAt: t0() + 900 });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "none", retryAt: t0() + 900 });
    expect(posts(t.calls)).toHaveLength(1);
  });

  it("uses 10 minutes for a need with no retry time, an hour for a none", async () => {
    const t = setup({ handler: server({ generate: () => reply({ status: "need" }) }) });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "none", retryAt: t.clock.sec + 600 });
    t.handler.current = server({ generate: () => reply({ status: "none" }) });
    expect(await t.service.getTitle(vid(2))).toEqual({ kind: "none", retryAt: t.clock.sec + 3600 });
  });

  it("answers a generate that cleaned to nothing as none for 10 minutes, with no gate", async () => {
    const t = setup({ handler: server({ generate: () => reply({ status: "ok", title: "  " }) }) });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "none", retryAt: t.clock.sec + 600 });
    expect((await t.service.status()).state).toBe("ok");
    expect((await t.service.status()).lastError).toBe(
      "The server sent a title this extension will not show.",
    );
  });

  it.each([400, 403, 413, 404, 418])(
    "answers status %i as a none and holds nothing back",
    async (status) => {
      const t = setup({ handler: server({ generate: () => reply({ error: "x" }, status) }) });
      const answer = await t.service.getTitle(ID);
      expect(answer.kind).toBe("none");
      expect((await t.service.status()).state).toBe("ok");
      // Another video is still asked about.
      await t.service.getTitle(vid(2));
      expect(posts(t.calls)).toHaveLength(2);
    },
  );

  it("answers a generate body that is not understood by pausing new titles", async () => {
    const t = setup({ handler: server({ generate: () => reply("<html>") }) });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "none", retryAt: t.clock.sec + 300 });
    expect(await t.service.status()).toMatchObject({
      state: "ok",
      generatePausedUntil: t.clock.sec + 300,
    });
  });
});

describe("retitle:get - pending", () => {
  it("answers pending, then waits for the retry time without asking, then looks up again", async () => {
    let titleReady = false;
    const key = await keyOf(ID);
    const t = setup({
      handler: (call) => {
        if (call.method === "POST") return reply({ status: "pending", retryAfter: t0() + 30 }, 202);
        return reply({ v: 1, entries: titleReady ? { [key]: { title: "Ready" } } : {} });
      },
    });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "pending", retryAt: t0() + 30 });
    expect(t.calls.map((c) => c.method)).toEqual(["GET", "POST"]);
    // Asked again too early: no request at all.
    t.clock.advance(10);
    expect(await t.service.getTitle(ID)).toEqual({ kind: "pending", retryAt: t0() + 30 });
    expect(t.calls).toHaveLength(2);
    // After the retry time: a fresh look up, not the bucket kept from before.
    t.clock.advance(25);
    titleReady = true;
    expect(await t.service.getTitle(ID)).toEqual({ kind: "title", title: "Ready" });
    expect(t.calls.map((c) => c.method)).toEqual(["GET", "POST", "GET"]);
  });

  it("generates again only after the look up after a pending found no entry", async () => {
    const t = setup({
      handler: (call) =>
        call.method === "POST"
          ? reply({ status: "pending", retryAfter: t0() + 20 }, 202)
          : reply(EMPTY_BUCKET),
    });
    await t.service.getTitle(ID);
    t.clock.advance(21);
    expect(await t.service.getTitle(ID)).toMatchObject({ kind: "pending" });
    expect(t.calls.map((c) => c.method)).toEqual(["GET", "POST", "GET", "POST"]);
  });

  it("does not reuse the bucket for a sibling after a pending dropped it", async () => {
    const [a, b] = (await collidingIds()) as [string, string];
    const t = setup({
      handler: (call) =>
        call.method === "POST"
          ? reply({ status: "pending", retryAfter: t0() + 20 }, 202)
          : reply(EMPTY_BUCKET),
    });
    await t.service.getTitle(a);
    await t.service.getTitle(b);
    expect(gets(t.calls)).toHaveLength(2);
  });

  it("holds the retry time to 5 seconds .. 15 minutes, 10 seconds by default", async () => {
    const t = setup({
      handler: (call) =>
        call.method === "POST" ? reply({ status: "pending", retryAfter: 1 }) : reply(EMPTY_BUCKET),
    });
    expect(await t.service.getTitle(vid(1))).toEqual({ kind: "pending", retryAt: t.clock.sec + 5 });
    t.handler.current = (call) =>
      call.method === "POST"
        ? reply({ status: "pending", retryAfter: t0() + 99999 })
        : reply(EMPTY_BUCKET);
    expect(await t.service.getTitle(vid(2))).toEqual({
      kind: "pending",
      retryAt: t.clock.sec + 900,
    });
    t.handler.current = (call) =>
      call.method === "POST" ? reply({ status: "pending" }, 202) : reply(EMPTY_BUCKET);
    expect(await t.service.getTitle(vid(3))).toEqual({
      kind: "pending",
      retryAt: t.clock.sec + 10,
    });
  });
});

describe("retitle:get - the gate", () => {
  it.each([
    ["a 429", 429],
    ["a 503", 503],
    ["a 500", 500],
  ])("%s to a generate pauses new titles only, until then", async (_name, status) => {
    const stored = vid(2);
    const storedKey = await keyOf(stored);
    const storedPrefix = await prefixOf(stored);
    const t = setup({
      handler: (call) => {
        if (call.method === "POST") return reply({ error: "x" }, status, { "Retry-After": "120" });
        return call.url.endsWith(`/${storedPrefix}`)
          ? reply({ v: 1, entries: { [storedKey]: { title: "Stored" } } })
          : reply(EMPTY_BUCKET);
      },
    });
    const start = t.clock.sec;
    expect(await t.service.getTitle(ID)).toEqual({ kind: "none", retryAt: start + 120 });
    expect(posts(t.calls)).toHaveLength(1);
    // A title the server already holds is still looked up and shown.
    expect(await t.service.getTitle(stored)).toEqual({ kind: "title", title: "Stored" });
    // Another video with no entry is looked up, and no generate goes out for it.
    const looked = gets(t.calls).length;
    expect(await t.service.getTitle(vid(3))).toEqual({ kind: "none", retryAt: start + 120 });
    expect(gets(t.calls)).toHaveLength(looked + 1);
    expect(posts(t.calls)).toHaveLength(1);
    // The reason stays on show although look ups succeed.
    expect(await t.service.status()).toMatchObject({
      state: "ok",
      generatePausedUntil: start + 120,
      lastError: expect.any(String) as string,
    });
    // Once the time has passed, new titles are asked for again.
    t.clock.advance(121);
    t.handler.current = server({});
    expect(await t.service.getTitle(vid(3))).toMatchObject({ kind: "title" });
    const after = await t.service.status();
    expect(after.state).toBe("ok");
    expect(after.generatePausedUntil).toBeUndefined();
    expect(after.lastError).toBeUndefined();
  });

  it.each([
    ["a 429", 429],
    ["a 503", 503],
    ["a 500", 500],
  ])("%s to a look up stops every request until then", async (_name, status) => {
    const t = setup({
      handler: () => reply({ error: "x" }, status, { "Retry-After": "120" }),
    });
    const start = t.clock.sec;
    expect(await t.service.getTitle(ID)).toEqual({
      kind: "off",
      reason: "backoff",
      retryAt: start + 120,
    });
    const requests = t.calls.length;
    expect(await t.service.getTitle(vid(2))).toEqual({
      kind: "off",
      reason: "backoff",
      retryAt: start + 120,
    });
    expect(t.calls).toHaveLength(requests);
    expect(await t.service.status()).toMatchObject({ state: "backoff", backoffUntil: start + 120 });
    // Once the time has passed, requests go out again.
    t.clock.advance(121);
    t.handler.current = server({});
    expect(await t.service.getTitle(vid(3))).toMatchObject({ kind: "title" });
    expect((await t.service.status()).state).toBe("ok");
  });

  it("uses 300 seconds without Retry-After and holds a long one to an hour", async () => {
    const t = setup({ handler: () => reply({ error: "x" }, 429) });
    expect(await t.service.getTitle(ID)).toEqual({
      kind: "off",
      reason: "backoff",
      retryAt: t.clock.sec + 300,
    });
    t.clock.advance(301);
    t.handler.current = () => reply({ error: "x" }, 503, { "Retry-After": "86400" });
    expect(await t.service.getTitle(ID)).toEqual({
      kind: "off",
      reason: "backoff",
      retryAt: t.clock.sec + 3600,
    });
  });

  it("reads a Retry-After date", async () => {
    const t = setup();
    t.handler.current = () =>
      reply({ error: "x" }, 429, { "Retry-After": new Date(t.clock.ms + 90_000).toUTCString() });
    expect(await t.service.getTitle(ID)).toEqual({
      kind: "off",
      reason: "backoff",
      retryAt: t.clock.sec + 90,
    });
  });

  it("backs off on a network error and a timeout", async () => {
    const t = setup({
      handler: () => {
        throw new TypeError("Failed to fetch");
      },
    });
    expect(await t.service.getTitle(ID)).toEqual({
      kind: "off",
      reason: "backoff",
      retryAt: t.clock.sec + 300,
    });
    expect((await t.service.status()).lastError).toBe("Could not reach the server.");

    const slow = setup({
      handler: () => new Promise<Response>(() => undefined),
      limits: { lookupTimeoutMs: 20 },
    });
    expect(await slow.service.getTitle(ID)).toEqual({
      kind: "off",
      reason: "backoff",
      retryAt: slow.clock.sec + 300,
    });
    expect((await slow.service.status()).lastError).toBe("The server did not answer in time.");

    const slowGenerate = setup({
      handler: (call) =>
        call.method === "GET" ? reply(EMPTY_BUCKET) : new Promise<Response>(() => undefined),
      limits: { generateTimeoutMs: 20 },
    });
    // A generate that is slow pauses new titles; look ups are not held back.
    expect(await slowGenerate.service.getTitle(ID)).toEqual({
      kind: "none",
      retryAt: slowGenerate.clock.sec + 300,
    });
    expect(await slowGenerate.service.status()).toMatchObject({
      state: "ok",
      generatePausedUntil: slowGenerate.clock.sec + 300,
      lastError: "The server did not answer in time.",
    });
  });

  it("a 401 stops everything until the settings change", async () => {
    const t = setup({ handler: () => reply({ error: "unauthorized" }, 401) });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "off", reason: "unauthorized" });
    expect(await t.service.getTitle(vid(2))).toEqual({ kind: "off", reason: "unauthorized" });
    expect(t.calls).toHaveLength(1);
    t.clock.advance(7 * 86400);
    expect(await t.service.getTitle(vid(3))).toEqual({ kind: "off", reason: "unauthorized" });
    expect(t.calls).toHaveLength(1);
    expect(await t.service.status()).toMatchObject({
      state: "unauthorized",
      lastError: "The server did not accept the token.",
    });

    // A changed token lifts it.
    t.handler.current = server({});
    t.settings.set({ token: "another-token" });
    t.service.settingsChanged();
    expect(await t.service.getTitle(vid(3))).toMatchObject({ kind: "title" });
    expect((await t.service.status()).state).toBe("ok");
  });

  it("a changed server address lifts a 401 and a backoff, and clears the cache", async () => {
    const t = setup({ handler: server({}) });
    await t.service.getTitle(ID);
    t.handler.current = () => reply({ error: "x" }, 429, { "Retry-After": "600" });
    await t.service.getTitle(vid(2));
    expect((await t.service.status()).state).toBe("backoff");
    t.handler.current = server({
      generate: () => reply({ status: "ok", title: "From the new server" }),
    });
    t.settings.set({ serverUrl: "https://other.example.org" });
    t.service.settingsChanged();
    expect(await t.service.getTitle(ID)).toEqual({ kind: "title", title: "From the new server" });
    expect(t.calls.at(-1)!.url.startsWith("https://other.example.org/")).toBe(true);
  });

  it("a change of another setting keeps the gate and the cache", async () => {
    const t = setup({ handler: server({}) });
    await t.service.getTitle(ID);
    t.settings.set({ markAiTitles: true });
    t.service.settingsChanged();
    const requests = t.calls.length;
    expect(await t.service.getTitle(ID)).toMatchObject({ kind: "title" });
    expect(t.calls).toHaveLength(requests);
    t.settings.set({ enabled: false });
    t.service.settingsChanged();
    expect(await t.service.getTitle(ID)).toEqual({ kind: "off", reason: "disabled" });
    t.settings.set({ enabled: true });
    t.service.settingsChanged();
    expect(await t.service.getTitle(ID)).toMatchObject({ kind: "title" });
    expect(t.calls).toHaveLength(requests);
  });

  it("notices a changed token at the next request even when no event arrived", async () => {
    const t = setup({ handler: () => reply({ error: "unauthorized" }, 401) });
    await t.service.getTitle(ID);
    t.settings.set({ token: "fresh" });
    t.handler.current = server({});
    // No settingsChanged(): the settings are read once, so the old reading is still in use.
    expect(await t.service.getTitle(ID)).toEqual({ kind: "off", reason: "unauthorized" });
    // A restarted worker reads them again and compares with what its state belongs to.
    expect(await t.restart().getTitle(ID)).toMatchObject({ kind: "title" });
  });

  it("does not store an answer that was in flight when the server changed", async () => {
    const gate = deferred<Response>();
    const t = setup({
      handler: (call) => (call.method === "GET" ? reply(EMPTY_BUCKET) : gate.promise),
    });
    const pending = t.service.getTitle(ID);
    await settle();
    t.settings.set({ serverUrl: "https://other.example.org" });
    t.service.settingsChanged();
    await settle();
    gate.resolve(reply({ status: "ok", title: "Old server title" }));
    expect(await pending).toEqual({ kind: "title", title: "Old server title" });
    t.handler.current = server({
      generate: () => reply({ status: "ok", title: "New server title" }),
    });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "title", title: "New server title" });
  });

  it("does not let an old server's 401 stop the new one", async () => {
    const gate = deferred<Response>();
    const t = setup({
      handler: (call) => (call.method === "GET" ? reply(EMPTY_BUCKET) : gate.promise),
    });
    const pending = t.service.getTitle(ID);
    await settle();
    t.settings.set({ token: "new" });
    t.service.settingsChanged();
    await settle();
    gate.resolve(reply({ error: "unauthorized" }, 401));
    expect(await pending).toMatchObject({ kind: "pending" });
    expect((await t.service.status()).state).toBe("ok");
  });

  it("does not send a queued request to the old server after the settings changed", async () => {
    const gate = deferred<Response>();
    const t = setup({
      handler: (call) => (call.method === "GET" ? reply(EMPTY_BUCKET) : gate.promise),
      limits: { generateInFlight: 1 },
    });
    const first = t.service.getTitle(vid(1));
    const second = t.service.getTitle(vid(2));
    await settle();
    expect(posts(t.calls)).toHaveLength(1);
    t.settings.set({ token: "new" });
    t.service.settingsChanged();
    await settle();
    gate.resolve(reply({ status: "ok", title: "T" }));
    await first;
    expect(await second).toMatchObject({ kind: "pending" });
    expect(posts(t.calls)).toHaveLength(1);
  });
});

describe("retitle:get - sharing and limits", () => {
  it("gives concurrent asks for one video one look up and one generate", async () => {
    const gate = deferred<Response>();
    const t = setup({
      handler: (call) => (call.method === "GET" ? reply(EMPTY_BUCKET) : gate.promise),
    });
    const answers = [t.service.getTitle(ID), t.service.getTitle(ID), t.service.getTitle(ID)];
    await settle();
    gate.resolve(reply({ status: "ok", title: "Shared" }));
    expect(await Promise.all(answers)).toEqual(Array(3).fill({ kind: "title", title: "Shared" }));
    expect(t.calls).toHaveLength(2);
  });

  it("gives concurrent look ups of one prefix one request, and reuses the bucket for a few minutes", async () => {
    const [a, b] = (await collidingIds()) as [string, string];
    const gate = deferred<Response>();
    const t = setup({
      handler: (call) =>
        call.method === "GET" ? gate.promise : reply({ status: "none", retryAfter: t0() + 600 }),
    });
    const both = [t.service.getTitle(a), t.service.getTitle(b)];
    await settle();
    expect(gets(t.calls)).toHaveLength(1);
    gate.resolve(reply(EMPTY_BUCKET));
    await Promise.all(both);
    expect(gets(t.calls)).toHaveLength(1);
    expect(posts(t.calls)).toHaveLength(2);
  });

  it("reuses a bucket for a third video a minute later, but not after a few minutes", async () => {
    const [a, b, c] = (await collidingIds(3)) as [string, string, string];
    const t = setup({ handler: server({ generate: () => reply({ status: "none" }) }) });
    await t.service.getTitle(a);
    t.clock.advance(60);
    await t.service.getTitle(b);
    expect(gets(t.calls)).toHaveLength(1);
    t.clock.advance(200);
    await t.service.getTitle(c);
    expect(gets(t.calls)).toHaveLength(2);
  });

  it("keeps at most 2 generate requests in flight and queues the rest", async () => {
    let active = 0;
    let peak = 0;
    const gates: Array<ReturnType<typeof deferred<Response>>> = [];
    const t = setup({
      handler: (call) => {
        if (call.method === "GET") return reply(EMPTY_BUCKET);
        active++;
        peak = Math.max(peak, active);
        const gate = deferred<Response>();
        gates.push(gate);
        return gate.promise.finally(() => active--);
      },
    });
    const answers = [1, 2, 3, 4, 5].map((n) => t.service.getTitle(vid(n)));
    await settle();
    expect(posts(t.calls)).toHaveLength(2);
    while (gates.length > 0 || posts(t.calls).length < 5) {
      gates.shift()?.resolve(reply({ status: "ok", title: "T" }));
      await settle(3);
      if (gates.length === 0 && posts(t.calls).length >= 5) break;
    }
    const done = await Promise.all(answers);
    expect(done.every((a) => a.kind === "title")).toBe(true);
    expect(peak).toBe(2);
    expect(posts(t.calls)).toHaveLength(5);
  });

  it("keeps at most 4 look ups in flight", async () => {
    let active = 0;
    let peak = 0;
    const gates: Array<ReturnType<typeof deferred<Response>>> = [];
    const t = setup({
      handler: (call) => {
        if (call.method === "POST") return reply({ status: "none" });
        active++;
        peak = Math.max(peak, active);
        const gate = deferred<Response>();
        gates.push(gate);
        return gate.promise.finally(() => active--);
      },
    });
    const answers = Array.from({ length: 9 }, (_, i) => t.service.getTitle(vid(i + 1)));
    await settle();
    expect(gets(t.calls)).toHaveLength(4);
    while (gets(t.calls).length < 9 || gates.length > 0) {
      gates.shift()?.resolve(reply(EMPTY_BUCKET));
      await settle(3);
    }
    await Promise.all(answers);
    expect(peak).toBe(4);
  });

  it("drops the oldest queued generate when the queue is full and answers it pending", async () => {
    const gate = deferred<Response>();
    const t = setup({
      handler: (call) =>
        call.method === "GET"
          ? reply(EMPTY_BUCKET)
          : gate.promise.then(() => reply({ status: "ok", title: "T" })),
      limits: { generateInFlight: 1, generateQueue: 2 },
    });
    const answers: Array<Promise<unknown>> = [];
    for (let n = 1; n <= 4; n++) {
      answers.push(t.service.getTitle(vid(n)));
      await settle(3);
    }
    // vid(1) is in flight, vid(2) and vid(3) queued, vid(4) pushed vid(2) out.
    expect(await answers[1]).toEqual({ kind: "pending", retryAt: t.clock.sec + 20 });
    gate.resolve(reply({}));
    const rest = await Promise.all([answers[0], answers[2], answers[3]]);
    expect(rest).toEqual(Array(3).fill({ kind: "title", title: "T" }));
    expect(posts(t.calls).map((c) => JSON.parse(c.body ?? "").videoId)).toEqual([
      vid(1),
      vid(3),
      vid(4),
    ]);
  });

  it("drops the oldest queued look up when its queue is full", async () => {
    const gate = deferred<Response>();
    const t = setup({
      handler: (call) => (call.method === "GET" ? gate.promise : reply({ status: "none" })),
      limits: { lookupInFlight: 1, lookupQueue: 1 },
    });
    const answers: Array<Promise<unknown>> = [];
    for (let n = 1; n <= 3; n++) {
      answers.push(t.service.getTitle(vid(n)));
      await settle(3);
    }
    expect(await answers[1]).toEqual({ kind: "pending", retryAt: t.clock.sec + 20 });
    gate.resolve(reply(EMPTY_BUCKET));
    await Promise.all([answers[0], answers[2]]);
    expect(gets(t.calls)).toHaveLength(2);
  });

  it("answers a queued generate from the pause, without a request, once one has tripped it", async () => {
    const first = deferred<Response>();
    const t = setup({
      handler: (call) => (call.method === "GET" ? reply(EMPTY_BUCKET) : first.promise),
      limits: { generateInFlight: 1 },
    });
    const a = t.service.getTitle(vid(1));
    const b = t.service.getTitle(vid(2));
    await settle();
    first.resolve(reply({ error: "x" }, 429, { "Retry-After": "60" }));
    expect(await a).toEqual({ kind: "none", retryAt: t.clock.sec + 60 });
    expect(await b).toEqual({ kind: "none", retryAt: t.clock.sec + 60 });
    expect(posts(t.calls)).toHaveLength(1);
  });

  it("answers a queued generate from the gate, without a request, once a look up has tripped it", async () => {
    const first = deferred<Response>();
    const failing = await prefixOf(vid(3));
    const t = setup({
      handler: (call) => {
        if (call.method === "POST") return first.promise;
        return call.url.endsWith(`/${failing}`)
          ? reply({ error: "x" }, 429, { "Retry-After": "60" })
          : reply(EMPTY_BUCKET);
      },
      limits: { generateInFlight: 1 },
    });
    const a = t.service.getTitle(vid(1));
    const b = t.service.getTitle(vid(2));
    // Both looked up, the first generating, the second waiting behind it.
    await vi.waitFor(() => {
      expect(gets(t.calls)).toHaveLength(2);
      expect(posts(t.calls)).toHaveLength(1);
    });
    await settle();
    const stopped = { kind: "off", reason: "backoff", retryAt: t.clock.sec + 60 };
    expect(await t.service.getTitle(vid(3))).toEqual(stopped);
    first.resolve(reply({ status: "ok", title: "Generated" }));
    // Whichever of the two was generating finishes; the one waiting is answered by the gate.
    const answers = await Promise.all([a, b]);
    expect(answers).toContainEqual({ kind: "title", title: "Generated" });
    expect(answers).toContainEqual(stopped);
    expect(posts(t.calls)).toHaveLength(1);
  });
});

describe("retitle:get - cache", () => {
  it("expires a title after hours", async () => {
    const t = setup({ handler: server({}) });
    await t.service.getTitle(ID);
    t.clock.advance(5 * 3600);
    await t.service.getTitle(ID);
    expect(t.calls).toHaveLength(2);
    t.clock.advance(2 * 3600);
    await t.service.getTitle(ID);
    expect(t.calls.length).toBeGreaterThan(2);
  });

  it("trims to the cap, oldest first", async () => {
    const t = setup({
      handler: server({
        generate: (call) =>
          reply({ status: "ok", title: `T for ${JSON.parse(call.body ?? "").videoId}` }),
      }),
      limits: { maxTitles: 3 },
    });
    for (let n = 1; n <= 5; n++) await t.service.getTitle(vid(n));
    expect((await t.service.status()).cached.titles).toBe(3);
    const before = t.calls.length;
    await t.service.getTitle(vid(5));
    expect(t.calls).toHaveLength(before);
    await t.service.getTitle(vid(1));
    expect(t.calls.length).toBeGreaterThan(before);
  });

  it("still serves what it holds while requests are held back, but not after a 401", async () => {
    const t = setup({ handler: server({}) });
    await t.service.getTitle(ID);
    t.handler.current = () => reply({ error: "x" }, 429, { "Retry-After": "60" });
    expect(await t.service.getTitle(vid(2))).toMatchObject({ kind: "off", reason: "backoff" });
    const requests = t.calls.length;
    expect(await t.service.getTitle(ID)).toEqual({ kind: "title", title: "Generated" });
    expect(t.calls).toHaveLength(requests);

    // A refused token is different: nothing is shown on the strength of an old answer.
    t.clock.advance(61);
    t.handler.current = () => reply({ error: "unauthorized" }, 401);
    expect(await t.service.getTitle(vid(3))).toEqual({ kind: "off", reason: "unauthorized" });
    expect(await t.service.getTitle(ID)).toEqual({ kind: "off", reason: "unauthorized" });
  });
});

describe("a restarted worker", () => {
  it("answers from the cache kept in storage", async () => {
    const t = setup({ handler: server({}) });
    await t.service.getTitle(ID);
    const requests = t.calls.length;
    const again = t.restart();
    expect(await again.getTitle(ID)).toEqual({ kind: "title", title: "Generated" });
    expect(t.calls).toHaveLength(requests);
    expect(await again.status()).toMatchObject({ cached: { titles: 1, none: 0 } });
  });

  it("keeps a backoff, a refused token, a pending wait and the bucket", async () => {
    const t = setup({ handler: () => reply({ error: "x" }, 429, { "Retry-After": "600" }) });
    await t.service.getTitle(ID);
    const requests = t.calls.length;
    expect(await t.restart().getTitle(vid(2))).toEqual({
      kind: "off",
      reason: "backoff",
      retryAt: t.clock.sec + 600,
    });
    expect(await t.restart().status()).toMatchObject({
      state: "backoff",
      lastError: "The server is limiting requests.",
    });
    expect(t.calls).toHaveLength(requests);

    const refused = setup({ handler: () => reply({ error: "unauthorized" }, 401) });
    await refused.service.getTitle(ID);
    expect(await refused.restart().getTitle(vid(2))).toEqual({
      kind: "off",
      reason: "unauthorized",
    });

    const paused = setup({
      handler: (call) =>
        call.method === "GET"
          ? reply(EMPTY_BUCKET)
          : reply({ error: "paused" }, 503, { "Retry-After": "600" }),
    });
    await paused.service.getTitle(ID);
    expect(await paused.restart().getTitle(vid(2))).toEqual({
      kind: "none",
      retryAt: paused.clock.sec + 600,
    });
    expect(posts(paused.calls)).toHaveLength(1);
    expect(await paused.restart().status()).toMatchObject({
      state: "ok",
      generatePausedUntil: paused.clock.sec + 600,
      lastError: "The server is paused or busy.",
    });

    const waiting = setup({
      handler: (call) =>
        call.method === "POST"
          ? reply({ status: "pending", retryAfter: t0() + 60 })
          : reply(EMPTY_BUCKET),
    });
    await waiting.service.getTitle(ID);
    const before = waiting.calls.length;
    expect(await waiting.restart().getTitle(ID)).toEqual({ kind: "pending", retryAt: t0() + 60 });
    expect(waiting.calls).toHaveLength(before);

    const [a, b] = (await collidingIds()) as [string, string];
    const bucket = setup({ handler: server({ generate: () => reply({ status: "none" }) }) });
    await bucket.service.getTitle(a);
    const fresh = bucket.restart();
    await fresh.getTitle(b);
    expect(gets(bucket.calls)).toHaveLength(1);
  });

  it("wipes what it kept when the token or server changed in between", async () => {
    const t = setup({ handler: server({}) });
    await t.service.getTitle(ID);
    t.settings.set({ token: "rotated" });
    const again = t.restart();
    t.handler.current = server({ generate: () => reply({ status: "ok", title: "Fresh" }) });
    expect(await again.getTitle(ID)).toEqual({ kind: "title", title: "Fresh" });
    expect(await again.status()).toMatchObject({ cached: { titles: 1 } });
  });

  it("ignores state in storage that is damaged", async () => {
    const storage = new FakeStorage();
    storage.data.set(CACHE_KEY, { v: 99, titles: "x" });
    storage.data.set(GATE_KEY, { v: 1, fp: 5, backoffUntil: "x" });
    const t = setup({ handler: server({}), storage });
    expect(await t.service.getTitle(ID)).toMatchObject({ kind: "title" });
    storage.data.set(GATE_KEY, "garbage");
    expect(await t.restart().getTitle(ID)).toMatchObject({ kind: "title" });
    storage.data.set(GATE_KEY, {
      v: 1,
      fp: "x",
      backoffUntil: 5,
      generateUntil: "soon",
      unauthorized: true,
      lastError: "e".repeat(500),
    });
    expect(await t.restart().status()).toMatchObject({ state: "ok" });
  });

  it("keeps working from memory when storage fails", async () => {
    const storage = new FakeStorage();
    storage.failGet = true;
    storage.failSet = true;
    const t = setup({ handler: server({}), storage });
    expect(await t.service.getTitle(ID)).toMatchObject({ kind: "title" });
    expect(await t.service.getTitle(ID)).toMatchObject({ kind: "title" });
    expect(t.calls).toHaveLength(2);
    expect(await t.service.status()).toMatchObject({ state: "ok" });
  });

  it("holds no video id, no title and no token in what it writes", async () => {
    const entries = { [await keyOf(ID)]: { title: "A secret-ish title" } };
    const t = setup({ handler: server({ entries }) });
    await t.service.getTitle(ID);
    await t.service.getTitle(vid(2));
    const stored = t.storage.dump();
    expect(stored).not.toContain(ID);
    expect(stored).not.toContain(vid(2));
    expect(stored).not.toContain(TOKEN);
    expect(stored).not.toContain(SERVER);
    expect(stored).toContain("A secret-ish title");
  });
});

describe("settings that cannot be read", () => {
  it("answers none and recovers when they can be read again", async () => {
    const storage = new FakeStorage();
    const t = setup({ handler: server({}), storage });
    const real = t.settings.current;
    const { createService } = await import("../../../src/background/service.ts");
    let broken = true;
    const service = createService({
      fetch: (...args) => fetch(...args),
      storage,
      now: t.clock.now,
      loadSettings: async () => {
        if (broken) throw new Error("storage down");
        return real;
      },
    });
    const answer = await service.getTitle(ID);
    expect(answer).toMatchObject({ kind: "none" });
    expect(await service.status()).toMatchObject({
      state: "not_configured",
      lastError: "The settings could not be read.",
    });
    broken = false;
    expect(await service.status()).toMatchObject({ state: "ok" });
    service.settingsChanged();
  });
});

describe("retitle:status", () => {
  it("reports each state", async () => {
    const t = setup({ handler: server({}), settings: { enabled: false } });
    expect(await t.service.status()).toEqual({ state: "disabled", cached: { titles: 0, none: 0 } });
    t.settings.set({ enabled: true, serverUrl: "" });
    t.service.settingsChanged();
    expect((await t.service.status()).state).toBe("not_configured");
    t.settings.set({ serverUrl: SERVER });
    t.service.settingsChanged();
    expect(await t.service.status()).toEqual({ state: "ok", cached: { titles: 0, none: 0 } });
  });

  it("counts titles and nones that still hold, and never names a video or the token", async () => {
    const t = setup({
      handler: server({
        generate: (call) =>
          JSON.parse(call.body ?? "").videoId === vid(1)
            ? reply({ status: "ok", title: "T" })
            : reply({ status: "none", retryAfter: t0() + 120 }),
      }),
    });
    await t.service.getTitle(vid(1));
    await t.service.getTitle(vid(2));
    await t.service.getTitle(vid(3));
    const status = await t.service.status();
    expect(status.cached).toEqual({ titles: 1, none: 2 });
    t.clock.advance(130);
    expect((await t.service.status()).cached).toEqual({ titles: 1, none: 0 });
    expect(JSON.stringify(status)).not.toContain(TOKEN);
  });
});

describe("retitle:clear", () => {
  it("forgets every cached answer and keeps the gate, and answers with the new status", async () => {
    const t = setup({ handler: server({}) });
    await t.service.getTitle(ID);
    expect((await t.service.status()).cached.titles).toBe(1);
    t.handler.current = () => reply({ error: "x" }, 429, { "Retry-After": "600" });
    await t.service.getTitle(vid(2));
    const cleared = await t.service.clear();
    expect(cleared).toMatchObject({ state: "backoff", cached: { titles: 0, none: 0 } });
    expect(t.storage.dump()).not.toContain("Generated");
    // After the backoff, the cleared video is asked about again.
    t.clock.advance(601);
    t.handler.current = server({});
    const requests = t.calls.length;
    await t.service.getTitle(ID);
    expect(t.calls.length).toBeGreaterThan(requests);
  });

  it("still answers when storage fails", async () => {
    const storage = new FakeStorage();
    const t = setup({ storage });
    storage.failGet = true;
    expect(await t.service.clear()).toMatchObject({ state: "ok" });
  });

  it("answers even when the cache cannot be loaded or saved", async () => {
    const storage = new FakeStorage();
    storage.failSet = true;
    const t = setup({ storage });
    expect(await t.service.clear()).toMatchObject({ state: "ok", cached: { titles: 0, none: 0 } });
  });
});

describe("retitle:test", () => {
  const healthy = (call: Call): Response =>
    call.url.endsWith("/healthz")
      ? reply({ ok: true, version: "abc", promptVersion: 4 })
      : reply({ v: 1, entries: {} });

  it("is bad_address for what normaliseServerUrl refuses", async () => {
    const t = setup({ handler: healthy });
    for (const url of [
      "",
      "   ",
      "http://example.org",
      "https://user:pw@example.org",
      "ftp://x",
      5,
      null,
    ]) {
      expect(await t.service.test(url, "t")).toMatchObject({ ok: false, problem: "bad_address" });
    }
    expect(t.calls).toHaveLength(0);
  });

  it("is ok with the prompt version, for an address that is not the saved one", async () => {
    const t = setup({ handler: healthy });
    expect(await t.service.test("other.example.org", " a-token ")).toEqual({
      ok: true,
      promptVersion: 4,
    });
    expect(t.calls.map((c) => c.url)).toEqual([
      "https://other.example.org/healthz",
      "https://other.example.org/v1/titles/0000",
    ]);
    expect(t.calls[0]!.headers).not.toHaveProperty("Authorization");
    expect(t.calls[1]!.headers.Authorization).toBe("Bearer a-token");
  });

  it("is ok with a null prompt version when health has none, and sends no token when empty", async () => {
    const t = setup({
      handler: (call) =>
        call.url.endsWith("/healthz") ? reply({ ok: true, version: "abc" }) : reply(EMPTY_BUCKET),
    });
    expect(await t.service.test(SERVER, undefined)).toEqual({ ok: true, promptVersion: null });
    expect(t.calls[1]!.headers).not.toHaveProperty("Authorization");
  });

  it("is unreachable on a network error in health or in the look up", async () => {
    const down = setup({
      handler: () => {
        throw new TypeError("down");
      },
    });
    expect(await down.service.test(SERVER, "t")).toMatchObject({
      ok: false,
      problem: "unreachable",
    });
    const half = setup({
      handler: (call) => {
        if (call.url.endsWith("/healthz")) return reply({ ok: true, version: "abc" });
        throw new TypeError("down");
      },
    });
    expect(await half.service.test(SERVER, "t")).toMatchObject({
      ok: false,
      problem: "unreachable",
    });
  });

  it("is not_retitle when health is not the documented JSON", async () => {
    for (const body of ["<html>", { ok: true }, { status: "up" }]) {
      const t = setup({ handler: () => reply(body) });
      expect(await t.service.test(SERVER, "t")).toMatchObject({
        ok: false,
        problem: "not_retitle",
      });
      expect(t.calls).toHaveLength(1);
    }
  });

  it("is unauthorized on a 401 and ok on any other answer to the look up", async () => {
    const refused = setup({
      handler: (call) =>
        call.url.endsWith("/healthz") ? healthy(call) : reply({ error: "unauthorized" }, 401),
    });
    expect(await refused.service.test(SERVER, "bad")).toMatchObject({
      ok: false,
      problem: "unauthorized",
    });
    for (const status of [429, 503, 200]) {
      const t = setup({
        handler: (call) => (call.url.endsWith("/healthz") ? healthy(call) : reply({}, status)),
      });
      expect(await t.service.test(SERVER, "t")).toEqual({ ok: true, promptVersion: 4 });
    }
  });

  it("leaves the gate and the cache alone", async () => {
    const t = setup({ handler: server({}) });
    await t.service.getTitle(ID);
    const before = t.storage.dump();
    t.handler.current = (call) =>
      call.url.endsWith("/healthz")
        ? reply({ ok: true, version: "x" })
        : reply({ error: "unauthorized" }, 401);
    expect(await t.service.test("https://other.example.org", "bad")).toMatchObject({
      problem: "unauthorized",
    });
    expect(t.storage.dump()).toBe(before);
    t.handler.current = server({});
    expect(await t.service.getTitle(ID)).toMatchObject({ kind: "title" });
    expect((await t.service.status()).state).toBe("ok");
  });
});

describe("no console output", () => {
  it("never logs, whatever goes wrong", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m),
    );
    const t = setup({
      handler: () => {
        throw new TypeError("Failed to fetch");
      },
    });
    await t.service.getTitle(ID);
    await t.service.test(SERVER, TOKEN);
    await t.service.status();
    await t.service.clear();
    const storage = new FakeStorage();
    storage.failGet = true;
    storage.failSet = true;
    await setup({ storage, handler: server({}) }).service.getTitle(ID);
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });
});

function t0(): number {
  return 1_800_000_000;
}
