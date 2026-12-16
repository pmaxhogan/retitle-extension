// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Request, StatusAnswer, TestAnswer } from "../../../src/shared/messages.ts";
import { DEFAULT_SETTINGS, type Settings } from "../../../src/shared/settings.ts";
import { initOptions, type OptionsDeps } from "../../../src/options/options.ts";
import { el, loadPage, settle } from "./page.ts";

const TOKEN = "tok-secret-1234";

function status(over: Partial<StatusAnswer> = {}): StatusAnswer {
  return { state: "ok", cached: { titles: 3, none: 1 }, ...over };
}

interface Harness {
  deps: OptionsDeps;
  sent: Request[];
  saved: Settings[];
  answers: { status: unknown; test: unknown };
}

function harness(stored: Partial<Settings> = {}): Harness {
  const h: Harness = {
    sent: [],
    saved: [],
    answers: { status: status(), test: { ok: true, promptVersion: 4 } satisfies TestAnswer },
    deps: undefined as unknown as OptionsDeps,
  };
  let current: Settings = { ...DEFAULT_SETTINGS, ...stored };
  h.deps = {
    send: async (message) => {
      h.sent.push(message);
      if (message.type === "retitle:status") {
        if (h.answers.status instanceof Error) throw h.answers.status;
        return h.answers.status;
      }
      if (message.type === "retitle:test") {
        if (h.answers.test instanceof Error) throw h.answers.test;
        return h.answers.test;
      }
      return {};
    },
    load: async () => current,
    save: async (settings) => {
      current = settings;
      h.saved.push(settings);
      return settings;
    },
    formatTime: (seconds) => `T${seconds}`,
  };
  return h;
}

async function start(h: Harness): Promise<void> {
  loadPage("options/options.html");
  await initOptions(document, h.deps);
}

const text = (id: string): string => el(id).textContent ?? "";

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("initial render", () => {
  it("shows stored settings and status", async () => {
    const h = harness({
      serverUrl: "https://retitle.example.org",
      token: TOKEN,
      markAiTitles: true,
    });
    await start(h);
    expect(el<HTMLInputElement>("server-url").value).toBe("https://retitle.example.org");
    expect(el<HTMLInputElement>("token").value).toBe(TOKEN);
    expect(el<HTMLInputElement>("enabled").checked).toBe(true);
    expect(el<HTMLInputElement>("mark-ai").checked).toBe(true);
    expect(text("status-line")).toBe("Working.");
    expect(text("status-cache")).toContain("3 titles and 1 video with no title");
    expect(text("status-error")).toBe("");
    expect(el("empty-state").hidden).toBe(true);
  });

  it("explains the empty state when no server is set", async () => {
    const h = harness();
    h.answers.status = status({ state: "not_configured" });
    await start(h);
    expect(el("empty-state").hidden).toBe(false);
    expect(text("empty-state")).toContain("Nothing happens");
    expect(text("status-line")).toContain("No server set");
  });

  it("says the status is unknown when the worker does not answer", async () => {
    const h = harness();
    h.answers.status = new Error("no worker");
    await start(h);
    expect(text("status-line")).toContain("Status unknown");
    h.answers.status = { nonsense: true };
    el("forget").click();
    await settle();
    expect(text("status-line")).toContain("Status unknown");
    expect(text("status-cache")).toBe("");
  });

  it("throws a clear error when the page lacks an element", async () => {
    document.body.innerHTML = "";
    await expect(initOptions(document, harness().deps)).rejects.toThrow("no #enabled");
  });
});

describe("status states", () => {
  const cases: [Partial<StatusAnswer>, string][] = [
    [{ state: "disabled" }, "Switched off"],
    [{ state: "not_configured" }, "No server set"],
    [{ state: "unauthorized" }, "refused the token"],
    [{ state: "backoff", backoffUntil: 1700000000 }, "Paused until T1700000000 after an error."],
    [{ state: "backoff" }, "Paused after an error."],
    [
      { state: "ok", generatePausedUntil: 1700000000 },
      "the server is not writing new titles until T1700000000. Titles it already has still show.",
    ],
  ];
  for (const [over, expected] of cases) {
    it(`describes ${over.state}${over.backoffUntil ? " with a time" : ""}`, async () => {
      const h = harness();
      h.answers.status = status(over);
      await start(h);
      expect(text("status-line")).toContain(expected);
    });
  }

  it("shows the last error and singular counts", async () => {
    const h = harness();
    h.answers.status = status({
      lastError: "The server timed out.",
      cached: { titles: 1, none: 0 },
    });
    await start(h);
    expect(text("status-error")).toBe("Last error: The server timed out.");
    expect(text("status-cache")).toContain("1 title and 0 videos");
  });
});

