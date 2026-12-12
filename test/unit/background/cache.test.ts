import { describe, expect, it } from "vitest";
import { TitleCache } from "../../../src/background/cache.ts";
import { DEFAULT_LIMITS } from "../../../src/background/limits.ts";

const NOW = 1_800_000_000;
const key = (n: number): string => n.toString(16).padStart(32, "0");
const limits = { ...DEFAULT_LIMITS, maxTitles: 3, maxNones: 3, maxBuckets: 3, maxPending: 3 };

describe("TitleCache", () => {
  it("keeps a title until it expires", () => {
    const cache = new TitleCache(limits);
    cache.setTitle(key(1), "One", NOW);
    expect(cache.getTitle(key(1), NOW + limits.titleTtl - 1)).toBe("One");
    expect(cache.getTitle(key(1), NOW + limits.titleTtl)).toBeUndefined();
    expect(cache.counts(NOW)).toEqual({ titles: 0, none: 0 });
  });

  it("keeps a none until its retry time", () => {
    const cache = new TitleCache(limits);
    cache.setNone(key(1), NOW + 100);
    expect(cache.getNone(key(1), NOW + 99)).toBe(NOW + 100);
    expect(cache.getNone(key(1), NOW + 100)).toBeUndefined();
    expect(cache.getNone(key(2), NOW)).toBeUndefined();
  });

  it("a title replaces a none and the other way round, and either ends a pending wait", () => {
    const cache = new TitleCache(limits);
    cache.setNone(key(1), NOW + 100);
    cache.setPending(key(1), NOW + 5);
    cache.setTitle(key(1), "One", NOW);
    expect(cache.getNone(key(1), NOW)).toBeUndefined();
    expect(cache.getPending(key(1))).toBeUndefined();
    cache.setPending(key(1), NOW + 5);
    cache.setNone(key(1), NOW + 100);
    expect(cache.getTitle(key(1), NOW)).toBeUndefined();
    expect(cache.getPending(key(1))).toBeUndefined();
  });

  it("trims the oldest entry first, and a rewrite makes an entry the newest", () => {
    const cache = new TitleCache(limits);
    for (let i = 1; i <= 3; i++) cache.setTitle(key(i), `T${i}`, NOW);
    cache.setTitle(key(1), "T1 again", NOW);
    cache.setTitle(key(4), "T4", NOW);
    expect(cache.getTitle(key(2), NOW)).toBeUndefined();
    expect(cache.getTitle(key(1), NOW)).toBe("T1 again");
    expect(cache.getTitle(key(3), NOW)).toBe("T3");
    expect(cache.getTitle(key(4), NOW)).toBe("T4");
    for (let i = 11; i <= 15; i++) cache.setNone(key(i), NOW + 100);
    expect(cache.counts(NOW)).toEqual({ titles: 3, none: 3 });
    expect(cache.getNone(key(11), NOW)).toBeUndefined();
    for (let i = 21; i <= 25; i++) cache.setPending(key(i), NOW + 5);
    expect(cache.getPending(key(22))).toBeUndefined();
    expect(cache.getPending(key(23))).toBe(NOW + 5);
  });

  it("trusts a bucket for the bucket time only", () => {
    const cache = new TitleCache(limits);
    expect(cache.bucketFresh("ab12", NOW)).toBe(false);
    cache.markBucket("ab12", NOW);
    expect(cache.bucketFresh("ab12", NOW + limits.bucketTtl - 1)).toBe(true);
    expect(cache.bucketFresh("ab12", NOW + limits.bucketTtl)).toBe(false);
    expect(cache.bucketFresh("ab12", NOW - 1)).toBe(false);
    cache.dropBucket("ab12");
    expect(cache.bucketFresh("ab12", NOW)).toBe(false);
    for (const prefix of ["0001", "0002", "0003", "0004"]) cache.markBucket(prefix, NOW);
    expect(cache.bucketFresh("0001", NOW)).toBe(false);
    expect(cache.bucketFresh("0004", NOW)).toBe(true);
  });

  it("tracks and clears a pending wait", () => {
    const cache = new TitleCache(limits);
    cache.setPending(key(1), NOW + 5);
    expect(cache.getPending(key(1))).toBe(NOW + 5);
    cache.clearPending(key(1));
    expect(cache.getPending(key(1))).toBeUndefined();
  });

  it("clears everything", () => {
    const cache = new TitleCache(limits);
    cache.setTitle(key(1), "One", NOW);
    cache.setNone(key(2), NOW + 100);
    cache.markBucket("ab12", NOW);
    cache.setPending(key(3), NOW + 5);
    cache.clear();
    expect(cache.toJSON()).toEqual({ v: 1, titles: [], nones: [], buckets: [], pending: [] });
  });

  it("round trips through JSON, in order, dropping what expired", () => {
    const cache = new TitleCache(limits);
    cache.setTitle(key(1), "One", NOW);
    cache.setTitle(key(2), "Two", NOW - limits.titleTtl - 1);
    cache.setNone(key(3), NOW + 100);
    cache.setNone(key(4), NOW - 1);
    cache.markBucket("ab12", NOW);
    cache.markBucket("cd34", NOW - limits.bucketTtl - 1);
    cache.setPending(key(5), NOW + 5);
    cache.setPending(key(6), NOW - limits.pendingMax - 1);
    const copy = TitleCache.restore(JSON.parse(JSON.stringify(cache)), limits, NOW);
    expect(copy.toJSON()).toEqual({
      v: 1,
      titles: [[key(1), { title: "One", exp: NOW + limits.titleTtl }]],
      nones: [[key(3), NOW + 100]],
      buckets: [["ab12", NOW]],
      pending: [[key(5), NOW + 5]],
    });
  });

  it("restores nothing from garbage", () => {
    const empty = { v: 1, titles: [], nones: [], buckets: [], pending: [] };
    for (const raw of [
      undefined,
      null,
      "x",
      5,
      [],
      { v: 2 },
      { v: 1 },
      { v: 1, titles: "x", nones: {} },
    ]) {
      expect(TitleCache.restore(raw, limits, NOW).toJSON()).toEqual(empty);
    }
    const bad = {
      v: 1,
      titles: [
        "x",
        [key(1)],
        [key(1), null],
        [key(1), { title: "", exp: NOW + 10 }],
        [key(1), { title: "ok", exp: "soon" }],
        ["nope", { title: "ok", exp: NOW + 10 }],
        [7, { title: "ok", exp: NOW + 10 }],
      ],
      nones: [
        ["nope", NOW + 10],
        [key(1), "x"],
        [key(2), Number.NaN],
      ],
      buckets: [
        ["zzzz", NOW],
        ["ab12", "x"],
      ],
      pending: [
        ["nope", NOW],
        [key(1), null],
      ],
    };
    expect(TitleCache.restore(bad, limits, NOW).toJSON()).toEqual(empty);
  });

  it("holds restored data to the caps too", () => {
    const many = {
      v: 1,
      titles: [1, 2, 3, 4, 5].map((i) => [key(i), { title: `T${i}`, exp: NOW + 100 }]),
      nones: [],
      buckets: [],
      pending: [],
    };
    expect(TitleCache.restore(many, limits, NOW).counts(NOW).titles).toBe(3);
  });
});
