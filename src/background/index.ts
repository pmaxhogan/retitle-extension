// Service worker entry. Placeholder until the resolver lands: every request is answered "off".
import { isRequest } from "../shared/messages.ts";

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!isRequest(message)) return false;
  sendResponse({ kind: "off", reason: "not_configured" });
  return false;
});
