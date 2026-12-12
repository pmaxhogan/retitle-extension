/**
 * The options page. `initOptions` takes the document and everything that touches the
 * browser, so the tests can run it in jsdom. The last lines start it in the real page.
 */
import type { Request } from "../shared/messages.ts";
import {
  DEFAULT_SETTINGS,
  isConfigured,
  loadSettings,
  normaliseServerUrl,
  saveSettings,
  type Settings,
} from "../shared/settings.ts";
import {
  describeStatus,
  describeTest,
  isStatusAnswer,
  isTestAnswer,
  localTime,
  sendToWorker,
  type Tone,
} from "./status-text.ts";

export interface OptionsDeps {
  send: (message: Request) => Promise<unknown>;
  load: () => Promise<Settings>;
  save: (settings: Settings) => Promise<Settings>;
  formatTime: (seconds: number) => string;
}

export function defaultDeps(): OptionsDeps {
  return {
    send: sendToWorker,
    load: () => loadSettings(),
    save: (settings) => saveSettings(settings),
    formatTime: localTime,
  };
}

function byId<T extends HTMLElement>(doc: Document, id: string): T {
  const element = doc.getElementById(id);
  if (!element) throw new Error(`options.html has no #${id}`);
  return element as T;
}

const BAD_ADDRESS =
  "That address will not work. Use https, for example https://retitle.example.org. " +
  "Plain http is allowed only for localhost.";
const NO_ANSWER = "The extension did not answer. Reload it and try again.";

export async function initOptions(doc: Document, deps: OptionsDeps): Promise<void> {
  const enabled = byId<HTMLInputElement>(doc, "enabled");
  const markAi = byId<HTMLInputElement>(doc, "mark-ai");
  const serverUrl = byId<HTMLInputElement>(doc, "server-url");
  const token = byId<HTMLInputElement>(doc, "token");
  const toggleToken = byId<HTMLButtonElement>(doc, "toggle-token");
  const testButton = byId<HTMLButtonElement>(doc, "test");
  const saveButton = byId<HTMLButtonElement>(doc, "save");
  const forgetButton = byId<HTMLButtonElement>(doc, "forget");
  const message = byId<HTMLElement>(doc, "message");
  const emptyState = byId<HTMLElement>(doc, "empty-state");
  const statusLine = byId<HTMLElement>(doc, "status-line");
  const statusError = byId<HTMLElement>(doc, "status-error");
  const statusCache = byId<HTMLElement>(doc, "status-cache");

  let stored: Settings = { ...DEFAULT_SETTINGS };
  /** The address and token of the last successful test, to say whether a save was tested. */
  let testedKey: string | null = null;

  const keyOf = (url: string, tokenText: string): string => `${url}\n${tokenText}`;

  function say(text: string, tone: Tone): void {
    message.textContent = text;
    message.dataset.tone = tone;
    // What a button said must be in view, also in a short window. Only when there is
    // something to read; "nearest" does nothing when it already shows.
    if (text !== "" && typeof message.scrollIntoView === "function") {
      message.scrollIntoView({ block: "nearest" });
    }
  }

  async function refreshStatus(): Promise<void> {
    emptyState.hidden = isConfigured(stored);
    let answer: unknown;
    try {
      answer = await deps.send({ type: "retitle:status" });
    } catch {
      answer = null;
    }
    if (!isStatusAnswer(answer)) {
      statusLine.textContent = "Status unknown. The extension did not answer.";
      statusLine.dataset.tone = "bad";
      statusError.textContent = "";
      statusCache.textContent = "";
      return;
    }
    const described = describeStatus(answer, deps.formatTime);
    statusLine.textContent = described.text;
    statusLine.dataset.tone = described.tone;
    statusError.textContent = answer.lastError ? `Last error: ${answer.lastError}` : "";
    const { titles, none } = answer.cached;
    statusCache.textContent =
      `Cached on this computer until the browser closes: ${titles} ` +
      `${titles === 1 ? "title" : "titles"} and ${none} ` +
      `${none === 1 ? "video" : "videos"} with no title.`;
  }

  async function saveSwitches(): Promise<void> {
    try {
      stored = await deps.save({
        ...stored,
        enabled: enabled.checked,
        markAiTitles: markAi.checked,
      });
      say("Saved.", "good");
    } catch {
      say("Could not save the setting.", "bad");
    }
    await refreshStatus();
  }

  const settings = await deps.load();
  stored = settings;
  enabled.checked = settings.enabled;
  markAi.checked = settings.markAiTitles;
  serverUrl.value = settings.serverUrl;
  token.value = settings.token;

  enabled.addEventListener("change", () => void saveSwitches());
  markAi.addEventListener("change", () => void saveSwitches());

  toggleToken.addEventListener("click", () => {
    const show = token.type === "password";
    token.type = show ? "text" : "password";
    toggleToken.textContent = show ? "Hide" : "Show";
    toggleToken.setAttribute("aria-pressed", String(show));
  });

  testButton.addEventListener("click", () => {
    void (async () => {
      testButton.disabled = true;
      say("Testing...", "off");
      const typedUrl = serverUrl.value.trim();
      const typedToken = token.value.trim();
      try {
        const answer = await deps.send({
          type: "retitle:test",
          serverUrl: typedUrl,
          token: typedToken,
        });
        if (!isTestAnswer(answer)) {
          say(NO_ANSWER, "bad");
        } else {
          const described = describeTest(answer);
          say(described.text, described.tone);
          if (answer.ok) {
            const origin = normaliseServerUrl(typedUrl);
            testedKey = origin === null ? null : keyOf(origin, typedToken);
          }
        }
      } catch {
        say(NO_ANSWER, "bad");
      } finally {
        testButton.disabled = false;
      }
    })();
  });

  saveButton.addEventListener("click", () => {
    void (async () => {
      const typedUrl = serverUrl.value.trim();
      const typedToken = token.value.trim();
      const origin = typedUrl === "" ? "" : normaliseServerUrl(typedUrl);
      if (origin === null) {
        say(BAD_ADDRESS, "bad");
        return;
      }
      try {
        stored = await deps.save({
          ...stored,
          enabled: enabled.checked,
          markAiTitles: markAi.checked,
          serverUrl: origin,
          token: typedToken,
        });
      } catch {
        say("Could not save the settings.", "bad");
        return;
      }
      serverUrl.value = stored.serverUrl;
      token.value = stored.token;
      if (stored.serverUrl === "") {
        say("Saved. No server is set, so nothing will change on YouTube.", "warn");
      } else if (testedKey === keyOf(stored.serverUrl, stored.token)) {
        say("Saved.", "good");
      } else {
        say("Saved. These settings have not been tested yet. Use Test to check them.", "warn");
      }
      await refreshStatus();
    })();
  });

  forgetButton.addEventListener("click", () => {
    void (async () => {
      try {
        await deps.send({ type: "retitle:clear" });
        say("Cached titles forgotten.", "good");
      } catch {
        say(NO_ANSWER, "bad");
      }
      await refreshStatus();
    })();
  });

  await refreshStatus();
}

// Start in the real options page (not when a test imports this file).
if (typeof chrome !== "undefined" && chrome.runtime?.id && document.getElementById("app")) {
  void initOptions(document, defaultDeps());
}
