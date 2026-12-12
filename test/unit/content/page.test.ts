// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  composeTabTitle,
  isContextInvalidated,
  parseAnswer,
} from "../../../src/content/answers.ts";
import { makeTitleElement, renderTitle } from "../../../src/content/element.ts";
import {
  CARD_SELECTOR,
  dearrowState,
  findWatchMeta,
  hrefSkipReason,
  isDearrowActive,
  readCard,
  readWatch,
  sameWords,
  type TitleSlot,
  watchPageVideoId,
} from "../../../src/content/page.ts";
import { byCase, loadFixture } from "./helpers.ts";

const WATCH = "https://www.youtube.com/watch?v=dddddddddd1";

function slotOf(caseName: string): TitleSlot {
  const read = readCard(byCase(caseName));
  if (!read.ok) throw new Error(`${caseName}: ${read.reason}`);
  return read.slot;
}

function skipOf(caseName: string): string | null {
  const read = readCard(byCase(caseName));
  return read.ok ? null : read.reason;
}

describe("finding titles", () => {
  it("reads home lockups and skips everything that is not one video", () => {
    loadFixture("home.html");
    const plain = slotOf("plain");
    expect(plain.videoId).toBe("aaaaaaaaaa1");
    expect(plain.text).toBe("I TRIED THE WORST BREAD");
    expect(plain.original.className).toContain("ytAttributedStringHost");
    expect(plain.slot.className).toBe("ytLockupMetadataViewModelTitle");

    const older = slotOf("pp");
    expect(older.videoId).toBe("aaaaaaaaaa2");
    expect(older.original.className).toBe("yt-core-attributed-string");

    expect(skipOf("mix")).toBe("collection");
    expect(skipOf("playlist")).toBe("collection");
    expect(skipOf("live")).toBe("live");
    expect(skipOf("channel")).toBe("not_video");
    expect(skipOf("ad")).toBe("ad_or_player");
    expect(skipOf("untitled")).toBe("no_title");
    expect(skipOf("short")).toBe("ad_or_player");
  });

  it("never lists Shorts cards", () => {
    loadFixture("search.html");
    const cards = Array.from(document.querySelectorAll(CARD_SELECTOR));
    expect(cards).not.toContain(byCase("short"));
    expect(cards).toContain(byCase("plain"));
  });

  it("reads search results, ignoring DeArrow's copy", () => {
    loadFixture("search.html");
    const plain = slotOf("plain");
    expect(plain.videoId).toBe("cccccccccc1");
    expect(plain.original.localName).toBe("a");
    expect(plain.original.id).toBe("video-title");
    expect(plain.slot.localName).toBe("h3");
    expect(plain.text).toBe("WHY my made up garden FAILED");

    const community = slotOf("community");
    expect(community.videoId).toBe("cccccccccc2");
    expect(community.original.classList.contains("cbCustomTitle")).toBe(false);
    expect(community.text).toBe("THIS changed everything");
    expect(skipOf("playlist")).toBe("collection");
  });

  it("reads the watch page sidebar and playlist panel", () => {
    loadFixture("watch.html");
    const panel = slotOf("panel");
    expect(panel.videoId).toBe("dddddddddd2");
    expect(panel.slot.localName).toBe("h4");
    expect(panel.original.id).toBe("video-title");
    expect(slotOf("sidebar").videoId).toBe("dddddddddd3");
  });

  it("reads playlist rows, which link with index=", () => {
    loadFixture("playlist.html");
    expect(slotOf("row").videoId).toBe("eeeeeeeeee1");
    expect(slotOf("legacy-row").videoId).toBe("eeeeeeeeee2");
    expect(slotOf("legacy-row").original.localName).toBe("a");
  });

  it("reads the older renderers", () => {
    loadFixture("legacy.html");
    const grid = slotOf("rich-grid");
    expect(grid.videoId).toBe("ffffffffff1");
    expect(grid.original.localName).toBe("yt-formatted-string");
    expect(grid.slot.id).toBe("video-title-link");
    expect(slotOf("compact").videoId).toBe("ffffffffff2");
    expect(slotOf("compact").slot.localName).toBe("h3");
    expect(slotOf("grid").videoId).toBe("ffffffffff3");
    expect(skipOf("grid-no-link")).toBe("no_link");
    expect(skipOf("grid-hidden")).toBe("no_title");
    expect(skipOf("grid-empty")).toBe("empty");
  });

  it("reads the watch page title with the id from the address", () => {
    loadFixture("watch.html");
    const meta = findWatchMeta(document)!;
    const read = readWatch(meta, WATCH);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.slot.videoId).toBe("dddddddddd1");
    expect(read.slot.original.localName).toBe("yt-formatted-string");
    expect(read.slot.slot.localName).toBe("h1");
    expect(read.slot.text).toBe("Building a made up shed");
    expect(readWatch(meta, "https://www.youtube.com/")).toEqual({
      ok: false,
      reason: "not_watch_page",
    });
    expect(readWatch(meta, "https://www.youtube.com/shorts/ssssssssss1").ok).toBe(false);
  });

  it("finds no watch title while the h1 is empty or missing", () => {
    loadFixture("watch.html");
    const meta = findWatchMeta(document)!;
    meta.querySelector("h1 > yt-formatted-string")!.textContent = " ";
    expect(readWatch(meta, WATCH)).toEqual({ ok: false, reason: "empty" });
    meta.querySelector("h1")!.remove();
    expect(readWatch(meta, WATCH)).toEqual({ ok: false, reason: "no_title" });
  });

  it("prefers the metadata of the watch page that is not hidden", () => {
    document.body.innerHTML = `
      <ytd-watch-flexy hidden><ytd-watch-metadata id="old"></ytd-watch-metadata></ytd-watch-flexy>
      <ytd-watch-flexy><ytd-watch-metadata id="new"></ytd-watch-metadata></ytd-watch-flexy>`;
    expect(findWatchMeta(document)?.id).toBe("new");
    document.body.innerHTML = `<ytd-watch-metadata id="only"></ytd-watch-metadata>`;
    expect(findWatchMeta(document)?.id).toBe("only");
    document.body.innerHTML = "";
    expect(findWatchMeta(document)).toBeNull();
  });

  it("tells a video link from a collection", () => {
    expect(hrefSkipReason("/watch?v=aaaaaaaaaa1")).toBeNull();
    expect(hrefSkipReason("/watch?v=aaaaaaaaaa1&list=PLx&index=3")).toBeNull();
    expect(hrefSkipReason("/watch?v=aaaaaaaaaa1&list=RDx&index=3&start_radio=1")).toBeNull();
    expect(hrefSkipReason("/watch?v=aaaaaaaaaa1&list=PLx")).toBe("collection");
    expect(hrefSkipReason("/watch?v=aaaaaaaaaa1&start_radio=1")).toBe("collection");
    expect(hrefSkipReason("/shorts/aaaaaaaaaa1")).toBe("shorts");
    expect(hrefSkipReason("/embed/aaaaaaaaaa1")).toBe("embed");
    expect(hrefSkipReason("/playlist?list=PLx")).toBe("not_video");
    expect(hrefSkipReason(null)).toBe("not_video");
  });

  it("reads the watch page video id only from /watch", () => {
    expect(watchPageVideoId(WATCH)).toBe("dddddddddd1");
    expect(watchPageVideoId("https://www.youtube.com/watch?v=dddddddddd1&list=PLx")).toBe(
      "dddddddddd1",
    );
    expect(watchPageVideoId("https://www.youtube.com/live/dddddddddd1")).toBeNull();
    expect(watchPageVideoId("https://youtu.be/dddddddddd1")).toBeNull();
    expect(watchPageVideoId("https://www.youtube.com/results?search_query=x")).toBeNull();
  });
});

