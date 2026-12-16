// Content script entry: wires the browser into the controller. Everything else is in
// controller.ts (behaviour) and page.ts (what is where on a YouTube page).
import type { TitleRequest } from "../shared/messages.ts";
import { loadSettings, SETTINGS_AREA, SETTINGS_KEY, withDefaults } from "../shared/settings.ts";
import { Controller } from "./controller.ts";
import { intersectionVisibility } from "./visibility.ts";

const controller = new Controller({
  doc: document,
  pageHref: () => location.href,
  ask: async (videoId) => {
    const request: TitleRequest = { type: "retitle:get", videoId };
    return chrome.runtime.sendMessage(request);
  },
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  visibility: intersectionVisibility(IntersectionObserver),
  MutationObserver,
});

// A settings read that fails leaves the page as YouTube sent it.
loadSettings().then(
  (settings) => controller.applySettings(settings),
  () => undefined,
);

chrome.storage.onChanged.addListener((changes, area) => {
  const change = changes[SETTINGS_KEY];
  if (area !== SETTINGS_AREA || !change) return;
  controller.applySettings(withDefaults(change.newValue));
});
