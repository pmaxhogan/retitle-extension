import { describe, expect, it } from "vitest";

import { isRequest, nowSeconds } from "../../../src/shared/messages.ts";

describe("isRequest", () => {
  it("knows the four request types and nothing else", () => {
    expect(isRequest({ type: "retitle:get", videoId: "aircAruvnKk" })).toBe(true);
    expect(isRequest({ type: "retitle:status" })).toBe(true);
    expect(isRequest({ type: "retitle:test", serverUrl: "", token: "" })).toBe(true);
    expect(isRequest({ type: "retitle:clear" })).toBe(true);
    expect(isRequest({ type: "other" })).toBe(false);
    expect(isRequest(null)).toBe(false);
    expect(isRequest("retitle:get")).toBe(false);
  });

  it("counts time in whole seconds", () => {
    const now = nowSeconds();
    expect(Number.isInteger(now)).toBe(true);
    expect(Math.abs(now - Date.now() / 1000)).toBeLessThan(2);
  });
});
