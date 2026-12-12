import { createHash } from "node:crypto";

import { expect, test } from "./fixtures.ts";
import { lockup, page, playlistLockup, shortsLockup, videoRenderer, watchPage } from "./pages.ts";

const prefixOf = (videoId: string): string =>
  createHash("sha256").update(videoId, "utf8").digest("hex").slice(0, 4);

/** The card a page builder made for one video. */
const card = (id: string): string => `[data-test="${id}"]`;

const STORED = { id: "storedAAAA1", title: "10 SHOCKING facts (you WON'T believe #7)" };
const FRESH = { id: "freshBBBB_2", title: "I tried it so you don't have to..." };
const NO_TITLE = { id: "noneCCCC-_3", title: "A plain talk about soil" };
const UNKNOWN = { id: "unknDDDDDD4", title: "This changes EVERYTHING" };
const SHORT = { id: "shrtEEEEEE5", title: "wait for it" };
const LIST = { id: "listFFFFFF6", title: "Complete course - all parts" };

test("alone: shows stored and newly written titles and leaves every other title as it was", async ({
  harness,
}) => {
  const { server } = harness;
  server.hold(STORED.id, { kind: "title", title: "Ten facts about deep sea fish" });
  server.hold(FRESH.id, { kind: "generate", title: "Testing a budget standing desk for a month" });
  server.hold(NO_TITLE.id, { kind: "none" });
  harness.serve(
    "/",
    page({
      title: "YouTube",
      body: [
        lockup(STORED),
        lockup(FRESH),
        lockup(NO_TITLE),
        videoRenderer(UNKNOWN),
        shortsLockup(SHORT),
        playlistLockup(LIST),
      ].join("\n"),
    }),
  );
  await harness.configure();
  const tab = await harness.open("/");

  const stored = tab.locator(card(STORED.id));
  await expect(stored.locator(".retitle-title")).toHaveText("Ten facts about deep sea fish");
  await expect(stored.locator(".retitle-title")).toBeVisible();
  // The title YouTube sent is still in the page, untouched, and no longer shown.
  const original = stored.locator(".ytAttributedStringHost:not(.retitle-title)");
  await expect(original).toHaveText(STORED.title);
  await expect(original).toBeHidden();
  await expect(original).not.toHaveAttribute("style");
  // The link still leads to the video.
  await expect(stored.locator("a.ytLockupMetadataViewModelTitle")).toHaveAttribute(
    "href",
    `/watch?v=${STORED.id}`,
  );

  await expect(tab.locator(card(FRESH.id)).locator(".retitle-title")).toHaveText(
    "Testing a budget standing desk for a month",
  );

  // No title on the server, or none it could write: the page keeps YouTube's.
  await expect.poll(() => server.seen.generates).toContain(UNKNOWN.id);
  for (const video of [NO_TITLE, UNKNOWN, SHORT, LIST]) {
    const untouched = tab.locator(card(video.id));
    await expect(untouched.locator(".retitle-title")).toHaveCount(0);
    await expect(untouched.getByText(video.title, { exact: true }).first()).toBeVisible();
  }

  // Asked for: the two videos the server had no entry for. Never: one it had an answer
  // for, a Short, a playlist.
  expect([...server.seen.generates].sort()).toEqual([FRESH.id, UNKNOWN.id].sort());
  expect(server.seen.lookups).not.toContain(prefixOf(SHORT.id));
  expect(server.seen.lookups).not.toContain(prefixOf(LIST.id));
  expect(server.seen.refused).toBe(0);
  expect(harness.strays).toEqual([]);
});

