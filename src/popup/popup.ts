/**
 * The toolbar popup. `initPopup` takes the document and everything that touches the
 * browser, so the tests can run it in jsdom. The last lines start it in the real popup.
 */
import { describeStatus, isStatusAnswer, localTime, sendToWorker } from "../options/status-text.ts";
import { loadSettings, saveSettings } from "../shared/settings.ts";
import type { OptionsDeps } from "../options/options.ts";

export interface PopupDeps extends Pick<OptionsDeps, "send" | "load" | "save" | "formatTime"> {
  openOptions: () => void;
}

export function defaultDeps(): PopupDeps {
  return {
    send: sendToWorker,
    load: () => loadSettings(),
    save: (settings) => saveSettings(settings),
    formatTime: localTime,
    openOptions: () => void chrome.runtime.openOptionsPage(),
  };
}

function byId<T extends HTMLElement>(doc: Document, id: string): T {
  const element = doc.getElementById(id);
  if (!element) throw new Error(`popup.html has no #${id}`);
  return element as T;
}

export async function initPopup(doc: Document, deps: PopupDeps): Promise<void> {
  const enabled = byId<HTMLInputElement>(doc, "enabled");
  const statusLine = byId<HTMLElement>(doc, "status-line");
  const optionsButton = byId<HTMLButtonElement>(doc, "open-options");

  async function refreshStatus(): Promise<void> {
    let answer: unknown;
    try {
      answer = await deps.send({ type: "retitle:status" });
    } catch {
      answer = null;
    }
    if (!isStatusAnswer(answer)) {
      statusLine.textContent = "Status unknown. The extension did not answer.";
      statusLine.dataset.tone = "bad";
      return;
    }
    const described = describeStatus(answer, deps.formatTime);
    statusLine.textContent = described.text;
    statusLine.dataset.tone = described.tone;
  }

  enabled.checked = (await deps.load()).enabled;

  enabled.addEventListener("change", () => {
    void (async () => {
      try {
        await deps.save({ ...(await deps.load()), enabled: enabled.checked });
      } catch {
        statusLine.textContent = "Could not save the setting.";
        statusLine.dataset.tone = "bad";
        return;
      }
      await refreshStatus();
    })();
  });

  optionsButton.addEventListener("click", () => deps.openOptions());

  await refreshStatus();
}

if (typeof chrome !== "undefined" && chrome.runtime?.id && document.getElementById("app")) {
  void initPopup(document, defaultDeps());
}
