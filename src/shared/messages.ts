/**
 * The messages between the pages of the extension (content script, options, popup) and
 * its service worker. Every request is sent with `chrome.runtime.sendMessage` and is
 * answered with the matching answer type. Times are Unix seconds.
 */

export type TitleAnswer =
  /** A title from the retitle server. The text is ready for display. */
  | { kind: "title"; title: string }
  /** Nothing to show for this video. Do not ask again before `retryAt`. */
  | { kind: "none"; retryAt: number }
  /** A title is being made, or the server is pacing itself. Ask again at `retryAt`. */
  | { kind: "pending"; retryAt: number }
  /**
   * The extension is not answering right now: switched off, no server set, the server
   * refused the token, or requests are held back after an error. `disabled`,
   * `not_configured` and `unauthorized` hold for every video until the settings change.
   * `backoff` is about this one video (the worker would need the network for it) and
   * carries `retryAt`: other videos may still be answered from what the worker holds.
   */
  | { kind: "off"; reason: OffReason; retryAt?: number };

export type OffReason = "disabled" | "not_configured" | "unauthorized" | "backoff";

/** Content script -> service worker: the title to show for one video. */
export interface TitleRequest {
  type: "retitle:get";
  videoId: string;
}

/** Popup and options -> service worker: how things stand. */
export interface StatusRequest {
  type: "retitle:status";
}

export interface StatusAnswer {
  state: "ok" | OffReason;
  /** Set while `state` is `backoff`. */
  backoffUntil?: number;
  /**
   * Set while the server is not writing new titles (it is over a limit, or paused): titles
   * it already holds are still looked up and shown. `state` stays `ok`.
   */
  generatePausedUntil?: number;
  /** The last failure, in plain words, for the options page. Never holds a video id or the token. */
  lastError?: string;
  /** Answers kept on this computer: videos with a title, and videos known to have none. */
  cached: { titles: number; none: number };
}

/** Options -> service worker: try a server address and token before they are saved. */
export interface TestRequest {
  type: "retitle:test";
  serverUrl: string;
  token: string;
}

export type TestAnswer =
  | { ok: true; promptVersion: number | null }
  | {
      ok: false;
      problem: "bad_address" | "unreachable" | "not_retitle" | "unauthorized";
      detail: string;
    };

/** Options and popup -> service worker: forget every cached answer. */
export interface ClearCacheRequest {
  type: "retitle:clear";
}

export type Request = TitleRequest | StatusRequest | TestRequest | ClearCacheRequest;

export function isRequest(message: unknown): message is Request {
  if (typeof message !== "object" || message === null) return false;
  const type = (message as { type?: unknown }).type;
  return (
    type === "retitle:get" ||
    type === "retitle:status" ||
    type === "retitle:test" ||
    type === "retitle:clear"
  );
}

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
