import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Put the body of a real page file (src/options/options.html, ...) into the test document. */
export function loadPage(file: string): void {
  const html = readFileSync(join(process.cwd(), "src", file), "utf8");
  const parsed = new DOMParser().parseFromString(html, "text/html");
  parsed.body.querySelectorAll("script").forEach((s) => s.remove());
  document.body.innerHTML = parsed.body.innerHTML;
}

export function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`no #${id}`);
  return found as T;
}

/** Let queued promise callbacks run. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}
