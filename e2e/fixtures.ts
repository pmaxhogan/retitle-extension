import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { test as base, chromium, expect, type BrowserContext, type Page } from "@playwright/test";

import { SETTINGS_KEY } from "../src/shared/settings.ts";
import { startMockServer, type MockServer } from "./mock-server.ts";

const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");

export interface Harness {
  context: BrowserContext;
  extensionId: string;
  server: MockServer;
  /** Pages served in place of www.youtube.com, by path (with the query string). */
  serve(pathAndQuery: string, html: string): void;
  /** Every request a page made to somewhere that is neither a served page nor the mock server. */
  strays: string[];
  /** Fill in the options page with the mock server's address and token, and save. */
  configure(options?: { token?: string; markAiTitles?: boolean }): Promise<void>;
  /** Open one of the extension's own pages, once it has loaded the settings and is wired up. */
  openOwn(name: "options" | "popup"): Promise<Page>;
  /** Open a served page. */
  open(pathAndQuery: string): Promise<Page>;
}

export const test = base.extend<{ harness: Harness }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads the fixture names from this pattern
  harness: async ({}, use) => {
    const server = await startMockServer();
    const profile = mkdtempSync(join(tmpdir(), "retitle-e2e-"));
    const context = await chromium.launchPersistentContext(profile, {
      // The "chromium" channel is the full browser in the new headless mode: extensions load.
      channel: "chromium",
      args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    });

    const pages = new Map<string, string>();
    const strays: string[] = [];
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      // The extension's own pages and the mock server are the only real places.
      if (url.protocol === "chrome-extension:" || url.origin === server.origin) {
        return route.continue();
      }
      if (url.origin === "https://www.youtube.com") {
        // A path no test serves (the favicon, say) is simply not there. Nothing is fetched.
        const html = pages.get(url.pathname + url.search);
        return route.fulfill(
          html === undefined
            ? { status: 404, contentType: "text/plain", body: "not served" }
            : { status: 200, contentType: "text/html; charset=utf-8", body: html },
        );
      }
      strays.push(url.href);
      return route.abort();
    });

    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent("serviceworker");
    const extensionId = worker.url().split("/")[2] ?? "";

    // Both pages read the stored settings before they wire up their controls, and finish by
    // writing the status line. A fill or a click before that is lost, so wait for it.
    const openOwn = async (name: "options" | "popup"): Promise<Page> => {
      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/${name}.html`);
      await expect(page.locator("#status-line")).not.toHaveText("Checking...");
      return page;
    };

    const harness: Harness = {
      context,
      extensionId,
      openOwn,
      server,
      serve: (pathAndQuery, html) => void pages.set(pathAndQuery, html),
      strays,
      configure: async (options = {}) => {
        const page = await openOwn("options");
        const token = options.token ?? server.token;
        // One write at a time: the switch saves by itself, and Save must come after it.
        if (options.markAiTitles) {
          await page.getByLabel(/mark ai titles/i).check();
          await expect(page.locator("#message")).toHaveText("Saved.");
        }
        await page.getByLabel(/server address/i).fill(server.origin);
        await page.getByLabel(/^token/i).fill(token);
        await page.getByRole("button", { name: /^save$/i }).click();
        // Wait for what was stored, not for a message on the page: the page is closed next.
        await expect
          .poll(() =>
            page.evaluate(async (key) => (await chrome.storage.local.get(key))[key], SETTINGS_KEY),
          )
          .toMatchObject({
            serverUrl: server.origin,
            token,
            markAiTitles: options.markAiTitles === true,
          });
        await page.close();
      },
      open: async (pathAndQuery) => {
        const page = await context.newPage();
        await page.goto(`https://www.youtube.com${pathAndQuery}`);
        return page;
      },
    };

    await use(harness);

    await context.close();
    await server.close();
    rmSync(profile, { recursive: true, force: true });
  },
});

export { expect };
