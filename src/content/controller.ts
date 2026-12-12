/**
 * The content script's engine: finds titles on the page, asks the service worker about the
 * videos on screen, and shows an answer in an element of its own. Every browser API it
 * needs comes in through `ControllerDeps`, so it runs in jsdom.
 */
import type { OffReason } from "../shared/messages.ts";
import { isConfigured, type Settings } from "../shared/settings.ts";
import { composeTabTitle, isContextInvalidated, parseAnswer } from "./answers.ts";
import { makeTitleElement, renderTitle } from "./element.ts";
import {
  CARD_SELECTOR,
  dearrowState,
  findWatchMeta,
  isDearrowActive,
  OWN_CLASS,
  readCard,
  readWatch,
  type ReadResult,
  type TitleSlot,
  WATCH_SELECTOR,
  watchPageVideoId,
} from "./page.ts";

/** Tells which observed elements are on screen. */
export interface Visibility {
  observe(el: Element): void;
  unobserve(el: Element): void;
  disconnect(): void;
}

export type VisibilityFactory = (onChange: (el: Element, visible: boolean) => void) => Visibility;

export interface ControllerDeps {
  doc: Document;
  /** The address of the page now. */
  pageHref(): string;
  /** Ask the service worker about one video. Resolves with its answer, rejects when it cannot. */
  ask(videoId: string): Promise<unknown>;
  /** Milliseconds. */
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  visibility: VisibilityFactory;
  MutationObserver: typeof MutationObserver;
}

export const TIMING = Object.freeze({
  /** Page changes are handled in batches this far apart. */
  batchMs: 100,
  /** With DeArrow on the page, a title is left alone this long after it is first seen. */
  graceMs: 600,
  /** The watch page title is trusted this long after a navigation even if its text did not change. */
  watchSettleMs: 3000,
  /** `pending` answers for one video before the page stops asking. */
  maxPendingTries: 8,
  /** Failed asks for one video (worker restarting, bad answer) before the page stops asking. */
  maxFailures: 3,
  /** First wait after a failed ask; doubles each time. */
  failureBaseMs: 2000,
  /** Shortest wait before asking about a video again, whatever `retryAt` says. */
  minDelayMs: 1000,
  /** Backoff when the worker gives no `retryAt`. */
  backoffDefaultMs: 5 * 60 * 1000,
});

const TRACKED_SELECTOR = `${CARD_SELECTOR}, ${WATCH_SELECTOR}`;
const IGNORED_SELECTOR = `.${OWN_CLASS}, .html5-video-player`;

type MemoState = "asking" | "title" | "none" | "backoff" | "pending" | "failed" | "gaveup";

/** What the page remembers about one video. */
interface Memo {
  state: MemoState;
  title?: string;
  /** Do not ask again before this time (ms). */
  at: number;
  /** `pending` answers so far. */
  tries: number;
  /** Failed asks so far. */
  failures: number;
}

interface Shown {
  el: HTMLElement;
  slot: TitleSlot;
  title: string;
  mark: boolean;
}

interface Tracked {
  el: Element;
  /** What the visibility observer watches: the card, or its first child when it has no box. */
  box: Element;
  watch: boolean;
  visible: boolean;
  /** The video the title belonged to when last read, and since when (ms). */
  seenId: string | null;
  firstSeen: number;
  shown: Shown | null;
}

function sameSlot(a: TitleSlot, b: TitleSlot): boolean {
  return (
    a.original === b.original && a.slot === b.slot && a.videoId === b.videoId && a.text === b.text
  );
}

function isOurs(node: Node): boolean {
  return node.nodeType === 1 && (node as Element).classList.contains(OWN_CLASS);
}

/**
 * An element with a box for IntersectionObserver to watch: a card host styled
 * `display: contents` has none, so its first child stands in. Read once per card.
 */
function boxOf(card: Element): Element {
  const view = card.ownerDocument.defaultView;
  if (view && card.firstElementChild && view.getComputedStyle(card).display === "contents") {
    return card.firstElementChild;
  }
  return card;
}

function hasElement(nodes: NodeList): boolean {
  for (const node of Array.from(nodes)) if (node.nodeType === 1 && !isOurs(node)) return true;
  return false;
}

