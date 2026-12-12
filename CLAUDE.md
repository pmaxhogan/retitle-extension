<!-- stack-template: claude-md/project-stub@2 94bd64717081 -->

# retitle-extension

A Chrome extension (Manifest V3) that shows plain, descriptive titles on desktop YouTube:
DeArrow's community title where one exists, and for the rest an AI title from a retitle
server (`pmaxhogan/retitle`). It replaces titles only, never thumbnails. It works alone
and next to the DeArrow extension, whose titles it leaves alone.

## Commands

- `npm run check` - typecheck, eslint, prettier, ASCII check, unit tests with coverage. Run it before every commit.
- `npm run build` - bundle into `dist/` (load that folder with "Load unpacked").
- `npm run zip` - build and write `retitle-extension-<version>.zip` for the store.
- `npm run e2e` - build, then drive the built extension in Chromium against saved pages and a local mock server. It never contacts YouTube.
- `npm run format` - let Prettier rewrite files.

## Layout

- `manifest.json` - the source manifest; the build stamps the version into `dist/manifest.json`.
- `src/shared/` - what every part uses: the message contract (`messages.ts`), settings, video id parsing, hashing.
- `src/background/` - the service worker: asks DeArrow and the retitle server, caches answers, paces requests.
- `src/content/` - the content script on `www.youtube.com`: finds titles, asks the worker, shows the answer.
- `src/options/`, `src/popup/` - the settings page and the toolbar popup.
- `test/unit/` - vitest; a test that needs a page starts with `// @vitest-environment jsdom`. `test/fixtures/` - saved page structures with made-up content.
- `e2e/` - Playwright tests of the built extension.
- `docs/` - how the pieces behave (`dearrow.md`: what the DeArrow extension does to a page and how this one fits around it).
- `store/` - the Chrome Web Store listing text and pictures; `PRIVACY.md` is the privacy policy the listing links to.

## Rules

- The retitle client protocol is the contract (`docs/protocol.md` in `pmaxhogan/retitle`): ask DeArrow first and
  ask the server only when DeArrow has no community title; look ups send a 4-character hash prefix, only a
  generate request carries a video id; at most 2 generate requests in flight; on `401` stop until the settings
  change; on `429`, `503`, a timeout or a network error stop every request for the `Retry-After` time (5 minutes
  when absent). Never send a generated title to DeArrow.
- A failure must never change what the user sees: when anything goes wrong the title YouTube sent stays.
- The extension is a `reader`. It never reads YouTube's player or caption endpoints and never supplies a transcript.
- Shorts are never asked about: the server does not title them.
- The only hosts the extension talks to are the retitle server the user set and DeArrow's API. No analytics, no
  remote code, no other request. Never write a video id or the token to the console or anywhere else.
- A title is text: put it on the page with `textContent`, never as HTML.
- The DeArrow extension's own titles are never changed or hidden. What it does to a page, and how this
  extension tells, is written down in `docs/dearrow.md`; describe its behaviour there, do not copy its code
  (it is GPL, this repo is MIT).
- Permissions stay at `storage` plus the YouTube content script. A new permission or host permission changes
  the store review and the install prompt: do not add one without the owner agreeing.
- This repo is public. No real token, no real server address (use `retitle.example.org`), nothing about anyone's
  devices or network, and no page content captured from a signed-in session: fixtures carry made-up titles,
  channels and video ids.
- ASCII only (plain `-`, no em or en dashes, no smart quotes), LF endings, Prettier formatting, Conventional
  Commits, `git add` files by name, no attribution lines in commits.
- Every push to main that changes the extension is published to the Chrome Web Store by `publish.yml`. Run
  `npm run check` and `npm run e2e` first.

<!-- stack:begin (managed by the stack plugin; edit via /stack:remember or by hand, keep the markers) -->

## Stack

- scope: pmaxhogan
- mode: deploy.target=chrome-web-store
- mode: deps.dependabot-mechanism=workflow-run
- mode: stack.type=node-ts
- mode: test.coverage-ratchet=compare-job

<!-- stack:end -->