test("next to DeArrow: a community title is left alone and never asked about", async ({
  harness,
}) => {
  const { server } = harness;
  const community = {
    ...STORED,
    dearrow: "community" as const,
    dearrowText: "What lives in the deep sea",
  };
  const recased = {
    ...FRESH,
    dearrow: "recased" as const,
    dearrowText: "I Tried It so You Don't Have To...",
  };
  const shownOriginal = { ...UNKNOWN, dearrow: "original" as const };
  // Even if the server holds a title for it, the community title wins.
  server.hold(community.id, { kind: "title", title: "A title that must never be shown" });
  server.hold(recased.id, { kind: "title", title: "Testing a budget standing desk for a month" });
  server.hold(shownOriginal.id, { kind: "title", title: "How one rule change reshaped the sport" });
  harness.serve(
    "/",
    page({
      title: "YouTube",
      dearrow: true,
      body: [lockup(community), lockup(recased), lockup(shownOriginal)].join("\n"),
    }),
  );
  await harness.configure();
  const tab = await harness.open("/");

  // A re-cased original is not a community title: the server's title replaces it.
  const filled = tab.locator(card(recased.id));
  await expect(filled.locator(".retitle-title")).toHaveText(
    "Testing a budget standing desk for a month",
  );
  await expect(filled.locator(".cbCustomTitle")).toBeHidden();
  await expect(filled.locator(".cbShowOriginal")).toHaveCount(1);
  await expect(tab.locator(card(shownOriginal.id)).locator(".retitle-title")).toHaveText(
    "How one rule change reshaped the sport",
  );

  const kept = tab.locator(card(community.id));
  await expect(kept.locator(".cbCustomTitle")).toHaveText("What lives in the deep sea");
  await expect(kept.locator(".cbCustomTitle")).toBeVisible();
  await expect(kept.locator(".retitle-title")).toHaveCount(0);
  expect(server.seen.lookups).not.toContain(prefixOf(community.id));
  expect(server.seen.generates).toEqual([]);
});

test("watch page: the title under the player, the tab title and the sidebar", async ({
  harness,
}) => {
  const { server } = harness;
  server.hold(STORED.id, { kind: "title", title: "Ten facts about deep sea fish" });
  server.hold(FRESH.id, { kind: "title", title: "Testing a budget standing desk for a month" });
  const path = `/watch?v=${STORED.id}`;
  harness.serve(path, watchPage({ video: STORED, sidebar: [FRESH], notifications: 3 }));
  await harness.configure();
  const tab = await harness.open(path);

  const heading = tab.locator("ytd-watch-metadata #title h1");
  await expect(heading.locator(".retitle-title")).toHaveText("Ten facts about deep sea fish");
  await expect(heading.locator("yt-formatted-string")).toBeHidden();
  await expect(tab).toHaveTitle("(3) Ten facts about deep sea fish - YouTube");
  await expect(tab.locator(card(FRESH.id)).locator(".retitle-title")).toHaveText(
    "Testing a budget standing desk for a month",
  );
});

test("switching the extension off puts every title back", async ({ harness }) => {
  const { server } = harness;
  server.hold(STORED.id, { kind: "title", title: "Ten facts about deep sea fish" });
  const path = `/watch?v=${STORED.id}`;
  harness.serve(path, watchPage({ video: STORED, sidebar: [] }));
  await harness.configure();
  const tab = await harness.open(path);
  await expect(tab.locator(".retitle-title")).toHaveCount(1);

  const popup = await harness.openOwn("popup");
  await popup.getByRole("switch", { name: /show retitled titles/i }).uncheck();

  await expect(tab.locator(".retitle-title")).toHaveCount(0);
  await expect(tab.locator("ytd-watch-metadata #title h1 yt-formatted-string")).toBeVisible();
  await expect(tab).toHaveTitle(`${STORED.title} - YouTube`);
});

