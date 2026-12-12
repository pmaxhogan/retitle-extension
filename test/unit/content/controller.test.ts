// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { Controller, TIMING, type VisibilityFactory } from "../../../src/content/controller.ts";
import { CARD_SELECTOR } from "../../../src/content/page.ts";
import type { Settings } from "../../../src/shared/settings.ts";
import {
  bodyWithoutOurs,
  byCase,
  FakeClock,
  loadFixture,
  ON,
  ours,
  shownText,
  tick,
} from "./helpers.ts";

const HOME = "https://www.youtube.com/";
const WATCH = "https://www.youtube.com/watch?v=dddddddddd1";

type Answerer = (videoId: string) => unknown;

interface Harness {
  ctrl: Controller;
  clock: FakeClock;
  ask: ReturnType<typeof vi.fn<(videoId: string) => Promise<unknown>>>;
  observed: Set<Element>;
  setVisible(el: Element, visible?: boolean): void;
  showAll(): void;
  setHref(href: string): void;
  /** Let observers run, then move the clock (one batch by default). */
  settle(ms?: number): Promise<void>;
  asked(): string[];
}

let live: Controller[] = [];

afterEach(() => {
  for (const ctrl of live) ctrl.destroy();
  live = [];
});

function harness(
  fixture: string,
  href: string,
  answer: Answerer = (id) => ({ kind: "title", title: `AI title for ${id}` }),
  settings: Settings = ON,
): Harness {
  loadFixture(fixture);
  const clock = new FakeClock();
  const observed = new Set<Element>();
  let onChange: (el: Element, visible: boolean) => void = () => undefined;
  const visibility: VisibilityFactory = (cb) => {
    onChange = cb;
    return {
      observe: (el) => observed.add(el),
      unobserve: (el) => observed.delete(el),
      disconnect: () => observed.clear(),
    };
  };
  let page = href;
  const ask = vi.fn(async (videoId: string) => answer(videoId));
  const ctrl = new Controller({
    doc: document,
    pageHref: () => page,
    ask,
    now: () => clock.now,
    setTimer: clock.set,
    clearTimer: clock.clear,
    visibility,
    MutationObserver,
  });
  live.push(ctrl);
  ctrl.applySettings(settings);
  return {
    ctrl,
    clock,
    ask,
    observed,
    setVisible: (el, visible = true) => onChange(el, visible),
    showAll: () => {
      for (const el of Array.from(document.querySelectorAll(CARD_SELECTOR))) onChange(el, true);
    },
    setHref: (next) => {
      page = next;
    },
    settle: async (ms = TIMING.batchMs) => {
      await tick();
      clock.advance(ms);
      await tick();
    },
    asked: () => ask.mock.calls.map((call) => call[0]),
  };
}

