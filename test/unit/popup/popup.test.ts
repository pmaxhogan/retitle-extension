// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Request, StatusAnswer } from "../../../src/shared/messages.ts";
import { DEFAULT_SETTINGS, type Settings } from "../../../src/shared/settings.ts";
import { initPopup, type PopupDeps } from "../../../src/popup/popup.ts";
import { el, loadPage, settle } from "../options/page.ts";

function make(
  stored: Partial<Settings> = {},
  answer: unknown = { state: "ok", cached: { titles: 0, none: 0 } },
) {
  let current: Settings = { ...DEFAULT_SETTINGS, ...stored };
  const saved: Settings[] = [];
  const sent: Request[] = [];
  const openOptions = vi.fn();
  const state = { answer };
  const deps: PopupDeps = {
    send: async (message) => {
      sent.push(message);
      if (state.answer instanceof Error) throw state.answer;
      return state.answer;
    },
    load: async () => current,
    save: async (settings) => {
      current = settings;
      saved.push(settings);
      return settings;
    },
    formatTime: (seconds) => `T${seconds}`,
    openOptions,
  };
  return { deps, saved, sent, openOptions, state };
}

async function start(deps: PopupDeps): Promise<void> {
  loadPage("popup/popup.html");
  await initPopup(document, deps);
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("popup", () => {
  it("shows the switch and the status", async () => {
    const m = make({ enabled: false }, { state: "disabled", cached: { titles: 0, none: 0 } });
    await start(m.deps);
    expect(el<HTMLInputElement>("enabled").checked).toBe(false);
    expect(el("status-line").textContent).toContain("Switched off");
  });

  it("saves the switch at once, keeps the other settings and refreshes the status", async () => {
    const m = make({ serverUrl: "https://retitle.example.org", token: "t" });
    await start(m.deps);
    m.state.answer = { state: "disabled", cached: { titles: 0, none: 0 } } satisfies StatusAnswer;
    const box = el<HTMLInputElement>("enabled");
    box.checked = false;
    box.dispatchEvent(new Event("change"));
    await settle();
    expect(m.saved.at(-1)).toMatchObject({
      enabled: false,
      serverUrl: "https://retitle.example.org",
      token: "t",
    });
    expect(el("status-line").textContent).toContain("Switched off");
  });

  it("reports a failed save", async () => {
    const m = make();
    await start(m.deps);
    m.deps.save = async () => {
      throw new Error("quota");
    };
    el<HTMLInputElement>("enabled").dispatchEvent(new Event("change"));
    await settle();
    expect(el("status-line").textContent).toBe("Could not save the setting.");
  });

  it("opens the options page", async () => {
    const m = make();
    await start(m.deps);
    el("open-options").click();
    expect(m.openOptions).toHaveBeenCalledOnce();
  });

  it("shows paused-until in local time", async () => {
    const m = make(
      {},
      { state: "backoff", backoffUntil: 1700000000, cached: { titles: 0, none: 0 } },
    );
    await start(m.deps);
    expect(el("status-line").textContent).toBe("Paused until T1700000000 after an error.");
  });

  it("says so when the worker does not answer", async () => {
    const m = make({}, new Error("gone"));
    await start(m.deps);
    expect(el("status-line").textContent).toContain("Status unknown");
    expect(el("status-line").dataset.tone).toBe("bad");
  });

  it("throws a clear error when the page lacks an element", async () => {
    document.body.innerHTML = "";
    await expect(initPopup(document, make().deps)).rejects.toThrow("no #enabled");
  });

  it("starts itself when it runs inside the extension", async () => {
    vi.resetModules();
    loadPage("popup/popup.html");
    const send = vi.fn(async () => ({ state: "not_configured", cached: { titles: 0, none: 0 } }));
    const openOptionsPage = vi.fn(async () => undefined);
    vi.stubGlobal("chrome", {
      runtime: { id: "abc", sendMessage: send, openOptionsPage },
      storage: {
        sync: { get: async () => ({}), set: async () => undefined },
        local: { get: async () => ({}), remove: async () => undefined },
      },
    });
    await import("../../../src/popup/popup.ts");
    await settle();
    expect(el("status-line").textContent).toContain("No server set");
    el("open-options").click();
    expect(openOptionsPage).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });
});
