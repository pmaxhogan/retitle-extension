/** Lowercase hex SHA-256 of a string, as UTF-8. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  let hex = "";
  for (const byte of new Uint8Array(digest)) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

/** How many hex characters of the hash a look up sends: 65,536 buckets. */
export const PREFIX_LENGTH = 4;

/** How many hex characters key an entry in a retitle look up answer. */
export const ENTRY_KEY_LENGTH = 32;

export interface VideoHash {
  /** What a look up sends instead of the video id. */
  prefix: string;
  /** The key of this video's entry in a retitle look up answer. */
  entryKey: string;
  /** The whole hash: DeArrow keys its answer by video id, and checks need the full value. */
  full: string;
}

export async function hashVideoId(videoId: string): Promise<VideoHash> {
  const full = await sha256Hex(videoId);
  return { prefix: full.slice(0, PREFIX_LENGTH), entryKey: full.slice(0, ENTRY_KEY_LENGTH), full };
}