describe("cards without DeArrow", () => {
  it("asks only about cards on screen, once, and shows the title in its own element", async () => {
    const h = harness("home.html", HOME);
    const before = bodyWithoutOurs();
    await h.settle();
    expect(h.ask).not.toHaveBeenCalled();

    h.setVisible(byCase("plain"));
    await h.settle();
    expect(h.asked()).toEqual(["aaaaaaaaaa1"]);
    const card = byCase("plain");
    const [el] = ours(card);
    expect(el).toBeDefined();
    expect(shownText(card)).toBe("AI title for aaaaaaaaaa1");
    expect(el!.getAttribute("title")).toBe("I TRIED THE WORST BREAD");
    expect(el!.previousElementSibling?.textContent).toBe("I TRIED THE WORST BREAD");
    expect(bodyWithoutOurs()).toBe(before);

    h.setVisible(card, false);
    h.setVisible(card);
    await h.settle();
    expect(h.asked()).toEqual(["aaaaaaaaaa1"]);
  });

  it("never asks about collections, Shorts, live, channels, ads or untitled cards", async () => {
    const h = harness("home.html", HOME);
    await h.settle();
    h.showAll();
    await h.settle();
    expect(h.asked().sort()).toEqual(["aaaaaaaaaa1", "aaaaaaaaaa2"]);
    expect(ours()).toHaveLength(2);
    expect(h.observed.has(byCase("short"))).toBe(false);
  });

  it("covers search, playlist, watch sidebar and the older renderers", async () => {
    for (const [fixture, ids] of [
      ["search.html", ["cccccccccc1", "cccccccccc2"]],
      ["playlist.html", ["eeeeeeeeee1", "eeeeeeeeee2"]],
      ["legacy.html", ["ffffffffff1", "ffffffffff2", "ffffffffff3"]],
    ] as const) {
      const h = harness(fixture, HOME);
      await h.settle();
      h.showAll();
      await h.settle(TIMING.graceMs);
      // The community title on search is DeArrow's: it is never asked about.
      expect(h.asked().sort()).toEqual(ids.filter((id) => id !== "cccccccccc2"));
      h.ctrl.destroy();
    }
  });

  it("drops a title at once when YouTube recycles the card, then asks for the new video", async () => {
    const h = harness("home.html", HOME);
    await h.settle();
    const card = byCase("plain");
    h.setVisible(card);
    await h.settle();
    expect(ours(card)).toHaveLength(1);

    for (const a of Array.from(card.querySelectorAll("a"))) {
      a.setAttribute("href", "/watch?v=aaaaaaaaaa3");
    }
    await tick();
    // Gone in the mutation callback, before the batch runs.
    expect(ours(card)).toHaveLength(0);
    await h.settle();
    expect(h.asked()).toEqual(["aaaaaaaaaa1", "aaaaaaaaaa3"]);
    expect(shownText(card)).toBe("AI title for aaaaaaaaaa3");
  });

  it("follows a re-rendered title text and a replaced title element", async () => {
    const h = harness("home.html", HOME);
    await h.settle();
    const card = byCase("plain");
    h.setVisible(card);
    await h.settle();
    const original = card.querySelector(".ytAttributedStringHost:not(.retitle-title)")!;
    original.textContent = "I tried the worst bread (part 2)";
    await tick();
    expect(ours(card)).toHaveLength(0);
    await h.settle();
    expect(ours(card)[0]!.getAttribute("title")).toBe("I tried the worst bread (part 2)");

    const replacement = original.cloneNode(true) as Element;
    original.replaceWith(replacement);
    await h.settle();
    expect(ours(card)).toHaveLength(1);
    expect(ours(card)[0]!.previousElementSibling).toBe(replacement);
    expect(h.asked()).toEqual(["aaaaaaaaaa1"]);
  });

  it("puts our title back when something removes it", async () => {
    const h = harness("home.html", HOME);
    await h.settle();
    const card = byCase("plain");
    h.setVisible(card);
    await h.settle();
    ours(card)[0]!.remove();
    await h.settle();
    expect(ours(card)).toHaveLength(1);
  });

  it("forgets cards that leave the page", async () => {
    const h = harness("home.html", HOME);
    await h.settle();
    const card = byCase("plain");
    expect(h.observed.has(card)).toBe(true);
    card.remove();
    await h.settle();
    expect(h.observed.has(card)).toBe(false);
  });

  it("watches the first child of a card that has no box of its own", async () => {
    loadFixture("home.html");
    const style = document.createElement("style");
    style.textContent = "yt-lockup-view-model { display: contents; }";
    document.head.append(style);
    const html = document.documentElement.innerHTML;
    const h = harness("home.html", HOME);
    document.documentElement.innerHTML = html;
    h.ctrl.applySettings({ ...ON, enabled: false });
    h.ctrl.applySettings(ON);
    await h.settle();
    const card = byCase("plain");
    const box = card.firstElementChild!;
    expect(h.observed.has(box)).toBe(true);
    expect(h.observed.has(card)).toBe(false);
    h.setVisible(box);
    await h.settle();
    expect(h.asked()).toEqual(["aaaaaaaaaa1"]);
    card.remove();
    await h.settle();
    expect(h.observed.has(box)).toBe(false);
  });

  it("finds cards added later", async () => {
    const h = harness("home.html", HOME);
    await h.settle();
    const added = byCase("plain").cloneNode(true) as Element;
    added.setAttribute("data-case", "added");
    for (const a of Array.from(added.querySelectorAll("a"))) {
      a.setAttribute("href", "/watch?v=aaaaaaaaaa4");
    }
    document.body.append(added);
    await h.settle();
    expect(h.observed.has(added)).toBe(true);
    h.setVisible(added);
    await h.settle();
    expect(h.asked()).toEqual(["aaaaaaaaaa4"]);
  });

  it("shows a remembered title on another card for the same video without asking", async () => {
    const h = harness("home.html", HOME);
    await h.settle();
    h.setVisible(byCase("plain"));
    await h.settle();
    const twin = byCase("plain").cloneNode(true) as Element;
    for (const el of ours(twin)) el.remove();
    twin.setAttribute("data-case", "twin");
    document.body.append(twin);
    await h.settle();
    expect(shownText(twin)).toBe("AI title for aaaaaaaaaa1");
    expect(h.asked()).toEqual(["aaaaaaaaaa1"]);
  });
});

