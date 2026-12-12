import { hashVideoId } from "../../../src/shared/hash.ts";
import { DEFAULT_SETTINGS, type Settings } from "../../../src/shared/settings.ts";
import type { Limits } from "../../../src/background/limits.ts";
import { createService, type KeyValueArea, type Service } from "../../../src/background/service.ts";

export const SERVER = "https://retitle.example.org";
export const TOKEN = "tok-not-a-real-secret";

export interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
  init: RequestInit;
}

export type Handler = (call: Call) => Response | Promise<Response>;

/** A `fetch` that records calls and rejects when the request's signal aborts. */
export function createFetch(handler: Handler): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fn = (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const call: Call = {
      url: String(input),
      method: init.method ?? "GET",
      headers: { ...(init.headers as Record<string, string> | undefined) },
      body: typeof init.body === "string" ? init.body : undefined,
      init,
    };
    calls.push(call);
    return new Promise<Response>((resolve, reject) => {
      const abort = (): void => reject(new DOMException("aborted", "AbortError"));
      if (init.signal?.aborted) {
        abort();
        return;
      }
      init.signal?.addEventListener("abort", abort);
      Promise.resolve()
        .then(() => handler(call))
        .then(resolve, reject);
    });
  };
  return { fetch: fn as typeof fetch, calls };
}

export function reply(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });
}

export interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Let queued promise callbacks and timers run. */
export async function settle(times = 20): Promise<void> {
  for (let i = 0; i < times; i++) await new Promise<void>((done) => setTimeout(done, 0));
}

export class FakeStorage implements KeyValueArea {
  readonly data = new Map<string, unknown>();
  failGet = false;
  failSet = false;
  sets = 0;

  async get(keys: string[]): Promise<Record<string, unknown>> {
    if (this.failGet) throw new Error("storage get failed");
    const out: Record<string, unknown> = {};
    for (const key of keys) if (this.data.has(key)) out[key] = structuredClone(this.data.get(key));
    return out;
  }

  async set(items: Record<string, unknown>): Promise<void> {
    if (this.failSet) throw new Error("storage set failed");
    this.sets++;
    for (const [key, value] of Object.entries(items)) {
      // What storage keeps is JSON: round trip it so a Map or a class would show up as a bug.
      this.data.set(key, JSON.parse(JSON.stringify(value)));
    }
  }

  dump(): string {
    return JSON.stringify([...this.data]);
  }
}

export class Clock {
  ms = 1_800_000_000_000;
  now = (): number => this.ms;
  get sec(): number {
    return Math.floor(this.ms / 1000);
  }
  advance(seconds: number): void {
    this.ms += seconds * 1000;
  }
}

export interface Setup {
  service: Service;
  /** A new service over the same storage, as after the worker was stopped and restarted. */
  restart: () => Service;
  storage: FakeStorage;
  clock: Clock;
  calls: Call[];
  handler: { current: Handler };
  settings: { current: Settings; set: (patch: Partial<Settings>) => void };
}

export function setup(
  options: {
    settings?: Partial<Settings>;
    handler?: Handler;
    limits?: Partial<Limits>;
    storage?: FakeStorage;
  } = {},
): Setup {
  const storage = options.storage ?? new FakeStorage();
  const clock = new Clock();
  const handler = {
    current:
      options.handler ??
      ((call: Call): Response => {
        throw new Error(`unexpected request ${call.method} ${call.url}`);
      }),
  };
  const net = createFetch((call) => handler.current(call));
  const settings = {
    current: { ...DEFAULT_SETTINGS, serverUrl: SERVER, token: TOKEN, ...options.settings },
    set(patch: Partial<Settings>): void {
      settings.current = { ...settings.current, ...patch };
    },
  };
  const boot = (): Service =>
    createService({
      fetch: net.fetch,
      storage,
      now: clock.now,
      loadSettings: async () => settings.current,
      limits: options.limits,
    });
  return {
    service: boot(),
    restart: boot,
    storage,
    clock,
    calls: net.calls,
    handler,
    settings,
  };
}

export async function keyOf(videoId: string): Promise<string> {
  return (await hashVideoId(videoId)).entryKey;
}

export async function prefixOf(videoId: string): Promise<string> {
  return (await hashVideoId(videoId)).prefix;
}

/** Made-up 11 character ids: `vid(1)` is "v0000000001". */
export function vid(n: number): string {
  return `v${String(n).padStart(10, "0")}`;
}

/** `count` different made-up ids whose hashes share the 4 character prefix. */
export async function collidingIds(count = 2): Promise<string[]> {
  const seen = new Map<string, string[]>();
  for (let i = 1; i < 400_000; i++) {
    const id = vid(i);
    const prefix = await prefixOf(id);
    const group = [...(seen.get(prefix) ?? []), id];
    if (group.length === count) return group;
    seen.set(prefix, group);
  }
  throw new Error("no collision found");
}

export const EMPTY_BUCKET = { v: 1, entries: {} };