export class Controller {
  private settings: Settings | null = null;
  private running = false;
  private dead = false;
  /** Bumped whenever remembered answers are thrown away; answers from before are ignored. */
  private generation = 0;
  private readonly memos = new Map<string, Memo>();
  /**
   * The worker said `off` for a reason that holds for every video (disabled, not
   * configured, unauthorized): no asks until the settings change. A backoff is per video.
   */
  private hold: OffReason | null = null;
  private readonly tracked = new Map<Element, Tracked>();
  /** Our elements on the page, and the title each one stands in for. */
  private readonly shownBy = new WeakMap<Element, Tracked>();
  /** Card by the element the visibility observer watches for it. */
  private readonly cardOfBox = new Map<Element, Element>();
  private observer: MutationObserver | null = null;
  private visibility: Visibility | null = null;
  private batchTimer: unknown = null;
  private wakeTimer: unknown = null;
  private wakeAt = Infinity;
  private readonly dirty = new Set<Element>();
  private rescan = false;
  private dearrow = false;
  private readonly tab = { ours: null as string | null, theirs: null as string | null };
  private watch = Controller.freshWatch();

  constructor(private readonly deps: ControllerDeps) {}

  private static freshWatch() {
    return {
      /** The video the watch page title was last read for. */
      id: null as string | null,
      /** Whether the title text belongs to `id`. */
      confirmed: false,
      /** The text the title had under `staleFor`, while the page moves to another video. */
      staleText: null as string | null,
      staleFor: null as string | null,
      navigating: false,
      since: 0,
      lastText: null as string | null,
    };
  }

  /** True once the extension was reloaded under the page; the controller never runs again. */
  get stopped(): boolean {
    return this.dead;
  }

  applySettings(next: Settings): void {
    if (this.dead) return;
    const prev = this.settings;
    this.settings = next;
    const wanted = next.enabled && isConfigured(next);
    if (!wanted) {
      if (this.running) this.stop();
      return;
    }
    if (!this.running || !prev) {
      this.start();
      return;
    }
    if (prev.serverUrl !== next.serverUrl || prev.token !== next.token) {
      this.forget(true);
    } else if (prev.markAiTitles !== next.markAiTitles) {
      this.forget(false);
    } else {
      return;
    }
    this.evaluateAll();
  }

  /** Take everything this extension added off the page and stop for good. */
  destroy(): void {
    if (this.dead) return;
    this.dead = true;
    this.stop();
  }