test("a refused token or a failing server changes nothing on the page", async ({ harness }) => {
  const { server } = harness;
  server.hold(STORED.id, { kind: "title", title: "Ten facts about deep sea fish" });
  harness.serve("/", page({ title: "YouTube", body: lockup(STORED) }));
  harness.serve(
    "/results?search_query=x",
    page({ title: "x - YouTube", body: videoRenderer(STORED) }),
  );

  await harness.configure({ token: "wrong-token" });
  const refused = await harness.open("/");
  await expect.poll(() => server.seen.refused).toBeGreaterThan(0);
  await expect(refused.locator(".retitle-title")).toHaveCount(0);
  await expect(refused.getByText(STORED.title, { exact: true })).toBeVisible();
  // After a refusal the extension stops asking until the settings change.
  const asked = server.seen.refused;
  await refused.reload();
  await refused.waitForTimeout(1500);
  expect(server.seen.refused).toBe(asked);

  // The right token starts it again, but now the server answers every request with a 503.
  await refused.close();
  server.failWith(503);
  await harness.configure();
  const down = await harness.open("/results?search_query=x");
  await expect.poll(() => server.seen.failed).toBeGreaterThan(0);
  await expect(down.locator(".retitle-title")).toHaveCount(0);
  await expect(down.getByText(STORED.title, { exact: true })).toBeVisible();
  // Everything is held back after that: a reload asks the server nothing.
  const failed = server.seen.failed;
  await down.reload();
  await down.waitForTimeout(1500);
  expect(server.seen.failed).toBe(failed);
});

test("a server that has stopped writing new titles still gives the ones it has", async ({
  harness,
}) => {
  const { server } = harness;
  server.hold(STORED.id, { kind: "title", title: "Ten facts about deep sea fish" });
  server.hold(FRESH.id, { kind: "generate", title: "Never written: the server is over its limit" });
  harness.serve("/", page({ title: "YouTube", body: [lockup(FRESH), lockup(STORED)].join("\n") }));
  server.failWith(503, "generate");
  await harness.configure();
  const tab = await harness.open("/");

  await expect(tab.locator(card(STORED.id)).locator(".retitle-title")).toHaveText(
    "Ten facts about deep sea fish",
  );
  await expect.poll(() => server.seen.failed).toBe(1);
  await expect(tab.locator(card(FRESH.id)).locator(".retitle-title")).toHaveCount(0);
  await expect(tab.getByText(FRESH.title, { exact: true })).toBeVisible();

  // The options page says what is going on, in plain words.
  const options = await harness.openOwn("options");
  await expect(options.locator("#status-line")).toContainText(
    /not writing new titles until .+\. Titles it already has still show\./,
  );
});

test("the options page says what Test found, where it can be seen", async ({ harness }) => {
  const options = await harness.openOwn("options");
  await options.setViewportSize({ width: 1280, height: 800 });
  await options.getByLabel(/server address/i).fill(harness.server.origin);
  await options.getByLabel(/^token/i).fill(harness.server.token);
  await options.getByRole("button", { name: /^test$/i }).click();

  const message = options.locator("#message");
  await expect(message).toHaveText(/^Works\. The server answered as a retitle server\./);
  // Under the buttons, not below the fold of an ordinary window. Not a ratio of 1: a
  // browser may put the block a fraction of a pixel past the edge.
  await expect(message).toBeInViewport({ ratio: 0.9 });

  await options.getByLabel(/^token/i).fill("wrong-token");
  await options.getByRole("button", { name: /^test$/i }).click();
  await expect(message).toHaveText(/token/i);
  await expect(message).not.toHaveText(/^Works/);
});

test("the mark in front of an AI title is a setting", async ({ harness }) => {
  const { server } = harness;
  server.hold(STORED.id, { kind: "title", title: "Ten facts about deep sea fish" });
  harness.serve("/", page({ title: "YouTube", body: lockup(STORED) }));
  await harness.configure({ markAiTitles: true });
  const tab = await harness.open("/");
  const shown = tab.locator(card(STORED.id)).locator(".retitle-title");
  await expect(shown).toContainText("Ten facts about deep sea fish");
  await expect(shown.locator("[aria-hidden='true']")).toBeVisible();
});
