import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Settings } from "../../../src/shared/settings.ts";

/** Load a page from test/fixtures into the jsdom document. */
export function loadFixture(name: string): void {
  const html = readFileSync(join(import.meta.dirname, "../../fixtures", name), "utf8");
  document.documentElement.innerHTML = html.replace(/<!--[\s\S]*?-->/g, "");
}

/** The fixture element marked `data-case="<name>"`. */
export function byCase(name: string): Element {
  const el = document.querySelector(`[data-case="${name}"]`);
  if (!el) throw new Error(`no fixture case ${name}`);
  return el;
}

/** The page body as it would be without any element this extension added. */
export function bodyWithoutOurs(): string {
  const copy = document.body.cloneNode(true) as HTMLElement;
  for (const el of Array.from(copy.querySelectorAll(".retitle-title"))) el.remove();
  return copy.innerHTML;
}

export function ours(root: ParentNode = document): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(".retitle-title"));
}

/** Our title's text without the mark. */
export function shownText(root: ParentNode): string | null {
  const el = root.querySelector(".retitle-title");
  return el ? (Array.from(el.childNodes).find((n) => n.nodeType === 3)?.textContent ?? "") : null;
}

export const ON: Settings = Object.freeze({
  enabled: true,
  serverUrl: "https://retitle.example.org",
  token: "",
  markAiTitles: false,
});

/** Lets mutation observer callbacks and settled promises run. */
export function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** A clock and timers the test moves by hand. */
export class FakeClock {
  now = 1_000_000;
  private nextId = 1;
  private timers = new Map<number, { at: number; fn: () => void }>();

  set = (fn: () => void, ms: number): unknown => {
    const id = this.nextId++;
    this.timers.set(id, { at: this.now + ms, fn });
    return id;
  };

  clear = (handle: unknown): void => {
    this.timers.delete(handle as number);
  };

  get pending(): number {
    return this.timers.size;
  }

  /** Move time forward, running each timer that falls due on the way, in order. */
  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      let next: [number, { at: number; fn: () => void }] | null = null;
      for (const entry of this.timers) if (!next || entry[1].at < next[1].at) next = entry;
      if (!next || next[1].at > end) break;
      this.timers.delete(next[0]);
      this.now = next[1].at;
      next[1].fn();
    }
    this.now = end;
  }
}
