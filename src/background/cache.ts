/**
 * What the worker remembers: titles, videos known to have none, which look up buckets were
 * fetched lately, and videos the server is still working on. Keys are the 32 hex characters
 * of the video id's hash, never the id. Each map keeps insertion order, so trimming to the
 * cap drops the oldest entry first. Times are Unix seconds.
 */
import type { Limits } from "./limits.ts";
import { sanitizeTitle } from "./sanitize.ts";

export interface CacheSnapshot {
  v: 1;
  titles: Array<[string, { title: string; exp: number }]>;
  nones: Array<[string, number]>;
  buckets: Array<[string, number]>;
  pending: Array<[string, number]>;
}

type CacheLimits = Pick<
  Limits,
  "titleTtl" | "bucketTtl" | "maxTitles" | "maxNones" | "maxBuckets" | "maxPending" | "pendingMax"
>;

const KEY = /^[0-9a-f]{32}$/;
const PREFIX = /^[0-9a-f]{4}$/;

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function pairs(raw: unknown): unknown[][] {
  return Array.isArray(raw) ? raw.filter((pair): pair is unknown[] => Array.isArray(pair)) : [];
}

/** Set `key` as the newest entry, then drop the oldest ones above `cap`. */
function put<V>(map: Map<string, V>, key: string, value: V, cap: number): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > cap) {
    const oldest = map.keys().next();
    if (oldest.done) break;
    map.delete(oldest.value);
  }
}

export class TitleCache {
  private readonly titles = new Map<string, { title: string; exp: number }>();
  private readonly nones = new Map<string, number>();
  private readonly buckets = new Map<string, number>();
  private readonly pending = new Map<string, number>();

  constructor(private readonly limits: CacheLimits) {}

  /** Rebuild from what `toJSON` wrote. Anything malformed or expired is left out. */
  static restore(raw: unknown, limits: CacheLimits, now: number): TitleCache {
    const cache = new TitleCache(limits);
    if (typeof raw !== "object" || raw === null) return cache;
    const snapshot = raw as Partial<Record<keyof CacheSnapshot, unknown>>;
    if (snapshot.v !== 1) return cache;
    for (const [key, value] of pairs(snapshot.titles)) {
      const entry =
        typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
      const title = sanitizeTitle(entry.title);
      if (
        typeof key === "string" &&
        KEY.test(key) &&
        title !== null &&
        isTime(entry.exp) &&
        entry.exp > now
      ) {
        put(cache.titles, key, { title, exp: entry.exp }, limits.maxTitles);
      }
    }
    for (const [key, until] of pairs(snapshot.nones)) {
      if (typeof key === "string" && KEY.test(key) && isTime(until) && until > now) {
        put(cache.nones, key, until, limits.maxNones);
      }
    }
    for (const [prefix, at] of pairs(snapshot.buckets)) {
      if (
        typeof prefix === "string" &&
        PREFIX.test(prefix) &&
        isTime(at) &&
        at + limits.bucketTtl > now
      ) {
        put(cache.buckets, prefix, at, limits.maxBuckets);
      }
    }
    for (const [key, retryAt] of pairs(snapshot.pending)) {
      if (
        typeof key === "string" &&
        KEY.test(key) &&
        isTime(retryAt) &&
        retryAt + limits.pendingMax > now
      ) {
        put(cache.pending, key, retryAt, limits.maxPending);
      }
    }
    return cache;
  }

  toJSON(): CacheSnapshot {
    return {
      v: 1,
      titles: [...this.titles],
      nones: [...this.nones],
      buckets: [...this.buckets],
      pending: [...this.pending],
    };
  }

  getTitle(key: string, now: number): string | undefined {
    const entry = this.titles.get(key);
    if (entry === undefined) return undefined;
    if (entry.exp <= now) {
      this.titles.delete(key);
      return undefined;
    }
    return entry.title;
  }

  /** The time a `none` answer holds until, when it still holds. */
  getNone(key: string, now: number): number | undefined {
    const until = this.nones.get(key);
    if (until === undefined) return undefined;
    if (until <= now) {
      this.nones.delete(key);
      return undefined;
    }
    return until;
  }

  setTitle(key: string, title: string, now: number): void {
    this.nones.delete(key);
    this.pending.delete(key);
    put(this.titles, key, { title, exp: now + this.limits.titleTtl }, this.limits.maxTitles);
  }

  setNone(key: string, until: number): void {
    this.titles.delete(key);
    this.pending.delete(key);
    put(this.nones, key, until, this.limits.maxNones);
  }

  /** True when this prefix was looked up lately enough to trust "no entry". */
  bucketFresh(prefix: string, now: number): boolean {
    const at = this.buckets.get(prefix);
    return at !== undefined && now - at < this.limits.bucketTtl && now >= at;
  }

  markBucket(prefix: string, now: number): void {
    put(this.buckets, prefix, now, this.limits.maxBuckets);
  }

  dropBucket(prefix: string): void {
    this.buckets.delete(prefix);
  }

  /** When the server said to ask again, for a video it is still working on. */
  getPending(key: string): number | undefined {
    return this.pending.get(key);
  }

  setPending(key: string, retryAt: number): void {
    put(this.pending, key, retryAt, this.limits.maxPending);
  }

  clearPending(key: string): void {
    this.pending.delete(key);
  }

  counts(now: number): { titles: number; none: number } {
    let titles = 0;
    for (const entry of this.titles.values()) if (entry.exp > now) titles++;
    let none = 0;
    for (const until of this.nones.values()) if (until > now) none++;
    return { titles, none };
  }

  clear(): void {
    this.titles.clear();
    this.nones.clear();
    this.buckets.clear();
    this.pending.clear();
  }
}