describe("DeArrow on the page", () => {
  it("waits out the grace, then asks only where DeArrow shows no community title", async () => {
    const h = harness("home-dearrow.html", HOME);
    const before = bodyWithoutOurs();
    await h.settle();
    h.showAll();
    await h.settle();
    expect(h.ask).not.toHaveBeenCalled();
    await h.settle(TIMING.graceMs);
    expect(h.asked().sort()).toEqual([
      "bbbbbbbbbb2",
      "bbbbbbbbbb3",
      "bbbbbbbbbb5",
      "bbbbbbbbbb7",
      "bbbbbbbbbb8",
    ]);
    expect(ours(byCase("community"))).toHaveLength(0);
    expect(ours(byCase("stale-class"))).toHaveLength(0);
    expect(ours(byCase("deciding"))).toHaveLength(0);
    expect(shownText(byCase("recased"))).toBe("AI title for bbbbbbbbbb2");
    // Ours goes after YouTube's title, so DeArrow still finds YouTube's first.
    const el = ours(byCase("recased"))[0]!;
    expect(el.previousElementSibling?.classList.contains("cbCustomTitle")).toBe(false);
    expect(el.previousElementSibling?.textContent).toBe("how to fold a PAPER CRANE!!");
    expect(el.nextElementSibling?.classList.contains("cbShowOriginal")).toBe(true);
    expect(bodyWithoutOurs()).toBe(before);
  });

  it("removes ours when DeArrow switches to a community title, and brings it back", async () => {
    const h = harness("home-dearrow.html", HOME);
    await h.settle();
    h.showAll();
    await h.settle(TIMING.graceMs);
    const card = byCase("recased");
    const copy = card.querySelector(".cbCustomTitle")!;
    const image = card.querySelector(".cbShowOriginalImage")!;
    copy.textContent = "Community Words About Cranes";
    image.classList.remove("cbAutoFormat");
    await tick();
    expect(ours(card)).toHaveLength(0);

    copy.textContent = "How to Fold a Paper Crane";
    image.classList.add("cbAutoFormat");
    await h.settle();
    expect(shownText(card)).toBe("AI title for bbbbbbbbbb2");
    expect(h.asked().filter((id) => id === "bbbbbbbbbb2")).toHaveLength(1);
  });

  it("removes ours when DeArrow later adds a community title to a card it had not handled", async () => {
    const h = harness("home-dearrow.html", HOME);
    await h.settle();
    h.showAll();
    await h.settle(TIMING.graceMs);
    const card = byCase("absent");
    expect(ours(card)).toHaveLength(1);
    const original = card.querySelector(".ytAttributedStringHost:not(.retitle-title)")!;
    const copy = document.createElement("span");
    copy.className = "ytAttributedStringHost cbCustomTitle";
    copy.textContent = "A Title The Community Wrote";
    original.before(copy);
    (original as HTMLElement).style.display = "none";
    await tick();
    expect(ours(card)).toHaveLength(0);
    await h.settle(TIMING.graceMs);
    expect(ours(card)).toHaveLength(0);
  });

  it("asks once DeArrow has decided a card it was deciding", async () => {
    const h = harness("home-dearrow.html", HOME);
    await h.settle();
    h.showAll();
    await h.settle(TIMING.graceMs);
    const card = byCase("deciding");
    expect(h.asked()).not.toContain("bbbbbbbbbb6");
    const copy = card.querySelector<HTMLElement>(".cbCustomTitle")!;
    copy.textContent = "Rating Every Made Up Snack";
    copy.style.removeProperty("display");
    await h.settle();
    expect(h.asked()).toContain("bbbbbbbbbb6");
    expect(shownText(card)).toBe("AI title for bbbbbbbbbb6");
  });

  it("keeps ours while DeArrow re-decides the same video", async () => {
    const h = harness("home-dearrow.html", HOME);
    await h.settle();
    h.showAll();
    await h.settle(TIMING.graceMs);
    const card = byCase("recased");
    card.querySelector<HTMLElement>(".cbCustomTitle")!.style.display = "none";
    await h.settle();
    expect(ours(card)).toHaveLength(1);
  });

  it("restarts the grace when a recycled card shows another video", async () => {
    const h = harness("home-dearrow.html", HOME);
    await h.settle();
    h.showAll();
    await h.settle(TIMING.graceMs);
    const card = byCase("absent");
    for (const a of Array.from(card.querySelectorAll("a"))) {
      a.setAttribute("href", "/watch?v=bbbbbbbbbb9");
    }
    await h.settle();
    expect(h.asked()).not.toContain("bbbbbbbbbb9");
    await h.settle(TIMING.graceMs);
    expect(h.asked()).toContain("bbbbbbbbbb9");
  });
});

