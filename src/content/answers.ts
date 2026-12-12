/** Reading what the service worker sends back, and the browser tab title. */
import type { OffReason, TitleAnswer } from "../shared/messages.ts";

const OFF_REASONS: readonly OffReason[] = ["disabled", "not_configured", "unauthorized", "backoff"];

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** The answer when it has the shape of a `TitleAnswer`, else null (treated as no answer). */
export function parseAnswer(value: unknown): TitleAnswer | null {
  if (typeof value !== "object" || value === null) return null;
  const answer = value as Record<string, unknown>;
  switch (answer.kind) {
    case "title":
      return typeof answer.title === "string" && answer.title.trim() !== ""
        ? { kind: "title", title: answer.title.trim() }
        : null;
    case "none":
    case "pending":
      return isTime(answer.retryAt) ? { kind: answer.kind, retryAt: answer.retryAt } : null;
    case "off": {
      const reason = answer.reason as OffReason;
      if (!OFF_REASONS.includes(reason)) return null;
      return isTime(answer.retryAt)
        ? { kind: "off", reason, retryAt: answer.retryAt }
        : { kind: "off", reason };
    }
    default:
      return null;
  }
}

/** True for the error Chrome throws once the extension was reloaded or updated under the page. */
export function isContextInvalidated(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /extension context invalidated/i.test(message);
}

const COUNT_PREFIX = /^\(\d+\+?\) /;
const SUFFIX = " - YouTube";

/**
 * The tab title YouTube would show with `title` in place of the video's own title: its
 * `(N) ` notification prefix and ` - YouTube` suffix stay.
 */
export function composeTabTitle(youtubeTitle: string, title: string): string {
  const prefix = COUNT_PREFIX.exec(youtubeTitle)?.[0] ?? "";
  const suffix = youtubeTitle.endsWith(SUFFIX) ? SUFFIX : "";
  return `${prefix}${title}${suffix}`;
}
