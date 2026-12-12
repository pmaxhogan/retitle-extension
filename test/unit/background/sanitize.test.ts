import { describe, expect, it } from "vitest";
import { MAX_TITLE_LENGTH, sanitizeTitle } from "../../../src/background/sanitize.ts";

describe("sanitizeTitle", () => {
  it("keeps a plain title as it is", () => {
    expect(sanitizeTitle("How a neural network recognises digits")).toBe(
      "How a neural network recognises digits",
    );
  });

  it("trims and collapses white space, and turns control characters into spaces", () => {
    expect(sanitizeTitle("  one\n\ntwo\tthree\u0000four\u2028five  ")).toBe(
      "one two three four five",
    );
  });

  it("drops direction overrides and zero width marks", () => {
    expect(sanitizeTitle("a\u202Eb\u200Bc\u2066d\uFEFFe\u200Ef")).toBe("abcdef");
  });

  it("does not touch markup: the page shows it as text", () => {
    expect(sanitizeTitle("<b>bold</b> & more")).toBe("<b>bold</b> & more");
  });

  it("keeps emoji sequences whole", () => {
    expect(sanitizeTitle("Family \u{1F468}\u200D\u{1F469}")).toBe(
      "Family \u{1F468}\u200D\u{1F469}",
    );
  });

  it("refuses what is not a string, is empty or is absurdly long", () => {
    expect(sanitizeTitle(null)).toBeNull();
    expect(sanitizeTitle(42)).toBeNull();
    expect(sanitizeTitle({ title: "x" })).toBeNull();
    expect(sanitizeTitle("")).toBeNull();
    expect(sanitizeTitle(" \n\t ")).toBeNull();
    expect(sanitizeTitle("\u202E\u200B")).toBeNull();
    expect(sanitizeTitle("x".repeat(MAX_TITLE_LENGTH))).toHaveLength(MAX_TITLE_LENGTH);
    expect(sanitizeTitle("x".repeat(MAX_TITLE_LENGTH + 1))).toBeNull();
    expect(sanitizeTitle("x".repeat(MAX_TITLE_LENGTH * 4 + 1))).toBeNull();
  });
});
