/**
 * The page model: where the titles are on a YouTube page, which video each belongs to,
 * and what the DeArrow extension is doing with it. Pure functions over the DOM; nothing
 * here writes to the page. See docs/dearrow.md for the DeArrow rules.
 */
import { videoRefFromHref } from "../shared/videoid.ts";

/** The class of every element this extension adds to the page. */
export const OWN_CLASS = "retitle-title";
/** The class of the mark in front of an AI title. */
export const MARK_CLASS = "retitle-mark";

/** DeArrow's copy of a title element. */
const DEARROW_COPY = "cbCustomTitle";

/** Video cards whose title can be retitled. Shorts and ad renderers are not in the list. */
export const CARD_SELECTOR = [
  "yt-lockup-view-model",
  "ytd-video-renderer",
  "ytd-rich-grid-media",
  "ytd-compact-video-renderer",
  "ytd-grid-video-renderer",
  "ytd-playlist-video-renderer",
  "ytd-playlist-panel-video-renderer",
].join(", ");

/** The block that holds the watch page title. */
export const WATCH_SELECTOR = "ytd-watch-metadata";

/** A card inside one of these is never touched: ads, and the player's own overlays. */
const NEVER_INSIDE = [
  "ytd-ad-slot-renderer",
  "ytd-in-feed-ad-layout-renderer",
  "ytd-promoted-video-renderer",
  "ytd-promoted-sparkles-web-renderer",
  "ytd-display-ad-renderer",
  "ytd-companion-slot-renderer",
  "ytd-reel-shelf-renderer",
  "ytd-rich-shelf-renderer[is-shorts]",
  ".html5-video-player",
].join(", ");

/** The original title element of a lockup card, inside its title link. */
const LOCKUP_TITLE_LINKS = [
  "a.ytLockupMetadataViewModelTitle",
  "a.yt-lockup-metadata-view-model__title",
  "a.yt-lockup-metadata-view-model-wiz__title",
];
const LOCKUP_TEXT_CLASSES = ["ytAttributedStringHost", "yt-core-attributed-string"];

/** One title on the page this extension could stand in for. */
export interface TitleSlot {
  /** The parent that holds the original title, DeArrow's copy, and ours when shown. */
  slot: Element;
  /** YouTube's own title element. */
  original: Element;
  videoId: string;
  /** The original title text, whitespace collapsed. */
  text: string;
}

export type SkipReason =
  | "no_title"
  | "no_link"
  | "not_video"
  | "shorts"
  | "live"
  | "embed"
  | "collection"
  | "ad_or_player"
  | "empty"
  | "not_watch_page";

export type ReadResult = { ok: true; slot: TitleSlot } | { ok: false; reason: SkipReason };

export function textOf(el: Element): string {
  return (el.textContent ?? "").replace(/\s+/g, " ").trim();
}

function isOwn(el: Element): boolean {
  return el.classList.contains(OWN_CLASS);
}

function isCandidate(el: Element): boolean {
  return !isOwn(el) && !el.classList.contains(DEARROW_COPY);
}

/**
 * Why the link of a card does not lead to one video that can be retitled, or null when
 * it does. A video inside a playlist or mix (`index=`) is a video; a link to the list
 * itself (`list=` or `start_radio=` without `index=`) is a collection.
 */
export function hrefSkipReason(href: string | null): SkipReason | null {
  const ref = videoRefFromHref(href);
  if (!ref || href === null) return "not_video";
  if (ref.kind !== "watch") return ref.kind;
  // videoRefFromHref has parsed this address already, so it parses here too.
  const params = new URL(href, "https://www.youtube.com").searchParams;
  if (params.has("index")) return null;
  if (params.has("list") || params.has("start_radio")) return "collection";
  return null;
}

/** The original title element of a card, or null when it has none (yet). */
export function findOriginal(card: Element): Element | null {
  if (card.localName === "yt-lockup-view-model") {
    for (const selector of LOCKUP_TITLE_LINKS) {
      const link = card.querySelector(selector);
      if (!link) continue;
      for (const child of Array.from(link.children)) {
        if (isCandidate(child) && LOCKUP_TEXT_CLASSES.some((c) => child.classList.contains(c))) {
          return child;
        }
      }
    }
    return null;
  }
  for (const el of Array.from(card.querySelectorAll("#video-title"))) {
    if (isCandidate(el)) return el;
  }
  return null;
}

/** The link that carries a card's video id. */
function findLink(card: Element, original: Element): Element | null {
  const around = original.closest("a[href]");
  if (around && card.contains(around)) return around;
  return card.querySelector(
    "a#wc-endpoint[href], a#thumbnail[href], a#video-title-link[href], a.ytLockupViewModelContentImage[href]",
  );
}