describe("DeArrow", () => {
  it("is seen as active by its stylesheet or its copies", () => {
    loadFixture("home.html");
    expect(isDearrowActive(document)).toBe(false);
    loadFixture("home-dearrow.html");
    expect(isDearrowActive(document)).toBe(true);
    document.head.innerHTML = "";
    expect(isDearrowActive(document)).toBe(true);
    for (const el of Array.from(document.querySelectorAll(".cbCustomTitle"))) el.remove();
    expect(isDearrowActive(document)).toBe(false);
  });

  it("reads every state of a card", () => {
    loadFixture("home-dearrow.html");
    const state = (name: string) => dearrowState(slotOf(name));
    expect(state("community")).toBe("community");
    expect(state("recased")).toBe("recased");
    expect(state("recased-by-class")).toBe("recased");
    expect(state("stale-class")).toBe("community");
    expect(state("original")).toBe("original");
    expect(state("deciding")).toBe("deciding");
    expect(state("casual")).toBe("recased");
    expect(state("absent")).toBe("absent");
  });

  it("waits while both titles show or the copy is empty", () => {
    loadFixture("home-dearrow.html");
    const slot = slotOf("community");
    (slot.original as HTMLElement).removeAttribute("style");
    expect(dearrowState(slot)).toBe("deciding");
    (slot.original as HTMLElement).style.display = "none";
    slot.slot.querySelector(".cbCustomTitle")!.textContent = "";
    expect(dearrowState(slot)).toBe("deciding");
  });

  it("reads the watch page title and its button beside the h1", () => {
    loadFixture("watch-dearrow.html");
    const read = readWatch(findWatchMeta(document)!, WATCH);
    if (!read.ok) throw new Error(read.reason);
    expect(read.slot.text).toBe("BUILDING a made up shed");
    expect(dearrowState(read.slot)).toBe("recased");
    const copy = read.slot.slot.querySelector(".cbCustomTitle")!;
    copy.textContent = "A Community Title For The Shed";
    expect(dearrowState(read.slot)).toBe("recased");
    document.querySelector(".cbShowOriginalImage")!.classList.remove("cbAutoFormat");
    expect(dearrowState(read.slot)).toBe("community");
  });

  it("compares titles on letters and digits only", () => {
    expect(sameWords("HOW TO fold a crane!!", "How to Fold a Crane")).toBe(true);
    expect(sameWords("crane \u{1F426} folding", "Crane Folding")).toBe(true);
    expect(sameWords("\u{1D5D4}\u{1D5D5}\u{1D5D6} test", "ABC Test")).toBe(true);
    expect(sameWords("ten knots", "10 knots")).toBe(false);
  });
});

