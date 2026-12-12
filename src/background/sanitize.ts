/** The longest title shown. YouTube's own limit is 100 characters. */
export const MAX_TITLE_LENGTH = 200;

function isControl(code: number): boolean {
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029;
}

/** Characters that change how text reads or hides: direction overrides, zero width marks. */
function isInvisible(code: number): boolean {
  return (
    code === 0x200b ||
    code === 0x200e ||
    code === 0x200f ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069) ||
    code === 0xfeff
  );
}

/**
 * A title from the server, made safe to show as plain text, or null when it is not one
 * worth showing: not a string, empty once cleaned, or absurdly long. Control characters
 * become spaces, invisible direction marks go, runs of white space collapse to one space.
 * Nothing is escaped: the page puts a title on the screen with `textContent`.
 */
export function sanitizeTitle(value: unknown): string | null {
  if (typeof value !== "string" || value.length > MAX_TITLE_LENGTH * 4) return null;
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (isInvisible(code)) continue;
    out += isControl(code) ? " " : char;
  }
  const title = out.replace(/\s+/g, " ").trim();
  if (title === "" || title.length > MAX_TITLE_LENGTH) return null;
  return title;
}
