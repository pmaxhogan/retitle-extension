/** What a link on a YouTube page points at, when that is a single video. */
export interface VideoRef {
  videoId: string;
  /** `shorts` links are never given a title: the server does not title Shorts. */
  kind: "watch" | "shorts" | "live" | "embed";
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export function isVideoId(value: unknown): value is string {
  return typeof value === "string" && VIDEO_ID.test(value);
}

/**
 * The video a link points at. `href` may be relative ("/watch?v=...") or absolute.
 * Links to other sites, to channels, to playlists without a video and to anything
 * else answer null.
 */
export function videoRefFromHref(href: string | null | undefined): VideoRef | null {
  if (!href) return null;
  let url: URL;
  try {
    url = new URL(href, "https://www.youtube.com");
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (host === "youtu.be") {
    const id = url.pathname.slice(1).split("/")[0];
    return isVideoId(id) ? { videoId: id, kind: "watch" } : null;
  }
  if (host !== "youtube.com" && !host.endsWith(".youtube.com")) return null;

  if (url.pathname === "/watch") {
    const id = url.searchParams.get("v");
    return isVideoId(id) ? { videoId: id, kind: "watch" } : null;
  }
  const parts = url.pathname.split("/").filter((part) => part !== "");
  const [first, second] = parts;
  if ((first === "shorts" || first === "live" || first === "embed") && isVideoId(second)) {
    return { videoId: second, kind: first };
  }
  return null;
}
