/**
 * The worker's brain, built from injected parts (`fetch`, a storage area, a clock, a
 * settings loader) so it runs in plain Node. It answers the four requests in
 * `shared/messages.ts`. Nothing here may throw to the caller and nothing may log: a video
 * id, a title and the token never reach the console.
 *
 * State (cache and gate) lives in the injected storage, which in the extension is
 * `chrome.storage.session`: memory only, cleared when the browser closes, never on disk.
 * The worker is stopped after about 30 seconds idle, so everything is loaded again on the
 * first message after a restart and written back after every change.
 */
import type { OffReason, StatusAnswer, TestAnswer, TitleAnswer } from "../shared/messages.ts";
import { hashVideoId, sha256Hex } from "../shared/hash.ts";
import { isConfigured, normaliseServerUrl, type Settings } from "../shared/settings.ts";
import { isVideoId } from "../shared/videoid.ts";
import { TitleCache } from "./cache.ts";
import { DEFAULT_LIMITS, type Limits } from "./limits.ts";
import { Limiter } from "./limiter.ts";
import {
  generate,
  health,
  lookup,
  probeLookup,
  type Fail,
  type Fetch,
  type LookupEntry,
  type Server,
} from "./protocol.ts";

export const CACHE_KEY = "retitle:cache";
export const GATE_KEY = "retitle:gate";