describe("our title element", () => {
  it("clones a lockup title without its inline style or label", () => {
    loadFixture("home-dearrow.html");
    const slot = slotOf("recased");
    const before = slot.original.outerHTML;
    const el = makeTitleElement(slot.original, "Folding a paper crane", slot.text, false);
    expect(el.localName).toBe("span");
    expect(el.classList.contains("ytAttributedStringHost")).toBe(true);
    expect(el.classList.contains("retitle-title")).toBe(true);
    expect(el.getAttribute("role")).toBe("text");
    expect(el.hasAttribute("style")).toBe(false);
    expect(el.getAttribute("title")).toBe("how to fold a PAPER CRANE!!");
    expect(el.textContent).toBe("Folding a paper crane");
    expect(slot.original.outerHTML).toBe(before);
  });

  it("keeps a link's href and id but drops its label", () => {
    loadFixture("search.html");
    const slot = slotOf("community");
    const el = makeTitleElement(slot.original, "Garden title", slot.text, false);
    expect(el.localName).toBe("a");
    expect(el.getAttribute("href")).toBe("/watch?v=cccccccccc2&pp=fakepp");
    expect(el.id).toBe("video-title");
    expect(el.hasAttribute("aria-label")).toBe(false);
    expect(el.hasAttribute("style")).toBe(false);
    expect(el.children).toHaveLength(0);
  });

  it("uses a plain span for a custom element", () => {
    loadFixture("watch.html");
    const read = readWatch(findWatchMeta(document)!, WATCH);
    if (!read.ok) throw new Error(read.reason);
    const el = makeTitleElement(read.slot.original, "A shed", read.slot.text, true);
    expect(el.localName).toBe("span");
    expect(el.className).toBe("style-scope ytd-watch-metadata retitle-title");
    expect(el.hasAttribute("force-default-style")).toBe(false);
    const mark = el.querySelector(".retitle-mark")!;
    expect(mark.getAttribute("aria-hidden")).toBe("true");
    expect(mark.textContent).toBe("");
    expect(el.textContent).toBe("A shed");
  });

  it("puts text in as text, never as markup", () => {
    const el = document.createElement("span");
    renderTitle(el, "<b>bold</b> & more", true);
    expect(el.querySelector("b")).toBeNull();
    expect(el.textContent).toBe("<b>bold</b> & more");
    renderTitle(el, "plain", false);
    expect(el.childNodes).toHaveLength(1);
  });
});