describe("the watch page", () => {
  it("shows the title in the h1 and in the tab, and follows YouTube's tab rewrites", async () => {
    const h = harness("watch.html", WATCH);
    const before = bodyWithoutOurs();
    await h.settle();
    expect(h.asked()).toContain("dddddddddd1");
    const h1 = document.querySelector("ytd-watch-metadata h1")!;
    expect(shownText(h1)).toBe("AI title for dddddddddd1");
    expect(ours(h1)[0]!.localName).toBe("span");
    expect(document.title).toBe("(3) AI title for dddddddddd1 - YouTube");

    document.title = "(4) Building a made up shed - YouTube";
    await tick();
    expect(document.title).toBe("(4) AI title for dddddddddd1 - YouTube");
    await h.settle();
    expect(document.title).toBe("(4) AI title for dddddddddd1 - YouTube");

    h.ctrl.applySettings({ ...ON, enabled: false });
    expect(document.title).toBe("(4) Building a made up shed - YouTube");
    expect(ours()).toHaveLength(0);
    expect(bodyWithoutOurs()).toBe(before);
    expect(document.body.innerHTML).toBe(before);
  });

  it("removes ours when navigation starts and waits for the h1 of the next video", async () => {
    const h = harness("watch.html", WATCH);
    await h.settle();
    const h1 = document.querySelector("ytd-watch-metadata h1")!;
    const original = h1.querySelector("yt-formatted-string")!;
    expect(ours(h1)).toHaveLength(1);

    document.dispatchEvent(new Event("yt-navigate-start"));
    expect(ours(h1)).toHaveLength(0);
    expect(document.title).toBe("(3) Building a made up shed - YouTube");
    await h.settle();
    expect(ours(h1)).toHaveLength(0);

    h.setHref("https://www.youtube.com/watch?v=dddddddddd9");
    document.dispatchEvent(new Event("yt-navigate-finish"));
    await h.settle();
    expect(h.asked()).not.toContain("dddddddddd9");
    expect(ours(h1)).toHaveLength(0);

    original.textContent = "The next made up video";
    await h.settle();
    expect(h.asked()).toContain("dddddddddd9");
    expect(shownText(h1)).toBe("AI title for dddddddddd9");
    expect(ours(h1)[0]!.getAttribute("title")).toBe("The next made up video");
  });

  it("trusts the h1 after a while when two videos share a title", async () => {
    const h = harness("watch.html", WATCH);
    await h.settle();
    document.dispatchEvent(new Event("yt-navigate-start"));
    h.setHref("https://www.youtube.com/watch?v=dddddddddd8");
    document.dispatchEvent(new Event("yt-navigate-finish"));
    await h.settle();
    expect(h.asked()).not.toContain("dddddddddd8");
    await h.settle(TIMING.watchSettleMs);
    expect(h.asked()).toContain("dddddddddd8");
  });

  it("notices a new video in the address bar without navigation events", async () => {
    const h = harness("watch.html", WATCH);
    await h.settle();
    const h1 = document.querySelector("ytd-watch-metadata h1")!;
    h.setHref("https://www.youtube.com/watch?v=dddddddddd7");
    h1.querySelector("yt-formatted-string")!.setAttribute(
      "class",
      "style-scope ytd-watch-metadata",
    );
    await tick();
    expect(ours(h1)).toHaveLength(0);
    await h.settle();
    expect(h.asked()).not.toContain("dddddddddd7");
    h1.querySelector("yt-formatted-string")!.textContent = "Seventh made up video";
    await h.settle();
    expect(shownText(h1)).toBe("AI title for dddddddddd7");
  });

  it("shows it again after a navigation to the same video", async () => {
    const h = harness("watch.html", WATCH);
    await h.settle();
    const h1 = document.querySelector("ytd-watch-metadata h1")!;
    document.dispatchEvent(new Event("yt-navigate-start"));
    await h.settle();
    expect(ours(h1)).toHaveLength(0);
    document.dispatchEvent(new Event("yt-navigate-finish"));
    await h.settle();
    expect(ours(h1)).toHaveLength(1);
    expect(h.asked()).toEqual(["dddddddddd1"]);
  });

  it("drops the watch title on a page that is not a watch page", async () => {
    const h = harness("watch.html", WATCH);
    await h.settle();
    h.setHref(HOME);
    document.dispatchEvent(new Event("yt-navigate-finish"));
    await h.settle();
    expect(ours(document.querySelector("ytd-watch-metadata")!)).toHaveLength(0);
    expect(document.title).toBe("(3) Building a made up shed - YouTube");
  });

  it("leaves the tab title alone when DeArrow is on the page", async () => {
    const h = harness("watch-dearrow.html", WATCH);
    await h.settle();
    expect(h.ask).not.toHaveBeenCalled();
    await h.settle(TIMING.graceMs);
    const h1 = document.querySelector("ytd-watch-metadata h1")!;
    expect(shownText(h1)).toBe("AI title for dddddddddd1");
    expect(document.title).toBe("(3) BUILDING a made up shed - YouTube");
  });

  it("gives the tab title back when DeArrow appears", async () => {
    const h = harness("watch.html", WATCH);
    await h.settle();
    expect(document.title).toBe("(3) AI title for dddddddddd1 - YouTube");
    const style = document.createElement("style");
    style.className = "cb-css";
    document.head.append(style);
    await h.settle();
    expect(document.title).toBe("(3) Building a made up shed - YouTube");
  });
});

