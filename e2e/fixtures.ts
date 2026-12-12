import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { test as base, chromium, type BrowserContext, type Page } from "@playwright/test";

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
      if (url.origin === server.origin) return route.continue();
      if (url.origin === "https://www.youtube.com") {
        const html = pages.get(url.pathname + url.search);
        if (html !== undefined) {
          return route.fulfill({
            status: 200,
            contentType: "text/html; charset=utf-8",
            body: html,
          });
        }
      }
      strays.push(url.href);
      return route.abort();
    });

    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent("serviceworker");
    const extensionId = worker.url().split("/")[2] ?? "";

    const harness: Harness = {
      context,
      extensionId,
      server,
      serve: (pathAndQuery, html) => void pages.set(pathAndQuery, html),
      strays,
      configure: async (options = {}) => {
        const page = await context.newPage();
        await page.goto(`chrome-extension://${extensionId}/options.html`);
        await page.getByLabel(/server address/i).fill(server.origin);
        await page.getByLabel(/^token/i).fill(options.token ?? server.token);
        if (options.markAiTitles) await page.getByLabel(/mark ai titles/i).check();
        await page.getByRole("button", { name: /^save/i }).click();
        await page.getByText(/saved/i).first().waitFor();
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

export const expect = test.expect;