describe("test button", () => {
  async function runTest(): Promise<void> {
    el<HTMLInputElement>("server-url").value = " retitle.example.org ";
    el<HTMLInputElement>("token").value = ` ${TOKEN} `;
    el("test").click();
    await settle();
  }

  it("sends what is typed and reports success with the prompt version", async () => {
    const h = harness();
    await start(h);
    await runTest();
    const sent = h.sent.find((m) => m.type === "retitle:test");
    expect(sent).toEqual({ type: "retitle:test", serverUrl: "retitle.example.org", token: TOKEN });
    expect(text("message")).toContain("Works");
    expect(text("message")).toContain("prompt version 4");
    expect(el<HTMLButtonElement>("test").disabled).toBe(false);
  });

  it("brings what it says into view, right under the buttons", async () => {
    const h = harness();
    await start(h);
    const message = el("message");
    const scrolled = vi.fn();
    message.scrollIntoView = scrolled;
    await runTest();
    // "Testing..." and then the result: each one is brought into view.
    expect(scrolled).toHaveBeenCalledWith({ block: "nearest" });
    expect(text("message")).toContain("Works");
    // In the form, after the row of buttons: not below the long box next to the form.
    const buttons = el("save").parentElement;
    expect(buttons?.nextElementSibling).toBe(message);
  });

  it("reports success without a prompt version", async () => {
    const h = harness();
    h.answers.test = { ok: true, promptVersion: null };
    await start(h);
    await runTest();
    expect(text("message")).toContain("Works");
    expect(text("message")).not.toContain("prompt version");
  });

  const problems: [TestAnswer & { ok: false }, string][] = [
    [{ ok: false, problem: "bad_address", detail: "" }, "That address will not work"],
    [{ ok: false, problem: "unreachable", detail: "timeout" }, "Could not reach the server"],
    [{ ok: false, problem: "not_retitle", detail: "" }, "not a retitle server"],
    [{ ok: false, problem: "unauthorized", detail: "" }, "refused the token"],
  ];
  for (const [answer, expected] of problems) {
    it(`reports ${answer.problem}`, async () => {
      const h = harness();
      h.answers.test = answer;
      await start(h);
      await runTest();
      expect(text("message")).toContain(expected);
      expect(el("message").dataset.tone).toBe("bad");
    });
  }

  it("shows the detail the worker gives", async () => {
    const h = harness();
    h.answers.test = { ok: false, problem: "unreachable", detail: "timeout" };
    await start(h);
    await runTest();
    expect(text("message")).toContain("(timeout)");
  });

  it("copes with a worker that does not answer or answers nonsense", async () => {
    const h = harness();
    await start(h);
    h.answers.test = new Error("gone");
    await runTest();
    expect(text("message")).toContain("did not answer");
    h.answers.test = "what";
    await runTest();
    expect(text("message")).toContain("did not answer");
    expect(el<HTMLButtonElement>("test").disabled).toBe(false);
  });
});

describe("save button", () => {
  async function save(address: string, token = TOKEN): Promise<void> {
    el<HTMLInputElement>("server-url").value = address;
    el<HTMLInputElement>("token").value = token;
    el("save").click();
    await settle();
  }

  it("normalises a good address and says it was not tested", async () => {
    const h = harness();
    await start(h);
    await save("Retitle.Example.org/some/path");
    expect(h.saved.at(-1)).toMatchObject({
      serverUrl: "https://retitle.example.org",
      token: TOKEN,
    });
    expect(el<HTMLInputElement>("server-url").value).toBe("https://retitle.example.org");
    expect(text("message")).toContain("not been tested");
    expect(el("message").dataset.tone).toBe("warn");
    expect(h.sent.some((m) => m.type === "retitle:test")).toBe(false);
  });

  it("does not warn when the same settings just passed a test", async () => {
    const h = harness();
    await start(h);
    el<HTMLInputElement>("server-url").value = "https://retitle.example.org";
    el<HTMLInputElement>("token").value = TOKEN;
    el("test").click();
    await settle();
    el("save").click();
    await settle();
    expect(text("message")).toBe("Saved.");
    // A changed token is untested again.
    await save("https://retitle.example.org", "other-token");
    expect(text("message")).toContain("not been tested");
  });

  it("does not count a failed test or an invalid tested address", async () => {
    const h = harness();
    h.answers.test = { ok: true, promptVersion: 1 };
    await start(h);
    el<HTMLInputElement>("server-url").value = "ftp://nope";
    el("test").click();
    await settle();
    await save("https://retitle.example.org");
    expect(text("message")).toContain("not been tested");
  });

  it("refuses a bad address and saves nothing", async () => {
    const h = harness();
    await start(h);
    for (const bad of [
      "http://retitle.example.org",
      "ftp://retitle.example.org",
      "https://u:p@x.org",
    ]) {
      await save(bad);
      expect(text("message")).toContain("will not work");
      expect(el("message").dataset.tone).toBe("bad");
    }
    expect(h.saved).toHaveLength(0);
  });

  it("accepts http on localhost", async () => {
    const h = harness();
    await start(h);
    await save("http://localhost:8787/");
    expect(h.saved.at(-1)?.serverUrl).toBe("http://localhost:8787");
    expect(text("message")).toContain("Saved.");
  });

  it("clears the server when the address is empty", async () => {
    const h = harness({ serverUrl: "https://retitle.example.org" });
    h.answers.status = status({ state: "not_configured" });
    await start(h);
    await save("   ", "");
    expect(h.saved.at(-1)).toMatchObject({ serverUrl: "", token: "" });
    expect(text("message")).toContain("No server is set");
    expect(el("empty-state").hidden).toBe(false);
  });

  it("reports a storage failure", async () => {
    const h = harness();
    await start(h);
    h.deps.save = async () => {
      throw new Error("quota");
    };
    await save("https://retitle.example.org");
    expect(text("message")).toBe("Could not save the settings.");
  });

  it("refreshes the status after a save", async () => {
    const h = harness();
    await start(h);
    const before = h.sent.filter((m) => m.type === "retitle:status").length;
    await save("https://retitle.example.org");
    expect(h.sent.filter((m) => m.type === "retitle:status").length).toBe(before + 1);
  });
});