describe("answers other than a title", () => {
  it("asks again for pending while the card is on screen, and gives up after 8 tries", async () => {
    let clockRef: FakeClock | null = null;
    const h = harness("home.html", HOME, () => ({
      kind: "pending",
      retryAt: Math.floor(clockRef!.now / 1000) + 5,
    }));
    clockRef = h.clock;
    await h.settle();
    h.setVisible(byCase("plain"));
    await h.settle();
    expect(h.asked()).toEqual(["aaaaaaaaaa1"]);
    for (let i = 0; i < 20; i++) await h.settle(5000);
    expect(h.asked()).toHaveLength(TIMING.maxPendingTries);
    expect(ours()).toHaveLength(0);
  });

  it("waits for pending until the card is back on screen", async () => {
    const answers: unknown[] = [];
    const h = harness("home.html", HOME, () => answers.shift());
    answers.push({ kind: "pending", retryAt: Math.floor(h.clock.now / 1000) + 5 });
    await h.settle();
    const card = byCase("plain");
    h.setVisible(card);
    await h.settle();
    h.setVisible(card, false);
    await h.settle(10_000);
    expect(h.asked()).toHaveLength(1);
    answers.push({ kind: "title", title: "Finally" });
    h.setVisible(card);
    await h.settle();
    expect(h.asked()).toHaveLength(2);
    expect(shownText(card)).toBe("Finally");
  });

  it("does not ask again about a video with no title before retryAt", async () => {
    let clockRef: FakeClock | null = null;
    const h = harness("home.html", HOME, () => ({
      kind: "none",
      retryAt: Math.floor(clockRef!.now / 1000) + 60,
    }));
    clockRef = h.clock;
    await h.settle();
    const card = byCase("plain");
    h.setVisible(card);
    await h.settle();
    h.setVisible(card, false);
    h.setVisible(card);
    await h.settle(30_000);
    expect(h.asked()).toHaveLength(1);
    await h.settle(31_000);
    expect(h.asked()).toHaveLength(1);
    h.setVisible(card);
    await h.settle();
    expect(h.asked()).toHaveLength(2);
  });

  it("stops asking when the worker is off, until the settings change", async () => {
    let reply: unknown = { kind: "off", reason: "unauthorized" };
    const h = harness("home.html", HOME, () => reply);
    await h.settle();
    h.setVisible(byCase("plain"));
    await h.settle();
    h.setVisible(byCase("pp"));
    await h.settle(60_000);
    expect(h.asked()).toEqual(["aaaaaaaaaa1"]);

    reply = { kind: "title", title: "Now it works" };
    h.ctrl.applySettings({ ...ON, token: "new-made-up-token" });
    await h.settle();
    expect(h.asked().sort()).toEqual(["aaaaaaaaaa1", "aaaaaaaaaa1", "aaaaaaaaaa2"]);
    expect(ours()).toHaveLength(2);
  });

  it("backs off per video: other videos are still asked and shown", async () => {
    const replies: unknown[] = [];
    const h = harness("home.html", HOME, () => replies.shift());
    replies.push({ kind: "off", reason: "backoff", retryAt: Math.floor(h.clock.now / 1000) + 30 });
    await h.settle();
    h.setVisible(byCase("plain"));
    await h.settle();
    expect(h.asked()).toEqual(["aaaaaaaaaa1"]);
    expect(ours()).toHaveLength(0);

    replies.push({ kind: "title", title: "Cached title" });
    h.setVisible(byCase("pp"));
    await h.settle();
    expect(h.asked()).toEqual(["aaaaaaaaaa1", "aaaaaaaaaa2"]);
    expect(shownText(byCase("pp"))).toBe("Cached title");

    // Not asked again before its retryAt, even when it comes back on screen.
    h.setVisible(byCase("plain"), false);
    h.setVisible(byCase("plain"));
    await h.settle(10_000);
    expect(h.asked()).toHaveLength(2);

    replies.push({ kind: "title", title: "After the backoff" });
    await h.settle(21_000);
    expect(h.asked()).toEqual(["aaaaaaaaaa1", "aaaaaaaaaa2", "aaaaaaaaaa1"]);
    expect(shownText(byCase("plain"))).toBe("After the backoff");
    expect(shownText(byCase("pp"))).toBe("Cached title");
  });

  it("backs off five minutes when the worker gives no retryAt", async () => {
    const replies: unknown[] = [{ kind: "off", reason: "backoff" }];
    const h = harness("home.html", HOME, () => replies.shift() ?? { kind: "title", title: "t" });
    await h.settle();
    h.setVisible(byCase("plain"));
    await h.settle();
    await h.settle(TIMING.backoffDefaultMs - 1000);
    expect(h.asked()).toHaveLength(1);
    await h.settle(1000);
    expect(h.asked()).toHaveLength(2);
  });
});

