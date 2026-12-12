/**
 * The one kind of element this extension puts on a page: its own title, made to look like
 * the YouTube title it stands in for. The original is only read, never written to.
 */
import { MARK_CLASS, OWN_CLASS } from "./page.ts";

/** Attributes of the original that must not carry over to ours. */
const DROPPED_ATTRIBUTES = [
  // DeArrow hides and shows titles with inline display; ours must not inherit that.
  "style",
  // The original's label names the original title; ours is read by its text.
  "aria-label",
  "aria-labelledby",
  "aria-describedby",
  "hidden",
  "is-empty",
  "title",
];

/**
 * A new element in the original's image: a shallow clone, so YouTube's own styles apply
 * (a link keeps its `href`). A custom element (a tag with a dash, such as
 * `yt-formatted-string`) is not cloned, because a fresh instance of it can re-render
 * itself; a plain `span` with the same id and classes takes its place.
 */
export function makeTitleElement(
  original: Element,
  title: string,
  originalText: string,
  mark: boolean,
): HTMLElement {
  const doc = original.ownerDocument;
  let el: HTMLElement;
  if (original.localName.includes("-")) {
    el = doc.createElement("span");
    for (const name of ["id", "class", "role"]) {
      const value = original.getAttribute(name);
      if (value !== null) el.setAttribute(name, value);
    }
  } else {
    el = original.cloneNode(false) as HTMLElement;
    for (const name of DROPPED_ATTRIBUTES) el.removeAttribute(name);
  }
  el.classList.add(OWN_CLASS);
  el.setAttribute("title", originalText);
  renderTitle(el, title, mark);
  return el;
}

/**
 * Put the title text (and the mark, when asked for) into our element. The text goes in as
 * a text node, never as HTML.
 */
export function renderTitle(el: HTMLElement, title: string, mark: boolean): void {
  const doc = el.ownerDocument;
  const text = doc.createTextNode(title);
  if (mark) {
    const badge = doc.createElement("span");
    badge.className = MARK_CLASS;
    badge.setAttribute("aria-hidden", "true");
    el.replaceChildren(badge, text);
  } else {
    el.replaceChildren(text);
  }
}
