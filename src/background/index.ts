// Service worker entry. Listeners are registered at the top level, as a service worker needs.
import { loadSettings } from "../shared/settings.ts";
import { createService } from "./service.ts";
import { register } from "./wiring.ts";

const service = createService({
  // Wrapped: a bare `fetch` called as a method of another object throws "Illegal invocation".
  fetch: (input, init) => fetch(input, init),
  storage: {
    get: (keys) => chrome.storage.session.get(keys),
    set: (items) => chrome.storage.session.set(items),
  },
  now: () => Date.now(),
  loadSettings: () => loadSettings(),
});

register(chrome, service);