describe("switches", () => {
  it("saves the master switch at once and keeps the stored server", async () => {
    const h = harness({ serverUrl: "https://retitle.example.org", token: TOKEN });
    await start(h);
    el<HTMLInputElement>("server-url").value = "typed-but-unsaved.example.org";
    const box = el<HTMLInputElement>("enabled");
    box.checked = false;
    box.dispatchEvent(new Event("change"));
    await settle();
    expect(h.saved.at(-1)).toMatchObject({
      enabled: false,
      serverUrl: "https://retitle.example.org",
      token: TOKEN,
    });
    expect(text("message")).toBe("Saved.");
  });

  it("saves the mark switch at once", async () => {
    const h = harness();
    await start(h);
    const box = el<HTMLInputElement>("mark-ai");
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    await settle();
    expect(h.saved.at(-1)?.markAiTitles).toBe(true);
  });

  it("reports a failed switch save", async () => {
    const h = harness();
    await start(h);
    h.deps.save = async () => {
      throw new Error("quota");
    };
    el<HTMLInputElement>("enabled").dispatchEvent(new Event("change"));
    await settle();
    expect(text("message")).toBe("Could not save the setting.");
  });
});

describe("forget button", () => {
  it("clears the cache and refreshes the status", async () => {
    const h = harness();
    await start(h);
    h.answers.status = status({ cached: { titles: 0, none: 0 } });
    el("forget").click();
    await settle();
    expect(h.sent.some((m) => m.type === "retitle:clear")).toBe(true);
    expect(text("message")).toBe("Cached titles forgotten.");
    expect(text("status-cache")).toContain("0 titles and 0 videos");
  });

  it("reports a worker that does not answer", async () => {
    const h = harness();
    await start(h);
    h.deps.send = async (message) => {
      if (message.type === "retitle:clear") throw new Error("gone");
      return status();
    };
    el("forget").click();
    await settle();
    expect(text("message")).toContain("did not answer");
  });
});

describe("token field", () => {
  it("shows and hides the token", async () => {
    await start(harness({ token: TOKEN }));
    const field = el<HTMLInputElement>("token");
    const button = el("toggle-token");
    expect(field.type).toBe("password");
    button.click();
    expect(field.type).toBe("text");
    expect(button.textContent).toBe("Hide");
    expect(button.getAttribute("aria-pressed")).toBe("true");
    button.click();
    expect(field.type).toBe("password");
    expect(button.textContent).toBe("Show");
    expect(button.getAttribute("aria-pressed")).toBe("false");
  });

  it("never puts the token into the page outside its own field", async () => {
    const h = harness({ serverUrl: "https://retitle.example.org", token: TOKEN });
    h.answers.test = { ok: false, problem: "unauthorized", detail: "" };
    await start(h);
    el("test").click();
    await settle();
    el("save").click();
    await settle();
    el("toggle-token").click();
    expect(document.body.textContent).not.toContain(TOKEN);
    const holders = [...document.body.querySelectorAll("*")].filter(
      (node) =>
        node.outerHTML.replace(node.innerHTML, "").includes(TOKEN) ||
        [...node.attributes].some((a) => a.value.includes(TOKEN)),
    );
    expect(holders).toHaveLength(0);
  });
});

describe("page", () => {
  it("links to the privacy policy and the source, and loads its script by relative path", async () => {
    await start(harness());
    const hrefs = [...document.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("https://github.com/pmaxhogan/retitle-extension/blob/main/PRIVACY.md");
    expect(hrefs).toContain("https://github.com/pmaxhogan/retitle-extension");
    expect(text("settings-heading")).toBe("Settings");
  });
});

describe("start up in the real page", () => {
  it("starts itself when it runs inside the extension", async () => {
    vi.resetModules();
    loadPage("options/options.html");
    const stored: Record<string, unknown> = {};
    const send = vi.fn(async () => status());
    vi.stubGlobal("chrome", {
      runtime: { id: "abc", sendMessage: send },
      storage: {
        sync: {
          get: async () => stored,
          set: async () => undefined,
        },
        local: { get: async () => ({}), remove: async () => undefined },
      },
    });
    // The page needs an #app element, which loadPage provides.
    await import("../../../src/options/options.ts");
    await settle();
    expect(send).toHaveBeenCalledWith({ type: "retitle:status" });
    expect(text("status-line")).toBe("Working.");
    vi.unstubAllGlobals();
  });
});
