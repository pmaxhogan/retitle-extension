import { describe, expect, it, vi } from "vitest";
import { register, type ChromeEvents } from "../../../src/background/wiring.ts";
import type { Service } from "../../../src/background/service.ts";
import { settle } from "./helpers.ts";

type Listener = Parameters<ChromeEvents["runtime"]["onMessage"]["addListener"]>[0];
type Changed = Parameters<ChromeEvents["storage"]["onChanged"]["addListener"]>[0];

function fakeService(overrides: Partial<Service> = {}): Service {
  return {
    getTitle: vi.fn(async () => ({ kind: "title" as const, title: "T" })),
    status: vi.fn(async () => ({ state: "ok" as const, cached: { titles: 1, none: 2 } })),
    test: vi.fn(async () => ({ ok: true as const, promptVersion: 1 })),
    clear: vi.fn(async () => ({ state: "ok" as const, cached: { titles: 0, none: 0 } })),
    settingsChanged: vi.fn(),
    flush: vi.fn(async () => undefined),
    ...overrides,
  };
}

function wire(service: Service): { message: Listener; changed: Changed } {
  let message: Listener | undefined;
  let changed: Changed | undefined;
  register(
    {
      runtime: { onMessage: { addListener: (l) => void (message = l) } },
      storage: { onChanged: { addListener: (l) => void (changed = l) } },
    },
    service,
  );
  return { message: message!, changed: changed! };
}

describe("register", () => {
  it("answers each request asynchronously and returns true to keep the channel open", async () => {
    const service = fakeService();
    const { message } = wire(service);
    const send = vi.fn();
    expect(message({ type: "retitle:get", videoId: "v0000000001" }, {}, send)).toBe(true);
    expect(send).not.toHaveBeenCalled();
    await settle(2);
    expect(send).toHaveBeenCalledWith({ kind: "title", title: "T" });
    expect(service.getTitle).toHaveBeenCalledWith("v0000000001");

    const status = vi.fn();
    expect(message({ type: "retitle:status" }, {}, status)).toBe(true);
    await settle(2);
    expect(status).toHaveBeenCalledWith({ state: "ok", cached: { titles: 1, none: 2 } });

    const test = vi.fn();
    expect(
      message({ type: "retitle:test", serverUrl: "https://x.example.org", token: "t" }, {}, test),
    ).toBe(true);
    await settle(2);
    expect(test).toHaveBeenCalledWith({ ok: true, promptVersion: 1 });
    expect(service.test).toHaveBeenCalledWith("https://x.example.org", "t");

    const clear = vi.fn();
    expect(message({ type: "retitle:clear" }, {}, clear)).toBe(true);
    await settle(2);
    expect(clear).toHaveBeenCalledWith({ state: "ok", cached: { titles: 0, none: 0 } });
  });

  it("ignores a message that is not one of its requests", () => {
    const service = fakeService();
    const { message } = wire(service);
    const send = vi.fn();
    for (const other of [
      null,
      undefined,
      "retitle:get",
      5,
      {},
      { type: "other" },
      { type: "retitle:nope" },
    ]) {
      expect(message(other, {}, send)).toBe(false);
    }
    expect(send).not.toHaveBeenCalled();
    expect(service.getTitle).not.toHaveBeenCalled();
  });

  it("passes a missing field on for the service to refuse", async () => {
    const service = fakeService();
    const { message } = wire(service);
    message({ type: "retitle:get" }, {}, vi.fn());
    message({ type: "retitle:test" }, {}, vi.fn());
    await settle(2);
    expect(service.getTitle).toHaveBeenCalledWith(undefined);
    expect(service.test).toHaveBeenCalledWith(undefined, undefined);
  });

  it("still answers when the service rejects, and survives a closed channel", async () => {
    const service = fakeService({
      getTitle: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    const { message } = wire(service);
    const send = vi.fn();
    message({ type: "retitle:get", videoId: "v0000000001" }, {}, send);
    await settle(2);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ kind: "none" }));

    const closed = vi.fn(() => {
      throw new Error("The message port closed");
    });
    message({ type: "retitle:status" }, {}, closed);
    await settle(2);
    expect(closed).toHaveBeenCalled();
  });

  it("tells the service when the settings in local storage change, and only then", () => {
    const service = fakeService();
    const { changed } = wire(service);
    changed({ other: {} }, "local");
    changed({ settings: {} }, "session");
    changed({ settings: {} }, "sync");
    expect(service.settingsChanged).not.toHaveBeenCalled();
    changed({ settings: {}, other: {} }, "local");
    expect(service.settingsChanged).toHaveBeenCalledTimes(1);
  });
});
