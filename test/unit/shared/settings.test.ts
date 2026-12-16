import { describe, expect, it } from "vitest";

import {
  DEFAULT_SETTINGS,
  isConfigured,
  loadSettings,
  normaliseServerUrl,
  saveSettings,
  SETTINGS_KEY,
  withDefaults,
} from "../../../src/shared/settings.ts";

function memoryArea(initial: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = { ...initial };
  return {
    data,
    get: async (key: string) => ({ [key]: data[key] }),
    set: async (items: Record<string, unknown>) => {
      Object.assign(data, items);
    },
    remove: async (key: string) => {
      delete data[key];
    },
  } as unknown as Pick<chrome.storage.StorageArea, "get" | "set" | "remove"> & {
    data: Record<string, unknown>;
  };
}

describe("normaliseServerUrl", () => {
  it("keeps the origin of an https address and adds https when no scheme is given", () => {
    expect(normaliseServerUrl("https://retitle.example.org/")).toBe("https://retitle.example.org");
    expect(normaliseServerUrl("  retitle.example.org/v1/titles  ")).toBe(
      "https://retitle.example.org",
    );
    expect(normaliseServerUrl("https://retitle.example.org:8443/x?y=1")).toBe(
      "https://retitle.example.org:8443",
    );
  });

  it("takes plain http only on this computer", () => {
    expect(normaliseServerUrl("http://localhost:8787")).toBe("http://localhost:8787");
    expect(normaliseServerUrl("http://127.0.0.1:8787/")).toBe("http://127.0.0.1:8787");
    expect(normaliseServerUrl("http://retitle.example.org")).toBeNull();
  });

  it("refuses what is not a server address", () => {
    for (const bad of [
      "",
      "   ",
      "ftp://example.org",
      "https://user:pw@example.org",
      "https://",
      "chrome://x",
    ]) {
      expect(normaliseServerUrl(bad), bad).toBeNull();
    }
  });
});

describe("withDefaults", () => {
  it("answers the defaults for nothing, and for junk", () => {
    expect(withDefaults(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(withDefaults("junk")).toEqual(DEFAULT_SETTINGS);
    expect(withDefaults({ enabled: "yes", serverUrl: 5, token: 7, markAiTitles: null })).toEqual(
      DEFAULT_SETTINGS,
    );
  });

  it("keeps good values and cleans the addresses and the token", () => {
    expect(
      withDefaults({
        enabled: false,
        serverUrl: "retitle.example.org/",
        token: "  abc  ",
        markAiTitles: true,
      }),
    ).toEqual({
      enabled: false,
      serverUrl: "https://retitle.example.org",
      token: "abc",
      markAiTitles: true,
    });
    expect(withDefaults({ serverUrl: "http://elsewhere.example" }).serverUrl).toBe("");
  });
});

describe("stored settings", () => {
  it("round trip through a storage area, cleaned on the way in", async () => {
    const area = memoryArea();
    const legacy = memoryArea();
    expect(await loadSettings(area, legacy)).toEqual(DEFAULT_SETTINGS);
    expect(isConfigured(await loadSettings(area, legacy))).toBe(false);
    expect(area.data[SETTINGS_KEY]).toBeUndefined();

    const saved = await saveSettings(
      { ...DEFAULT_SETTINGS, serverUrl: "retitle.example.org", token: " t " },
      area,
    );
    expect(saved.serverUrl).toBe("https://retitle.example.org");
    expect(area.data[SETTINGS_KEY]).toEqual(saved);
    expect(await loadSettings(area, legacy)).toEqual(saved);
    expect(isConfigured(saved)).toBe(true);
  });

  it("move settings saved by an older version from local to sync, once", async () => {
    const area = memoryArea();
    const legacy = memoryArea({
      [SETTINGS_KEY]: { enabled: false, serverUrl: "retitle.example.org", token: "abc" },
    });
    const expected = {
      ...DEFAULT_SETTINGS,
      enabled: false,
      serverUrl: "https://retitle.example.org",
      token: "abc",
    };
    expect(await loadSettings(area, legacy)).toEqual(expected);
    expect(area.data[SETTINGS_KEY]).toEqual(expected);
    expect(SETTINGS_KEY in legacy.data).toBe(false);
  });

  it("prefer synced settings over anything left in local", async () => {
    const synced = { ...DEFAULT_SETTINGS, serverUrl: "https://retitle.example.org", token: "new" };
    const area = memoryArea({ [SETTINGS_KEY]: synced });
    const legacy = memoryArea({ [SETTINGS_KEY]: { ...synced, token: "old" } });
    expect(await loadSettings(area, legacy)).toEqual(synced);
    expect(legacy.data[SETTINGS_KEY]).toBeDefined();
  });
});