describe("failures", () => {
  it("retries a rejected ask a few times, then leaves the title alone", async () => {
    const h = harness("home.html", HOME, () => {
      throw new Error("Could not establish connection. Receiving end does not exist.");
    });
    const before = bodyWithoutOurs();
    await h.settle();
    h.setVisible(byCase("plain"));
    await h.settle();
    for (let i = 0; i < 10; i++) await h.settle(20_000);
    expect(h.asked()).toHaveLength(TIMING.maxFailures + 1);
    expect(ours()).toHaveLength(0);
    expect(document.body.innerHTML).toBe(before);
  });

  it("treats an answer of the wrong shape as a failure", async () => {
    const replies: unknown[] = [undefined, { kind: "title", title: "Second time lucky" }];
    const h = harness("home.html", HOME, () => replies.shift());
    await h.settle();
    h.setVisible(byCase("plain"));
    await h.settle();
    expect(ours()).toHaveLength(0);
    await h.settle(TIMING.failureBaseMs);
    expect(shownText(byCase("plain"))).toBe("Second time lucky");
  });

  it("survives an ask that throws before it returns", async () => {
    const h = harness("home.html", HOME);
    h.ask.mockImplementationOnce(() => {
      throw new Error("sync failure");
    });
    await h.settle();
    h.setVisible(byCase("plain"));
    await h.settle();
    expect(ours()).toHaveLength(0);
    await h.settle(TIMING.failureBaseMs);
    expect(ours()).toHaveLength(1);
  });

  it("takes everything away and stops for good when the extension context is gone", async () => {
    let invalid = false;
    const h = harness("watch.html", WATCH, (id) => {
      if (invalid) throw new Error("Extension context invalidated.");
      return { kind: "title", title: `AI title for ${id}` };
    });
    const before = document.body.innerHTML;
    await h.settle();
    expect(ours()).toHaveLength(1);
    expect(document.title).toBe("(3) AI title for dddddddddd1 - YouTube");

    invalid = true;
    h.setVisible(byCase("sidebar"));
    await h.settle();
    expect(h.ctrl.stopped).toBe(true);
    expect(ours()).toHaveLength(0);
    expect(document.title).toBe("(3) Building a made up shed - YouTube");
    expect(document.body.innerHTML).toBe(before);

    h.ctrl.applySettings({ ...ON, token: "x" });
    byCase("sidebar").querySelector("a")!.setAttribute("href", "/watch?v=dddddddddd5");
    await h.settle(60_000);
    expect(h.asked()).toHaveLength(2);
  });

  it("drops answers that arrive after the settings changed", async () => {
    const resolvers: ((value: unknown) => void)[] = [];
    const h = harness("home.html", HOME);
    h.ask.mockImplementation(() => new Promise((resolve) => resolvers.push(resolve)));
    await h.settle();
    h.setVisible(byCase("plain"));
    await h.settle();
    h.ctrl.applySettings({ ...ON, serverUrl: "https://other.example.org" });
    resolvers[0]!({ kind: "title", title: "From the old server" });
    await h.settle();
    expect(ours()).toHaveLength(0);
    expect(h.asked()).toEqual(["aaaaaaaaaa1", "aaaaaaaaaa1"]);
    resolvers[1]!({ kind: "title", title: "From the new server" });
    await h.settle();
    expect(shownText(byCase("plain"))).toBe("From the new server");
  });

  it("ignores a failure that arrives after the settings changed", async () => {
    const rejecters: ((error: unknown) => void)[] = [];
    const h = harness("home.html", HOME);
    h.ask.mockImplementation(() => new Promise((_, reject) => rejecters.push(reject)));
    await h.settle();
    h.setVisible(byCase("plain"));
    await h.settle();
    h.ctrl.applySettings({ ...ON, enabled: false });
    rejecters[0]!(new Error("late"));
    await h.settle(60_000);
    expect(h.asked()).toHaveLength(1);
  });
});

