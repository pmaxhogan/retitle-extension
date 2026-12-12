import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  ENTRY_KEY_LENGTH,
  hashVideoId,
  PREFIX_LENGTH,
  sha256Hex,
} from "../../../src/shared/hash.ts";

describe("hashing a video id", () => {
  it("matches SHA-256 of the id as UTF-8", async () => {
    const expected = createHash("sha256").update("aircAruvnKk", "utf8").digest("hex");
    expect(await sha256Hex("aircAruvnKk")).toBe(expected);
    const hash = await hashVideoId("aircAruvnKk");
    expect(hash.full).toBe(expected);
    expect(hash.prefix).toBe(expected.slice(0, 4));
    expect(hash.entryKey).toBe(expected.slice(0, 32));
    expect(PREFIX_LENGTH).toBe(4);
    expect(ENTRY_KEY_LENGTH).toBe(32);
  });

  it("is lowercase hex with leading zeros kept", async () => {
    expect(await sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
  });
});
