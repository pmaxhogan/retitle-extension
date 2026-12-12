// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { ROOT_MARGIN } from "../../../src/content/visibility.ts";
import { SETTINGS_KEY } from "../../../src/shared/settings.ts";
import { byCase, loadFixture, ours, shownText, tick } from "./helpers.ts";

/** An IntersectionObserver that reports every observed element as on screen at once. */
class FakeIntersectionObserver {
  static last: FakeIntersectionObserver | null = null;
  readonly observed = new Set<Element>();
  disconnected = false;
  constructor(
    private readonly callback: IntersectionObserverCallback,
    readonly options?: IntersectionObserverInit,
  ) {
    FakeIntersectionObserver.last = this;
  }
  observe(target: Element): void {
    this.observed.add(target);
    this.callback(
      [{ target, isIntersecting: true } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
  unobserve(target: Element): void {
    this.observed.delete(target);
  }
  disconnect(): void {
    this.disconnected = true;
    this.observed.clear();
  }
}

type Listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => void;

function stubChrome(stored: unknown, sendMessage: (message: unknown) => Promise<unknown>) {
  const listeners: Listener[] = [];
  vi.stubGlobal("chrome", {
    runtime: { sendMessage: vi.fn(sendMessage) },
    storage: {
      local: { get: vi.fn(async () => ({ [SETTINGS_KEY]: stored })) },
      onChanged: { addListener: (fn: Listener) => listeners.push(fn) },
    },
  });
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
  return listeners;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) await tick();
  await new Promise((resolve) => setTimeout(resolve, 150));
  await tick();
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("content script entry", () => {
  it("wires settings, the worker and visibility into the controller", async () => {
    loadFixture("home.html");
    const settings = { enabled: true, serverUrl: "https://retitle.example.org", token: "" };
    const listeners = stubChrome(settings, async (message) => {
      const { videoId } = message as { videoId: string };
      return { kind: "title", title: `Title of ${videoId}` };
    });
    await import("../../../src/content/index.ts");
    await settle();

    const sendMessage = (globalThis as unknown as { chrome: typeof chrome }).chrome.runtime
      .sendMessage as unknown as ReturnType<typeof vi.fn>;
    expect(sendMessage).toHaveBeenCalledWith({ type: "retitle:get", videoId: "aaaaaaaaaa1" });
    expect(shownText(byCase("plain"))).toBe("Title of aaaaaaaaaa1");
    expect(FakeIntersectionObserver.last?.options?.rootMargin).toBe(ROOT_MARGIN);

    // Another storage area, or another key, changes nothing.
    listeners[0]!({ [SETTINGS_KEY]: { newValue: { enabled: false } } }, "sync");
    listeners[0]!({ other: { newValue: 1 } }, "local");
    expect(ours()).toHaveLength(2);

    listeners[0]!({ [SETTINGS_KEY]: { newValue: { ...settings, enabled: false } } }, "local");
    expect(ours()).toHaveLength(0);
    expect(FakeIntersectionObserver.last?.disconnected).toBe(true);
  });

  it("leaves the page alone when the settings cannot be read", async () => {
    loadFixture("home.html");
    stubChrome(null, async () => ({ kind: "title", title: "never" }));
    const { chrome: stub } = globalThis as unknown as { chrome: typeof chrome };
    (stub.storage.local.get as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("no storage"),
    );
    const before = document.body.innerHTML;
    await import("../../../src/content/index.ts");
    await settle();
    expect(document.body.innerHTML).toBe(before);
    expect(stub.runtime.sendMessage).not.toHaveBeenCalled();
  });
});
