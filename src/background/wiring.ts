/** Connects the service to the extension's event sources. Kept apart so a test can drive it. */
import { isRequest, nowSeconds, type Request } from "../shared/messages.ts";
import { SETTINGS_AREA, SETTINGS_KEY } from "../shared/settings.ts";
import type { Service } from "./service.ts";

type Respond = (response: unknown) => void;

export interface ChromeEvents {
  runtime: {
    onMessage: {
      addListener(
        listener: (message: unknown, sender: unknown, sendResponse: Respond) => boolean | void,
      ): void;
    };
  };
  storage: {
    onChanged: {
      addListener(listener: (changes: Record<string, unknown>, areaName: string) => void): void;
    };
  };
}

function answer(service: Service, request: Request): Promise<unknown> {
  switch (request.type) {
    case "retitle:get":
      return service.getTitle((request as { videoId?: unknown }).videoId);
    case "retitle:status":
      return service.status();
    case "retitle:test": {
      const { serverUrl, token } = request as { serverUrl?: unknown; token?: unknown };
      return service.test(serverUrl, token);
    }
    case "retitle:clear":
      // Answered with the new status, so the page can show the emptied counts.
      return service.clear();
  }
}

export function register(events: ChromeEvents, service: Service): void {
  events.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!isRequest(message)) return false;
    // The service never rejects; the catch is the last line, so a page always gets an answer.
    answer(service, message)
      .catch(() => ({ kind: "none", retryAt: nowSeconds() + 300 }))
      .then((response) => {
        try {
          sendResponse(response);
        } catch {
          // The page went away before the answer arrived.
        }
      });
    return true;
  });
  events.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === SETTINGS_AREA && SETTINGS_KEY in changes) service.settingsChanged();
  });
}
