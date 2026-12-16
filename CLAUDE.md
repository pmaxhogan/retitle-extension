<!-- stack-template: claude-md/project-stub@2 94bd64717081 -->

# retitle-extension

A Chrome extension (Manifest V3) that shows plain, descriptive titles on desktop YouTube: an
AI title from a retitle server (`pmaxhogan/retitle`) for a video that has no DeArrow community
title. It replaces titles only, never thumbnails. It works alone and next to the DeArrow
extension, whose community titles it leaves alone.

## Commands

- `npm run check` - typecheck, eslint, prettier, ASCII check, unit tests with coverage. Run it before every commit.
- `npm run build` - bundle into `dist/` (load that folder with "Load unpacked").
- `npm run zip` - build and write `retitle-extension-<version>.zip` for the store.
- `npm run e2e` - build, then drive the built extension in Chromium against saved pages and a local mock server. It never contacts YouTube.
- `npm run format` - let Prettier rewrite files.

## Layout

- `manifest.json` - the source manifest; the build stamps the version into `dist/manifest.json`.
- `src/shared/` - what every part uses: the message contract (`messages.ts`), settings, video id parsing, hashing.
- `src/background/` - the service worker: asks the retitle server, caches answers, paces requests.
- `src/content/` - the content script on `www.youtube.com`: finds titles, asks the worker, shows the answer.
- `src/options/`, `src/popup/` - the settings page and the toolbar popup.
- `test/unit/` - vitest; a test that needs a page starts with `// @vitest-environment jsdom`. `test/fixtures/` - saved page structures with made-up content.
- `e2e/` - Playwright tests of the built extension: `fixtures.ts` is the harness (it loads `dist/`, answers
  `www.youtube.com` from pages built by `pages.ts`, lets only the mock server and the extension's own pages
  through, and fails a test that reaches anywhere else), `mock-server.ts` the retitle server stand-in.
- `docs/` - how the pieces behave (`dearrow.md`: what the DeArrow extension does to a page and how this one fits around it).
- `store/` - the Chrome Web Store listing text and pictures; `PRIVACY.md` is the privacy policy the listing links to.

## Rules

- The retitle client protocol is the contract (`docs/protocol.md` in `pmaxhogan/retitle`): look ups send a
  4-character hash prefix, only a generate request carries a video id; at most 2 generate requests in flight;
  on `401` stop until the settings change; a look up that fails with `429`, `503`, a timeout or a network error
  stops every request for the `Retry-After` time (5 minutes when absent); a generate request that fails that way
  pauses only new titles (the server is over its limit for the day): look ups go on and stored titles still
  show. Never send a generated title to DeArrow.
- The extension never calls DeArrow's API: its terms cover every client except browser extensions. The server
  checks for a community title itself and answers `none`; the DeArrow extension, when installed, shows it.
- A failure must never change what the user sees: when anything goes wrong the title YouTube sent stays.
- The extension is a `reader`. It never reads YouTube's player or caption endpoints and never supplies a transcript.
- Shorts are never asked about: the server does not title them.
- The only host the extension talks to is the retitle server the user set. No analytics, no remote code, no
  other request. Never write a video id or the token to the console, to disk or anywhere else: answers are
  cached in `chrome.storage.session` (memory), never in `chrome.storage.local` or `sync`. Settings
  (including the token) live in `chrome.storage.sync`, by the owner's choice, so they follow the user
  through Chrome Sync; `loadSettings` moves settings an older version left in `chrome.storage.local`.
- A title is text: put it on the page with `textContent`, never as HTML.
- A community title the DeArrow extension is showing is never changed, hidden or replaced, and nothing of
  YouTube's or DeArrow's is written to: the extension adds its own `retitle-title` element and a stylesheet
  hides what it stands in for. What DeArrow does to a page, how this extension tells, and the rules are in
  `docs/dearrow.md`; describe DeArrow's behaviour there, do not copy its code (it is GPL, this repo is MIT).
- Permissions stay at `storage` plus the YouTube content script. The server is reached by plain CORS requests
  (it allows them on `/v1/*` and `/healthz`), so no host permission is needed. A new permission or host
  permission changes the store review and the install prompt: do not add one without the owner agreeing.
- This repo is public. No real token, no real server address (use `retitle.example.org`), nothing about anyone's
  devices or network, and no page content captured from a signed-in session: fixtures carry made-up titles,
  channels and video ids.
- ASCII only (plain `-`, no em or en dashes, no smart quotes), LF endings, Prettier formatting, Conventional
  Commits, `git add` files by name, no attribution lines in commits.
- Every push to main that changes the extension is published to the Chrome Web Store by `publish.yml`. Run
  `npm run check` and `npm run e2e` first. The workflow needs the item id (`EXTENSION_ID` at the top of
  `publish.yml`, public) and four repository secrets (`CWS_PUBLISHER_ID`, `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`,
  `CWS_REFRESH_TOKEN`); with any of them missing it passes and uploads nothing. The listing text, the
  privacy answers and the visibility live only in the developer dashboard (`store/listing.md` is the copy).

<!-- stack:begin (managed by the stack plugin; edit via /stack:remember or by hand, keep the markers) -->

## Stack

- scope: pmaxhogan
- mode: deploy.target=chrome-web-store
- mode: deps.dependabot-mechanism=workflow-run
- mode: stack.type=node-ts
- mode: test.coverage-ratchet=compare-job

<!-- stack:end -->