describe("answers and the tab title", () => {
  it("accepts only well formed answers", () => {
    expect(parseAnswer({ kind: "title", title: " A title " })).toEqual({
      kind: "title",
      title: "A title",
    });
    expect(parseAnswer({ kind: "title", title: "  " })).toBeNull();
    expect(parseAnswer({ kind: "title" })).toBeNull();
    expect(parseAnswer({ kind: "none", retryAt: 5 })).toEqual({ kind: "none", retryAt: 5 });
    expect(parseAnswer({ kind: "pending", retryAt: 5 })).toEqual({ kind: "pending", retryAt: 5 });
    expect(parseAnswer({ kind: "pending" })).toBeNull();
    expect(parseAnswer({ kind: "off", reason: "backoff", retryAt: 9 })).toEqual({
      kind: "off",
      reason: "backoff",
      retryAt: 9,
    });
    expect(parseAnswer({ kind: "off", reason: "disabled" })).toEqual({
      kind: "off",
      reason: "disabled",
    });
    expect(parseAnswer({ kind: "off", reason: "other" })).toBeNull();
    expect(parseAnswer({ kind: "else" })).toBeNull();
    expect(parseAnswer(undefined)).toBeNull();
    expect(parseAnswer("title")).toBeNull();
  });

  it("knows the error of a reloaded extension", () => {
    expect(isContextInvalidated(new Error("Extension context invalidated."))).toBe(true);
    expect(isContextInvalidated("Error: Extension context invalidated.")).toBe(true);
    expect(isContextInvalidated(new Error("Could not establish connection."))).toBe(false);
  });

  it("keeps YouTube's prefix and suffix", () => {
    expect(composeTabTitle("(3) Old title - YouTube", "New")).toBe("(3) New - YouTube");
    expect(composeTabTitle("(99+) Old - YouTube", "New")).toBe("(99+) New - YouTube");
    expect(composeTabTitle("Old title - YouTube", "New")).toBe("New - YouTube");
    expect(composeTabTitle("Something else", "New")).toBe("New");
  });
});

describe("content.css", () => {
  const css = readFileSync(join(import.meta.dirname, "../../../src/content/content.css"), "utf8");

  it("hides what ours stands in for without display, all !important", () => {
    const hide = css.slice(css.indexOf(":has(> .retitle-title)"));
    const block = hide.slice(hide.indexOf("{") + 1, hide.indexOf("}"));
    expect(block).not.toMatch(/display/);
    const declarations = block.split(";").filter((d) => d.trim() !== "");
    expect(declarations.length).toBeGreaterThan(0);
    for (const d of declarations) expect(d).toMatch(/!important/);
    expect(block).toMatch(/visibility: hidden !important/);
    const selector = hide.slice(0, hide.indexOf("{"));
    expect(selector).toMatch(/\.cbCustomTitle/);
    expect(selector).toMatch(/:not\(\.retitle-title\)/);
    expect(selector).not.toMatch(/cbShowOriginal|button/);
  });
});