/** The part of `chrome.storage.StorageArea` the service uses. */
export interface KeyValueArea {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export interface ServiceDeps {
  fetch: Fetch;
  storage: KeyValueArea;
  /** Milliseconds since the epoch. */
  now: () => number;
  loadSettings: () => Promise<Settings>;
  limits?: Partial<Limits>;
}

export interface Service {
  getTitle(videoId: unknown): Promise<TitleAnswer>;
  status(): Promise<StatusAnswer>;
  test(serverUrl: unknown, token: unknown): Promise<TestAnswer>;
  /** Forget every cached answer. The gate (a backoff, a refused token) is kept. */
  clear(): Promise<StatusAnswer>;
  /** The settings in `chrome.storage.local` changed. */
  settingsChanged(): void;
  /** Resolves when everything changed so far is written to storage. */
  flush(): Promise<void>;
}

interface GateState {
  /** Hash of server address and token these answers belong to. Never the token itself. */
  fp: string;
  /** No request at all goes out before this time. */
  backoffUntil: number;
  /** No new title is asked for before this time. Look ups go on. */
  generateUntil: number;
  unauthorized: boolean;
  lastError: string | null;
}

interface Ctx {
  settings: Settings;
  server: Server;
  /** Changes whenever the cache is reset; work started under an older one is not stored. */
  gen: number;
}

type LookupOutcome =
  { ok: true; entries: Map<string, LookupEntry> } | { ok: false; answer: TitleAnswer };

function freshGate(fp: string): GateState {
  return { fp, backoffUntil: 0, generateUntil: 0, unauthorized: false, lastError: null };
}

function storedTime(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function parseGate(raw: unknown): GateState {
  if (typeof raw !== "object" || raw === null) return freshGate("");
  const gate = raw as Record<string, unknown>;
  if (gate.v !== 1 || typeof gate.fp !== "string") return freshGate("");
  return {
    fp: gate.fp,
    backoffUntil: storedTime(gate.backoffUntil),
    generateUntil: storedTime(gate.generateUntil),
    unauthorized: gate.unauthorized === true,
    lastError: typeof gate.lastError === "string" ? gate.lastError.slice(0, 200) : null,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

class RetitleService implements Service {
  private readonly limits: Limits;
  private cache: TitleCache;
  private gate: GateState = freshGate("");
  private loaded: Promise<void> | null = null;
  private settingsLoad: Promise<{ settings: Settings; fp: string }> | null = null;
  private gen = 0;
  private dirty = false;
  private flushing: Promise<void> | null = null;
  private readonly videos = new Map<string, Promise<TitleAnswer>>();
  private readonly lookups = new Map<string, Promise<LookupOutcome>>();
  private readonly generateLimiter: Limiter;
  private readonly lookupLimiter: Limiter;

  constructor(private readonly deps: ServiceDeps) {
    this.limits = { ...DEFAULT_LIMITS, ...deps.limits };
    this.cache = new TitleCache(this.limits);
    this.generateLimiter = new Limiter(this.limits.generateInFlight, this.limits.generateQueue);
    this.lookupLimiter = new Limiter(this.limits.lookupInFlight, this.limits.lookupQueue);
  }

  // ---- public ----------------------------------------------------------------------

  async getTitle(videoId: unknown): Promise<TitleAnswer> {
    try {
      return await this.getTitleInner(videoId);
    } catch {
      return { kind: "none", retryAt: this.sec() + this.limits.refusedRetry };
    } finally {
      await this.flush();
    }
  }

  async status(): Promise<StatusAnswer> {
    try {
      const ctx = await this.context();
      const now = this.sec();
      const base = { cached: this.cache.counts(now), ...this.errorField() };
      if (!ctx.settings.enabled) return { state: "disabled", ...base };
      if (!isConfigured(ctx.settings)) return { state: "not_configured", ...base };
      if (this.gate.unauthorized) return { state: "unauthorized", ...base };
      if (this.gate.backoffUntil > now) {
        return { state: "backoff", backoffUntil: this.gate.backoffUntil, ...base };
      }
      if (this.gate.generateUntil > now) {
        return { state: "ok", generatePausedUntil: this.gate.generateUntil, ...base };
      }
      return { state: "ok", ...base };
    } catch {
      return {
        state: "not_configured",
        lastError: "The settings could not be read.",
        cached: { titles: 0, none: 0 },
      };
    }
  }

  async test(serverUrl: unknown, token: unknown): Promise<TestAnswer> {
    try {
      const origin = typeof serverUrl === "string" ? normaliseServerUrl(serverUrl) : null;
      if (origin === null) {
        return {
          ok: false,
          problem: "bad_address",
          detail:
            "That is not an address this extension can use. Use https://, or http:// for this computer only.",
        };
      }
      const unreachable: TestAnswer = {
        ok: false,
        problem: "unreachable",
        detail: "Could not reach the server at that address.",
      };
      const found = await health(this.deps.fetch, origin, this.limits);
      if (found.type === "network") return unreachable;
      if (found.type === "not_retitle") {
        return {
          ok: false,
          problem: "not_retitle",
          detail: "That address answered, but it does not look like a retitle server.",
        };
      }
      const server: Server = { origin, token: typeof token === "string" ? token.trim() : "" };
      const probe = await probeLookup(this.deps.fetch, server, this.limits);
      if (probe.type === "network") return unreachable;
      if (probe.status === 401) {
        return {
          ok: false,
          problem: "unauthorized",
          detail: "The server did not accept that token.",
        };
      }
      return { ok: true, promptVersion: found.promptVersion };
    } catch {
      return {
        ok: false,
        problem: "unreachable",
        detail: "Could not reach the server at that address.",
      };
    }
  }

  async clear(): Promise<StatusAnswer> {
    try {
      await this.load();
      this.cache.clear();
      this.markDirty();
      await this.flush();
    } catch {
      // Nothing to report: the status below shows what is left.
    }
    return this.status();
  }

  settingsChanged(): void {
    this.settingsLoad = null;
    // Notice a new server or token at once, so queued work for the old one never goes out.
    this.context().catch(() => undefined);
  }

  flush(): Promise<void> {
    if (this.flushing !== null) return this.flushing;
    if (!this.dirty) return Promise.resolve();
    const run = this.drain().finally(() => {
      this.flushing = null;
    });
    this.flushing = run;
    return run;
  }

  /** Write until nothing changed during the last write. */
  private async drain(): Promise<void> {
    try {
      while (this.dirty) {
        this.dirty = false;
        await this.deps.storage.set({
          [CACHE_KEY]: this.cache.toJSON(),
          [GATE_KEY]: { v: 1, ...this.gate },
        });
      }
    } catch {
      // Storage refused (quota, shutting down): carry on from memory.
    }
  }

  // ---- state -----------------------------------------------------------------------

  private sec(): number {
    return Math.floor(this.deps.now() / 1000);
  }

  private markDirty(): void {
    this.dirty = true;
    void this.flush();
  }

  private errorField(): { lastError?: string } {
    return this.gate.lastError === null ? {} : { lastError: this.gate.lastError };
  }

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      try {
        const stored = await this.deps.storage.get([CACHE_KEY, GATE_KEY]);
        this.cache = TitleCache.restore(stored[CACHE_KEY], this.limits, this.sec());
        this.gate = parseGate(stored[GATE_KEY]);
      } catch {
        // Start empty: the page just asks again.
      }
    })();
    return this.loaded;
  }

  /** Drop work in flight and in the queue for the old state: it is no longer written back. */
  private invalidate(): void {
    this.gen++;
    this.videos.clear();
    this.lookups.clear();
  }

  private async context(): Promise<Ctx> {
    await this.load();
    if (this.settingsLoad === null) {
      const load = (async () => {
        const settings = await this.deps.loadSettings();
        return { settings, fp: await sha256Hex(`${settings.serverUrl}\n${settings.token}`) };
      })();
      this.settingsLoad = load;
      load.catch(() => {
        if (this.settingsLoad === load) this.settingsLoad = null;
      });
    }
    const { settings, fp } = await this.settingsLoad;
    if (fp !== this.gate.fp) {
      // A new server or token: nothing learnt from the old one applies.
      this.cache.clear();
      this.gate = freshGate(fp);
      this.invalidate();
      this.markDirty();
    }
    return {
      settings,
      server: { origin: settings.serverUrl, token: settings.token },
      gen: this.gen,
    };
  }

  // ---- answers ---------------------------------------------------------------------

  private off(reason: OffReason, retryAt?: number): TitleAnswer {
    return retryAt === undefined ? { kind: "off", reason } : { kind: "off", reason, retryAt };
  }

  private blocked(now: number): TitleAnswer | null {
    if (this.gate.unauthorized) return this.off("unauthorized");
    if (this.gate.backoffUntil > now) return this.off("backoff", this.gate.backoffUntil);
    return null;
  }

  /** While the server writes no new titles, a video it holds none for has none. */
  private generatePaused(now: number): TitleAnswer | null {
    return this.gate.generateUntil > now
      ? { kind: "none", retryAt: this.gate.generateUntil }
      : null;
  }

  private shortPending(now: number): TitleAnswer {
    return { kind: "pending", retryAt: now + this.limits.droppedRetry };
  }

  private noneUntil(retryAfter: number | undefined, now: number, fallback: number): number {
    if (retryAfter === undefined) return now + fallback;
    return clamp(Math.floor(retryAfter), now + this.limits.noneMin, now + this.limits.noneMax);
  }

  private cached(key: string, now: number): TitleAnswer | null {
    const title = this.cache.getTitle(key, now);
    if (title !== undefined) return { kind: "title", title };
    const until = this.cache.getNone(key, now);
    if (until !== undefined) return { kind: "none", retryAt: until };
    const waiting = this.cache.getPending(key);
    if (waiting !== undefined && waiting > now) return { kind: "pending", retryAt: waiting };
    return null;
  }

  // ---- title requests --------------------------------------------------------------

  private async getTitleInner(videoId: unknown): Promise<TitleAnswer> {
    if (!isVideoId(videoId)) return { kind: "none", retryAt: this.sec() + this.limits.far };
    const ctx = await this.context();
    if (!ctx.settings.enabled) return this.off("disabled");
    if (!isConfigured(ctx.settings)) return this.off("not_configured");
    const hash = await hashVideoId(videoId);
    const now = this.sec();
    if (this.gate.unauthorized) return this.off("unauthorized");
    // What is already held is shown whatever the network does; only new requests wait.
    const hit = this.cached(hash.entryKey, now);
    if (hit !== null) return hit;
    const blocked = this.blocked(now);
    if (blocked !== null) return blocked;

    const shared = this.videos.get(videoId);
    if (shared !== undefined) return shared;
    const work = this.resolve(ctx, videoId, hash.prefix, hash.entryKey).finally(() => {
      if (this.videos.get(videoId) === work) this.videos.delete(videoId);
    });
    this.videos.set(videoId, work);
    return work;
  }

  private async resolve(
    ctx: Ctx,
    videoId: string,
    prefix: string,
    key: string,
  ): Promise<TitleAnswer> {
    // After `pending` the server was still working: look up again before generating again.
    const waiting = this.cache.getPending(key) !== undefined;
    if (waiting || !this.cache.bucketFresh(prefix, this.sec())) {
      const outcome = await this.lookupBucket(ctx, prefix);
      if (!outcome.ok) return outcome.answer;
      const entry = outcome.entries.get(key);
      if (entry?.kind === "title") return { kind: "title", title: entry.title };
      if (entry?.kind === "none") {
        return {
          kind: "none",
          retryAt: this.noneUntil(entry.retryAfter, this.sec(), this.limits.noneDefault),
        };
      }
    }
    const paused = this.generatePaused(this.sec());
    if (paused !== null) return paused;
    if (ctx.gen === this.gen) this.cache.clearPending(key);
    return this.generateTitle(ctx, videoId, prefix, key);
  }

  private lookupBucket(ctx: Ctx, prefix: string): Promise<LookupOutcome> {
    const shared = this.lookups.get(prefix);
    if (shared !== undefined) return shared;
    const work: Promise<LookupOutcome> = this.lookupLimiter
      .run(
        () => this.doLookup(ctx, prefix),
        (): LookupOutcome => ({ ok: false, answer: this.shortPending(this.sec()) }),
      )
      .finally(() => {
        if (this.lookups.get(prefix) === work) this.lookups.delete(prefix);
      });
    this.lookups.set(prefix, work);
    return work;
  }

  private async doLookup(ctx: Ctx, prefix: string): Promise<LookupOutcome> {
    const stale = this.staleOrBlocked(ctx);
    if (stale !== null) return { ok: false, answer: stale };
    const result = await lookup(this.deps.fetch, ctx.server, prefix, this.deps.now(), this.limits);
    if (!result.ok) return { ok: false, answer: this.applyFail(ctx, result.fail, "lookup") };
    this.noteSuccess(ctx);
    if (ctx.gen === this.gen) {
      const now = this.sec();
      for (const [key, entry] of result.entries) {
        if (entry.kind === "title") this.cache.setTitle(key, entry.title, now);
        else
          this.cache.setNone(key, this.noneUntil(entry.retryAfter, now, this.limits.noneDefault));
      }
      this.cache.markBucket(prefix, now);
      this.markDirty();
    }
    return { ok: true, entries: result.entries };
  }

  private async generateTitle(
    ctx: Ctx,
    videoId: string,
    prefix: string,
    key: string,
  ): Promise<TitleAnswer> {
    return this.generateLimiter.run(
      () => this.doGenerate(ctx, videoId, prefix, key),
      () => this.shortPending(this.sec()),
    );
  }

  private async doGenerate(
    ctx: Ctx,
    videoId: string,
    prefix: string,
    key: string,
  ): Promise<TitleAnswer> {
    const stale = this.staleOrBlocked(ctx) ?? this.generatePaused(this.sec());
    if (stale !== null) return stale;
    const result = await generate(
      this.deps.fetch,
      ctx.server,
      videoId,
      this.deps.now(),
      this.limits,
    );
    if (!result.ok) return this.applyFail(ctx, result.fail, "generate");
    this.noteSuccess(ctx);
    const now = this.sec();
    const current = ctx.gen === this.gen;
    const outcome = result.outcome;
    switch (outcome.status) {
      case "ok":
        if (current) this.cache.setTitle(key, outcome.title, now);
        this.markDirty();
        return { kind: "title", title: outcome.title };
      case "none":
      case "need": {
        // A reader cannot supply what `need` asks for, so it is a `none` until the retry time.
        const fallback =
          outcome.status === "none" ? this.limits.noneDefault : this.limits.needDefault;
        const until = this.noneUntil(outcome.retryAfter, now, fallback);
        if (current) this.cache.setNone(key, until);
        this.markDirty();
        return { kind: "none", retryAt: until };
      }
      case "pending": {
        const at =
          outcome.retryAfter === undefined
            ? now + this.limits.pendingDefault
            : clamp(
                Math.floor(outcome.retryAfter),
                now + this.limits.pendingMin,
                now + this.limits.pendingMax,
              );
        if (current) {
          this.cache.setPending(key, at);
          // The bucket answered "no entry" before the server started: do not reuse it.
          this.cache.dropBucket(prefix);
        }
        this.markDirty();
        return { kind: "pending", retryAt: at };
      }
    }
  }

  /** Before a request goes out: stale work and a closed gate answer without a request. */
  private staleOrBlocked(ctx: Ctx): TitleAnswer | null {
    const now = this.sec();
    if (ctx.gen !== this.gen) return { kind: "pending", retryAt: now + this.limits.pendingMin };
    return this.blocked(now);
  }

  private noteSuccess(ctx: Ctx): void {
    if (ctx.gen !== this.gen || this.gate.lastError === null) return;
    // While new titles are paused the reason stays on show, though look ups succeed.
    if (this.gate.generateUntil > this.sec()) return;
    this.gate.lastError = null;
    this.markDirty();
  }

  /**
   * A failed look up stops every request: nothing works without it. A failed generate
   * (the server is over a limit, paused, slow) stops only new titles, because the look up
   * just before it worked and the titles the server already holds are still worth showing.
   */
  private applyFail(ctx: Ctx, fail: Fail, during: "lookup" | "generate"): TitleAnswer {
    const now = this.sec();
    if (ctx.gen !== this.gen) return { kind: "pending", retryAt: now + this.limits.pendingMin };
    switch (fail.kind) {
      case "unauthorized":
        this.gate.unauthorized = true;
        this.gate.lastError = "The server did not accept the token.";
        this.markDirty();
        return this.off("unauthorized");
      case "backoff": {
        const until = now + clamp(fail.retryAfter, 1, this.limits.maxBackoff);
        this.gate.lastError = fail.error;
        if (during === "generate") {
          this.gate.generateUntil = Math.max(this.gate.generateUntil, until);
        } else {
          this.gate.backoffUntil = Math.max(this.gate.backoffUntil, until);
        }
        // Last: marking starts the write, which takes the gate as it is at that moment.
        this.markDirty();
        return during === "generate"
          ? { kind: "none", retryAt: this.gate.generateUntil }
          : this.off("backoff", this.gate.backoffUntil);
      }
      case "refused":
        this.gate.lastError = fail.error;
        this.markDirty();
        return { kind: "none", retryAt: now + fail.retryIn };
    }
  }
}

export function createService(deps: ServiceDeps): Service {
  return new RetitleService(deps);
}