  private start(): void {
    const { doc } = this.deps;
    this.running = true;
    this.generation++;
    this.observer = new this.deps.MutationObserver((records) => this.onMutations(records));
    this.observer.observe(doc.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["href", "style", "class", "hidden"],
    });
    this.visibility = this.deps.visibility((el, visible) => this.onVisibility(el, visible));
    doc.addEventListener("yt-navigate-start", this.onNavigateStart);
    doc.addEventListener("yt-navigate-finish", this.onNavigateFinish);
    this.rescan = true;
    this.flush();
  }

  private stop(): void {
    const { doc } = this.deps;
    this.running = false;
    this.generation++;
    this.observer?.disconnect();
    this.observer = null;
    this.visibility?.disconnect();
    this.visibility = null;
    doc.removeEventListener("yt-navigate-start", this.onNavigateStart);
    doc.removeEventListener("yt-navigate-finish", this.onNavigateFinish);
    if (this.batchTimer !== null) this.deps.clearTimer(this.batchTimer);
    this.batchTimer = null;
    this.clearWake();
    for (const t of this.tracked.values()) this.removeShown(t);
    this.restoreTab();
    this.tracked.clear();
    this.cardOfBox.clear();
    this.dirty.clear();
    this.memos.clear();
    this.hold = null;
    this.watch = Controller.freshWatch();
  }

  /** Forget remembered answers: all of them, or only the `off` hold and the per-video waits. */
  private forget(all: boolean): void {
    this.generation++;
    this.hold = null;
    if (all) {
      this.memos.clear();
      for (const t of this.tracked.values()) this.drop(t);
      return;
    }
    for (const [id, memo] of this.memos) if (memo.state !== "title") this.memos.delete(id);
  }

  // ---- page changes ----

  private onMutations(records: MutationRecord[]): void {
    if (!this.running) return;
    let schedule = false;
    let tabTouched = false;
    for (const record of records) {
      const target =
        record.target.nodeType === 1 ? (record.target as Element) : record.target.parentElement;
      // Ours, and the player (captions, progress, overlays), never hold a title we track.
      if (!target || target.closest(IGNORED_SELECTOR)) continue;
      if (target.localName === "title") {
        tabTouched = true;
        continue;
      }
      if (record.type === "childList") {
        const nodes = [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)];
        if (nodes.length > 0 && nodes.every(isOurs)) {
          // Our own inserts and removals are ignored. A title of ours that something else
          // took away is put back in the next batch.
          for (const node of Array.from(record.removedNodes)) {
            const t = this.shownBy.get(node as Element);
            if (t) {
              this.dirty.add(t.el);
              schedule = true;
            }
          }
          continue;
        }
        if (hasElement(record.addedNodes) || hasElement(record.removedNodes)) {
          this.rescan = true;
          schedule = true;
        }
      }
      const owner = target.closest(TRACKED_SELECTOR);
      if (owner && this.tracked.has(owner)) {
        this.dirty.add(owner);
        schedule = true;
      }
    }
    // A recycled card or a re-rendered title loses our element at once, not a batch later.
    for (const el of this.dirty) {
      const t = this.tracked.get(el);
      if (t?.shown) this.recheckShown(t);
    }
    if (tabTouched) this.syncTab();
    if (schedule && this.batchTimer === null) {
      this.batchTimer = this.deps.setTimer(() => this.flush(), TIMING.batchMs);
    }
  }

  private readonly onNavigateStart = (): void => {
    if (!this.running) return;
    const w = this.watch;
    if (w.confirmed) {
      w.staleText = w.lastText;
      w.staleFor = w.id;
    }
    w.confirmed = false;
    w.navigating = true;
    w.since = this.deps.now();
    for (const t of this.tracked.values()) if (t.watch) this.drop(t);
    this.restoreTab();
  };

  private readonly onNavigateFinish = (): void => {
    if (!this.running) return;
    this.watch.navigating = false;
    this.rescan = true;
    this.flush();
  };

  private onVisibility(target: Element, visible: boolean): void {
    const t = this.tracked.get(this.cardOfBox.get(target) ?? target);
    if (!t || !this.running) return;
    t.visible = visible;
    if (visible) this.evaluate(t, this.deps.now());
  }

  private flush(): void {
    if (this.batchTimer !== null) this.deps.clearTimer(this.batchTimer);
    this.batchTimer = null;
    if (!this.running) return;
    const now = this.deps.now();
    this.dearrow = isDearrowActive(this.deps.doc);
    if (this.rescan) {
      this.rescan = false;
      this.discover();
    }
    for (const t of this.tracked.values()) if (t.watch) this.dirty.add(t.el);
    const dirty = [...this.dirty];
    this.dirty.clear();
    for (const el of dirty) {
      const t = this.tracked.get(el);
      if (t) this.evaluate(t, now);
    }
    this.syncTab();
  }

  /** Track new cards and the watch title; forget the ones that left the page. */
  private discover(): void {
    const { doc } = this.deps;
    for (const t of [...this.tracked.values()]) {
      if (t.el.isConnected) continue;
      this.removeShown(t);
      this.visibility?.unobserve(t.box);
      this.cardOfBox.delete(t.box);
      this.tracked.delete(t.el);
    }
    for (const el of Array.from(doc.querySelectorAll(CARD_SELECTOR))) {
      if (this.tracked.has(el)) continue;
      const t = this.track(el, false);
      this.cardOfBox.set(t.box, el);
      this.visibility?.observe(t.box);
    }
    const meta = findWatchMeta(doc);
    if (meta && !this.tracked.has(meta)) this.track(meta, true);
  }

  private track(el: Element, watch: boolean): Tracked {
    const t: Tracked = {
      el,
      box: watch ? el : boxOf(el),
      watch,
      visible: watch,
      seenId: null,
      firstSeen: 0,
      shown: null,
    };
    this.tracked.set(el, t);
    this.dirty.add(el);
    return t;
  }

  // ---- deciding what a title shows ----

  private read(t: Tracked): ReadResult {
    if (!t.watch) return readCard(t.el);
    if (t.el !== findWatchMeta(this.deps.doc)) return { ok: false, reason: "not_watch_page" };
    return readWatch(t.el, this.deps.pageHref());
  }

  /** The watch page title, once its text belongs to the video in the address bar. */
  private readWatchConfirmed(t: Tracked, now: number): ReadResult {
    const read = this.read(t);
    if (!read.ok) return read;
    const { videoId, text } = read.slot;
    const w = this.watch;
    if (videoId !== w.id) {
      if (w.confirmed) {
        w.staleText = w.lastText;
        w.staleFor = w.id;
      }
      w.id = videoId;
      w.confirmed = false;
      w.since = now;
    }
    if (!w.confirmed) {
      const fresh =
        now >= w.since + TIMING.watchSettleMs ||
        w.staleText === null ||
        (videoId !== w.staleFor && text !== w.staleText) ||
        (videoId === w.staleFor && !w.navigating);
      if (!fresh) {
        this.wake(w.since + TIMING.watchSettleMs);
        return { ok: false, reason: "empty" };
      }
      w.confirmed = true;
      w.navigating = false;
      w.staleText = null;
      w.staleFor = null;
    }
    w.lastText = text;
    return read;
  }

  /** Bring one title in line with what is known. Safe to call any number of times. */
  private evaluate(t: Tracked, now: number): void {
    if (!this.running) return;
    const read = t.watch ? this.readWatchConfirmed(t, now) : this.read(t);
    if (!read.ok) {
      this.drop(t);
      return;
    }
    const slot = read.slot;
    if (t.shown && !this.stillValid(t.shown, slot)) this.drop(t);
    if (t.seenId !== slot.videoId) {
      t.seenId = slot.videoId;
      t.firstSeen = now;
    }
    const state = dearrowState(slot);
    if (state === "community") {
      this.drop(t);
      return;
    }
    if (state === "deciding") return;
    if (this.dearrow && now < t.firstSeen + TIMING.graceMs) {
      this.wake(t.firstSeen + TIMING.graceMs);
      return;
    }
    const memo = this.memos.get(slot.videoId);
    if (memo?.state === "title" && memo.title !== undefined) {
      this.show(t, slot, memo.title);
      return;
    }
    if (t.visible) this.maybeAsk(slot.videoId, now);
  }

  private stillValid(shown: Shown, slot: TitleSlot): boolean {
    return (
      sameSlot(shown.slot, slot) &&
      shown.el.isConnected &&
      shown.el.parentElement === slot.slot &&
      this.memos.get(slot.videoId)?.state === "title"
    );
  }

  /** The quick check made inside the mutation callback: drop ours if it no longer fits. */
  private recheckShown(t: Tracked): void {
    const shown = t.shown;
    /* v8 ignore next */
    if (!shown) return;
    const read = this.read(t);
    if (!read.ok || !this.stillValid(shown, read.slot) || dearrowState(read.slot) === "community") {
      this.drop(t);
    }
  }

  private show(t: Tracked, slot: TitleSlot, title: string): void {
    const mark = this.settings?.markAiTitles === true;
    if (t.shown) {
      if (t.shown.title !== title || t.shown.mark !== mark) {
        renderTitle(t.shown.el, title, mark);
        t.shown.title = title;
        t.shown.mark = mark;
      }
    } else {
      const el = makeTitleElement(slot.original, title, slot.text, mark);
      slot.original.after(el);
      t.shown = { el, slot, title, mark };
      this.shownBy.set(el, t);
    }
    if (t.watch) this.syncTab();
  }

  private removeShown(t: Tracked): void {
    if (!t.shown) return;
    this.shownBy.delete(t.shown.el);
    t.shown.el.remove();
    t.shown = null;
  }

  private drop(t: Tracked): void {
    if (!t.shown) return;
    this.removeShown(t);
    if (t.watch) this.syncTab();
  }

  private evaluateAll(): void {
    if (!this.running) return;
    const now = this.deps.now();
    this.dearrow = isDearrowActive(this.deps.doc);
    for (const t of this.tracked.values()) this.evaluate(t, now);
    this.syncTab();
  }

  // ---- asking ----

  private maybeAsk(videoId: string, now: number): void {
    if (this.hold) return;
    const memo = this.memos.get(videoId);
    if (memo) {
      if (memo.state === "asking" || memo.state === "gaveup" || memo.state === "title") return;
      if (now < memo.at) {
        if (memo.state !== "none") this.wake(memo.at);
        return;
      }
    }
    this.ask(videoId, memo);
  }

  private ask(videoId: string, prev: Memo | undefined): void {
    const memo: Memo = {
      state: "asking",
      at: 0,
      tries: prev?.tries ?? 0,
      failures: prev?.failures ?? 0,
    };
    this.memos.set(videoId, memo);
    const generation = this.generation;
    let answer: Promise<unknown>;
    try {
      answer = Promise.resolve(this.deps.ask(videoId));
    } catch (error) {
      answer = Promise.reject(error);
    }
    answer.then(
      (value) => this.onAnswer(videoId, memo, value, generation),
      (error: unknown) => this.onFailure(videoId, memo, error, generation),
    );
  }

  private later(retryAtSeconds: number, now: number): number {
    return Math.max(retryAtSeconds * 1000, now + TIMING.minDelayMs);
  }

  private onAnswer(videoId: string, memo: Memo, value: unknown, generation: number): void {
    if (generation !== this.generation || !this.running) return;
    const answer = parseAnswer(value);
    if (!answer) {
      this.onFailure(videoId, memo, new Error("not an answer"), generation);
      return;
    }
    const now = this.deps.now();
    switch (answer.kind) {
      case "title":
        this.memos.set(videoId, { ...memo, state: "title", title: answer.title, failures: 0 });
        for (const t of this.tracked.values()) if (t.seenId === videoId) this.evaluate(t, now);
        return;
      case "none":
        this.memos.set(videoId, { ...memo, state: "none", at: this.later(answer.retryAt, now) });
        return;
      case "pending": {
        const tries = memo.tries + 1;
        if (tries >= TIMING.maxPendingTries) {
          this.memos.set(videoId, { ...memo, state: "gaveup", tries });
          return;
        }
        const at = this.later(answer.retryAt, now);
        this.memos.set(videoId, { ...memo, state: "pending", at, tries });
        this.wake(at);
        return;
      }
      case "off": {
        if (answer.reason !== "backoff") {
          this.memos.delete(videoId);
          this.hold = answer.reason;
          return;
        }
        // The worker still answers from its cache during a backoff; only this video waits.
        const at =
          answer.retryAt !== undefined
            ? this.later(answer.retryAt, now)
            : now + TIMING.backoffDefaultMs;
        this.memos.set(videoId, { ...memo, state: "backoff", at });
        this.wake(at);
        return;
      }
    }
  }

  private onFailure(videoId: string, memo: Memo, error: unknown, generation: number): void {
    if (this.dead) return;
    if (isContextInvalidated(error)) {
      this.destroy();
      return;
    }
    if (generation !== this.generation || !this.running) return;
    const failures = memo.failures + 1;
    if (failures > TIMING.maxFailures) {
      this.memos.set(videoId, { ...memo, state: "gaveup", failures });
      return;
    }
    const at = this.deps.now() + TIMING.failureBaseMs * 2 ** (failures - 1);
    this.memos.set(videoId, { ...memo, state: "failed", at, failures });
    this.wake(at);
  }

  // ---- the one timer ----

  private wake(at: number): void {
    if (at >= this.wakeAt) return;
    this.clearWake();
    this.wakeAt = at;
    this.wakeTimer = this.deps.setTimer(
      () => {
        this.wakeTimer = null;
        this.wakeAt = Infinity;
        this.evaluateAll();
      },
      Math.max(0, at - this.deps.now()),
    );
  }

  private clearWake(): void {
    if (this.wakeTimer !== null) this.deps.clearTimer(this.wakeTimer);
    this.wakeTimer = null;
    this.wakeAt = Infinity;
  }

  // ---- the tab title ----

  private syncTab(): void {
    const { doc } = this.deps;
    let title: string | null = null;
    if (this.running && !isDearrowActive(doc)) {
      const pageId = watchPageVideoId(this.deps.pageHref());
      for (const t of this.tracked.values()) {
        if (t.watch && t.shown && t.shown.slot.videoId === pageId) title = t.shown.title;
      }
    }
    if (title === null) {
      this.restoreTab();
      return;
    }
    const current = doc.title;
    if (current !== this.tab.ours) this.tab.theirs = current;
    const wanted = composeTabTitle(this.tab.theirs ?? current, title);
    this.tab.ours = wanted;
    if (current !== wanted) doc.title = wanted;
  }

  private restoreTab(): void {
    if (this.tab.ours === null) return;
    const { doc } = this.deps;
    if (doc.title === this.tab.ours && this.tab.theirs !== null) doc.title = this.tab.theirs;
    this.tab.ours = null;
    this.tab.theirs = null;
  }
}
