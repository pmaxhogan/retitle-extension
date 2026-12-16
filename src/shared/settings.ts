/**
 * Everything the user can set. Kept in `chrome.storage.sync` under SETTINGS_KEY, so Chrome Sync
 * carries it to the user's other computers. Versions up to 0.1 kept it in `chrome.storage.local`;
 * `loadSettings` moves it from there the first time.
 */
export interface Settings {
  /** Master switch. Off: every title on the page is the one YouTube sent. */
  enabled: boolean;
  /** Origin of the retitle server, such as "https://retitle.example.org". Empty: not set. */
  serverUrl: string;
  /** Bearer token for the server. Empty is allowed: a server in public mode needs none. */
  token: string;
  /** Put a small mark in front of a title that a model wrote. */
  markAiTitles: boolean;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  enabled: true,
  serverUrl: "",
  token: "",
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
  return {
    enabled: bool("enabled"),
    serverUrl: typeof raw.serverUrl === "string" ? (normaliseServerUrl(raw.serverUrl) ?? "") : "",
    token: typeof raw.token === "string" ? raw.token.trim() : "",
    markAiTitles: bool("markAiTitles"),
  };
}

/** True when there is a server to ask. */
export function isConfigured(settings: Settings): boolean {
  return settings.serverUrl !== "";
}

type StorageArea = Pick<chrome.storage.StorageArea, "get" | "set">;
type LegacyArea = Pick<chrome.storage.StorageArea, "get" | "remove">;

/** The storage area change events name for the settings. */
export const SETTINGS_AREA = "sync";

/**
 * The stored settings. When the sync area has none but the local area does (an install from
 * before settings synced), they are copied to sync and removed from local, then returned.
 */
export async function loadSettings(
  area: StorageArea = chrome.storage.sync,
  legacy: LegacyArea = chrome.storage.local,
): Promise<Settings> {
  const stored = (await area.get(SETTINGS_KEY))[SETTINGS_KEY];
  if (stored !== undefined) return withDefaults(stored);
  const old = (await legacy.get(SETTINGS_KEY))[SETTINGS_KEY];
  if (old === undefined) return withDefaults(undefined);
  const clean = withDefaults(old);
  await area.set({ [SETTINGS_KEY]: clean });
  await legacy.remove(SETTINGS_KEY);
  return clean;
}

export async function saveSettings(
  settings: Settings,
  area: StorageArea = chrome.storage.sync,
): Promise<Settings> {
  const clean = withDefaults(settings);
  await area.set({ [SETTINGS_KEY]: clean });
  return clean;
}