describe("settings", () => {
  it("does nothing while switched off or without a server", async () => {
    for (const settings of [
      { ...ON, enabled: false },
      { ...ON, serverUrl: "" },
    ]) {
      const h = harness("home.html", HOME, undefined, settings);
      await h.settle();
      h.showAll();
      await h.settle(5000);
      expect(h.ask).not.toHaveBeenCalled();
      expect(h.observed.size).toBe(0);
      h.ctrl.destroy();
    }
  });

  it("starts over when switched back on", async () => {
    const h = harness("home.html", HOME);
    const before = document.body.innerHTML;
    await h.settle();
    h.setVisible(byCase("plain"));
    await h.settle();
    expect(ours()).toHaveLength(1);
    h.ctrl.applySettings({ ...ON, enabled: false });
    expect(document.body.innerHTML).toBe(before);
    h.ctrl.applySettings(ON);
    await h.settle();
    h.setVisible(byCase("plain"));
    await h.settle();
    expect(h.asked()).toEqual(["aaaaaaaaaa1", "aaaaaaaaaa1"]);
    expect(ours()).toHaveLength(1);
  });

  it("puts the mark in front when asked, without asking again", async () => {
    const h = harness("home.html", HOME);
    await h.settle();
    const card = byCase("plain");
    h.setVisible(card);
    await h.settle();
    expect(card.querySelector(".retitle-mark")).toBeNull();
    h.ctrl.applySettings({ ...ON, markAiTitles: true });
    const mark = card.querySelector(".retitle-title > .retitle-mark");
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    expect(shownText(card)).toBe("AI title for aaaaaaaaaa1");
    h.ctrl.applySettings(ON);
    expect(card.querySelector(".retitle-mark")).toBeNull();
    expect(h.asked()).toEqual(["aaaaaaaaaa1"]);
  });

  it("forgets videos with no title when the mark setting changes", async () => {
    let clockRef: FakeClock | null = null;
    const h = harness("home.html", HOME, () => ({
      kind: "none",
      retryAt: Math.floor(clockRef!.now / 1000) + 3600,
    }));
    clockRef = h.clock;
    await h.settle();
    h.setVisible(byCase("plain"));
    await h.settle();
    h.ctrl.applySettings({ ...ON, markAiTitles: true });
    await h.settle();
    expect(h.asked()).toHaveLength(2);
  });

  it("ignores settings that change nothing it uses", async () => {
    const h = harness("home.html", HOME);
    await h.settle();
    h.setVisible(byCase("plain"));
    await h.settle();
    h.ctrl.applySettings({ ...ON });
    await h.settle();
    expect(h.asked()).toHaveLength(1);
    expect(ours()).toHaveLength(1);
  });
});

describe("cost", () => {
  it("ignores changes inside the player", async () => {
    const h = harness("watch.html", WATCH);
    await h.settle();
    const player = document.querySelector(".html5-video-player")!;
    const caption = document.createElement("div");
    player.append(caption);
    caption.textContent = "a made up caption";
    await tick();
    expect(h.clock.pending).toBe(0);
  });

  it("does not react to its own changes", async () => {
    const h = harness("home.html", HOME);
    await h.settle();
    h.setVisible(byCase("plain"));
    await h.settle();
    // Inserting our element and setting text must not leave a batch or timer behind.
    await tick();
    expect(h.clock.pending).toBe(0);
  });
});
