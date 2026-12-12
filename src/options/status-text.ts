import type { StatusAnswer, TestAnswer } from "../shared/messages.ts";

export type Tone = "good" | "warn" | "off" | "bad";

export interface StatusText {
  text: string;
  tone: Tone;
}

/** The status in plain words. `formatTime` turns Unix seconds into a local time of day. */
export function describeStatus(
  status: StatusAnswer,
  formatTime: (seconds: number) => string,
): StatusText {
  switch (status.state) {
    case "ok":
      if (status.generatePausedUntil !== undefined) {
        return {
          text:
            `Working, but the server is not writing new titles until ` +
            `${formatTime(status.generatePausedUntil)}. Titles it already has still show.`,
          tone: "warn",
        };
      }
      return { text: "Working.", tone: "good" };
    case "disabled":
      return { text: "Switched off. Every title is the one YouTube sent.", tone: "off" };
    case "not_configured":
      return { text: "No server set. Nothing happens until you enter one.", tone: "warn" };
    case "unauthorized":
      return { text: "The server refused the token. Check the token in the options.", tone: "bad" };
    case "backoff":
      return {
        text:
          status.backoffUntil === undefined
            ? "Paused after an error."
            : `Paused until ${formatTime(status.backoffUntil)} after an error.`,
        tone: "warn",
      };
  }
}

/** The answer to a test, in plain words. */
export function describeTest(answer: TestAnswer): StatusText {
  if (answer.ok) {
    const version =
      answer.promptVersion === null ? "" : ` It uses prompt version ${answer.promptVersion}.`;
    return { text: `Works. The server answered as a retitle server.${version}`, tone: "good" };
  }
  const detail = answer.detail === "" ? "" : ` (${answer.detail})`;
  switch (answer.problem) {
    case "bad_address":
      return {
        text: `That address will not work. Use https, or http only for localhost.${detail}`,
        tone: "bad",
      };
    case "unreachable":
      return {
        text: `Could not reach the server. Check the address and your connection.${detail}`,
        tone: "bad",
      };
    case "not_retitle":
      return {
        text: `That address answered, but it is not a retitle server.${detail}`,
        tone: "bad",
      };
    case "unauthorized":
      return { text: `The server refused the token.${detail}`, tone: "bad" };
  }
}

export function isStatusAnswer(value: unknown): value is StatusAnswer {
  if (typeof value !== "object" || value === null) return false;
  const v = value as { state?: unknown; cached?: unknown };
  return (
    (v.state === "ok" ||
      v.state === "disabled" ||
      v.state === "not_configured" ||
      v.state === "unauthorized" ||
      v.state === "backoff") &&
    typeof v.cached === "object" &&
    v.cached !== null
  );
}

export function isTestAnswer(value: unknown): value is TestAnswer {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { ok?: unknown }).ok === "boolean"
  );
}

/** Seconds since the epoch as a local time of day, such as "3:42 PM". */
export function localTime(seconds: number): string {
  return new Date(seconds * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function sendToWorker(message: unknown): Promise<unknown> {
  return chrome.runtime.sendMessage(message);
}
