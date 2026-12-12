/** Everything the user can set. Kept in `chrome.storage.local` under SETTINGS_KEY. */
export interface Settings {
  /** Master switch. Off: every title on the page is the one YouTube sent. */
  enabled: boolean;
  /** Origin of the retitle server, such as "https://retitle.example.org". Empty: not set. */
  serverUrl: string;
  /** Bearer token for the server. Empty is allowed: a server in public mode needs none. */
  token: string;
  /**
   * Show DeArrow's community title for a video that has one. Only used when the DeArrow
   * extension is not active on the page: when it is, its titles are left to it.
   */
  showCommunityTitles: boolean;
  /** Where DeArrow's API is. Only changed for a mirror or a test. */
  dearrowApiUrl: string;
  /** Put a small mark in front of a title that a model wrote. */
  markAiTitles: boolean;
}

export const DEFAULT_DEARROW_API_URL = "https://sponsor.ajay.app";

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  enabled: true,
  serverUrl: "",
  token: "",
  showCommunityTitles: true,
  dearrowApiUrl: DEFAULT_DEARROW_API_URL,
  markAiTitles: false,
});

export const SETTINGS_KEY = "settings";

/**
 * The origin of a server address the user typed, or null when it is not one this
 * extension will talk to: https anywhere, http only on this computer.
 */
export function normaliseServerUrl(input: string): string | null {
  const text = input.trim();
  if (text === "") return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.username !== "" || url.password !== "") return null;
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null;
  return url.origin;
}

/** Stored settings with every missing or mistyped field replaced by its default. */
export function withDefaults(stored: unknown): Settings {
  const raw =
    typeof stored === "object" && stored !== null ? (stored as Record<string, unknown>) : {};
  const bool = (key: keyof Settings): boolean =>
    typeof raw[key] === "boolean" ? raw[key] : (DEFAULT_SETTINGS[key] as boolean);
  const origin = (value: unknown, fallback: string): string =>
    typeof value === "string" ? (normaliseServerUrl(value) ?? fallback) : fallback;
  return {
    enabled: bool("enabled"),
    serverUrl: origin(raw.serverUrl, ""),
    token: typeof raw.token === "string" ? raw.token.trim() : "",
    showCommunityTitles: bool("showCommunityTitles"),
    dearrowApiUrl: origin(raw.dearrowApiUrl, DEFAULT_DEARROW_API_URL),
    markAiTitles: bool("markAiTitles"),
  };
}

/** True when there is a server to ask. */
export function isConfigured(settings: Settings): boolean {
  return settings.serverUrl !== "";
}

type StorageArea = Pick<chrome.storage.StorageArea, "get" | "set">;

export async function loadSettings(area: StorageArea = chrome.storage.local): Promise<Settings> {
  const stored = await area.get(SETTINGS_KEY);
  return withDefaults(stored[SETTINGS_KEY]);
}

export async function saveSettings(
  settings: Settings,
  area: StorageArea = chrome.storage.local,
): Promise<Settings> {
  const clean = withDefaults(settings);
  await area.set({ [SETTINGS_KEY]: clean });
  return clean;
}