/** What a video card holds, or why it is left alone. */
export function readCard(card: Element): ReadResult {
  if (card.closest(NEVER_INSIDE)) return { ok: false, reason: "ad_or_player" };
  if (card.querySelector("yt-collection-thumbnail-view-model")) {
    return { ok: false, reason: "collection" };
  }
  const original = findOriginal(card);
  if (!original || original.hasAttribute("hidden")) return { ok: false, reason: "no_title" };
  const link = findLink(card, original);
  if (!link) return { ok: false, reason: "no_link" };
  const href = link.getAttribute("href");
  const skip = hrefSkipReason(href);
  if (skip) return { ok: false, reason: skip };
  const slot = original.parentElement;
  /* v8 ignore next */
  if (!slot) return { ok: false, reason: "no_title" };
  const text = textOf(original);
  if (text === "") return { ok: false, reason: "empty" };
  const videoId = videoRefFromHref(href)!.videoId;
  return { ok: true, slot: { slot, original, videoId, text } };
}

/** The video id of the page when it is a watch page. */
export function watchPageVideoId(pageHref: string): string | null {
  const ref = videoRefFromHref(pageHref);
  if (!ref || ref.kind !== "watch") return null;
  const url = new URL(pageHref);
  return url.pathname === "/watch" ? ref.videoId : null;
}

/** The watch page title element in an `ytd-watch-metadata` block. */
export function findWatchOriginal(meta: Element): Element | null {
  const h1 = meta.querySelector("#title h1");
  if (!h1) return null;
  for (const child of Array.from(h1.children)) {
    if (child.localName === "yt-formatted-string" && isCandidate(child)) return child;
  }
  return null;
}

/** The watch page title, with the video id taken from the page address. */
export function readWatch(meta: Element, pageHref: string): ReadResult {
  const videoId = watchPageVideoId(pageHref);
  if (!videoId) return { ok: false, reason: "not_watch_page" };
  const original = findWatchOriginal(meta);
  if (!original || !original.parentElement) return { ok: false, reason: "no_title" };
  const text = textOf(original);
  if (text === "") return { ok: false, reason: "empty" };
  return { ok: true, slot: { slot: original.parentElement, original, videoId, text } };
}

/** The active watch page metadata block, if the page has one. */
export function findWatchMeta(doc: Document): Element | null {
  return (
    doc.querySelector("ytd-watch-flexy:not([hidden]) ytd-watch-metadata") ??
    doc.querySelector(WATCH_SELECTOR)
  );
}

/** True when the DeArrow extension is replacing titles on this page. */
export function isDearrowActive(doc: Document): boolean {
  return doc.querySelector(`style.cb-css, .${DEARROW_COPY}`) !== null;
}

/**
 * What DeArrow is doing with one title slot:
 * - `absent`: it has not handled the slot (yet);
 * - `deciding`: its lookup is running, or the slot is between states;
 * - `original`: it shows YouTube's title;
 * - `recased`: it shows YouTube's title re-cased (not a community title);
 * - `community`: it shows a community title. When unsure, this is the answer.
 */
export type DearrowState = "absent" | "deciding" | "original" | "recased" | "community";

function inlineHidden(el: Element): boolean {
  return (el as HTMLElement).style?.display === "none";
}

/** Letters and digits only, lowercased: what is left when case, punctuation and emoji go. */
export function sameWords(a: string, b: string): boolean {
  const norm = (s: string) =>
    s
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "");
  return norm(a) === norm(b);
}

/** DeArrow's "show original" button for a slot, when it belongs to this video. */
function dearrowButtonImage(slot: Element, videoId: string): Element | null {
  let button: Element | null = null;
  for (const child of Array.from(slot.children)) {
    if (child.classList.contains("cbShowOriginal")) button = child;
  }
  // The watch page keeps the button in a container next to the h1.
  button ??=
    slot.parentElement?.querySelector(":scope > .cbTitleButtonContainer > .cbShowOriginal") ?? null;
  if (!button || button.getAttribute("videoid") !== videoId) return null;
  return button.querySelector(".cbShowOriginalImage");
}

export function dearrowState(slot: TitleSlot): DearrowState {
  let copy: Element | null = null;
  for (const child of Array.from(slot.slot.children)) {
    if (child.classList.contains(DEARROW_COPY)) {
      copy = child;
      break;
    }
  }
  if (!copy) return "absent";
  const copyHidden = inlineHidden(copy);
  const originalHidden = inlineHidden(slot.original);
  if (copyHidden && originalHidden) return "deciding";
  if (copyHidden) return "original";
  if (!originalHidden) return "deciding";
  const copyText = textOf(copy);
  if (copyText === "") return "deciding";
  if (sameWords(copyText, slot.text)) return "recased";
  const image = dearrowButtonImage(slot.slot, slot.videoId);
  if (
    image &&
    (image.classList.contains("cbAutoFormat") || image.classList.contains("cbCasualTitle"))
  ) {
    return "recased";
  }
  return "community";
}
