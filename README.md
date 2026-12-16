# Retitle

A Chrome extension (Manifest V3) that shows plain, descriptive AI-written titles on desktop YouTube.
The titles come from a retitle server that you set up yourself:
[pmaxhogan/retitle](https://github.com/pmaxhogan/retitle).

It is not affiliated with YouTube, Google or DeArrow.

## What it is and is not

- It replaces the **title** of a video with a plain one a model wrote, when the retitle server has one.
- It never changes thumbnails.
- It does nothing until you enter a server address. There is no default server.
- It does not call DeArrow's API and does not ship any DeArrow code.

## Install

- From the Chrome Web Store: [Retitle - AI titles for YouTube](https://chromewebstore.google.com/detail/cpjknobjfoliojjlpdjjianekaheaiha). The listing is unlisted, so it does not show up in store search; only people with this link find it.
- From a build ("Load unpacked"):
  1. `npm ci`
  2. `npm run build`
  3. Open `chrome://extensions`, switch on Developer mode, choose "Load unpacked" and pick the `dist/` folder.

## Set up

1. Get a server address, and usually a token, from whoever runs a retitle server. Or run your own from
   the retitle repository.
2. Open the extension's options (the toolbar popup has an Options button).
3. Enter the server address (https only, such as `https://retitle.example.org`; `http://localhost` also
   works) and the token.
4. Press Test. It says in plain words whether the server answered, and whether it accepted the token.
5. Press Save. Saving does not need a passing test; the page tells you when the saved settings were not
   tested.

## With and without DeArrow

- **With DeArrow installed:** DeArrow shows its community titles and this extension leaves them alone.
  For a video with no community title, this extension shows an AI title if the server has one.
- **Without DeArrow:** you see an AI title if the server has one, and otherwise the title YouTube sent.
  A community title is never fetched by this extension.

More detail on how the two share a page is in [docs/dearrow.md](docs/dearrow.md).

## What it sends

Only to the server you entered: a 4-character hash prefix of a video id to look up a title, the video
id itself when the server has no title yet and is asked to make one, and your token with every request.
The server's operator also sees your IP address, user agent and request times. Nothing goes to the
author, to DeArrow or to anyone else. Read [PRIVACY.md](PRIVACY.md) for the whole policy.

## Settings

- **Show retitled titles:** the master switch. Also in the toolbar popup.
- **Server address and token:** where titles come from. Test before you save, if you like.
  Settings are kept in Chrome's synced storage: with Chrome Sync on, they follow you to your other
  computers, so you enter them once.
- **Mark AI titles:** a small mark in front of titles a model wrote.
- **Status:** working, switched off, no server set, token refused, paused until a time after an error, or
  working while the server writes no new titles for a while (titles it already has still show).
  Shows the last error and how many answers are cached. "Forget cached titles" clears the cache.

## Limits

- Desktop youtube.com only (www.youtube.com).
- Titles only. Thumbnails stay as they are.
- Shorts are never asked about.
- Needs a retitle server.

## Development

```
npm ci
npm run check    # typecheck, eslint, prettier, ASCII check, unit tests with coverage
npm run build    # bundle into dist/
npm run e2e      # build, then drive the extension in Chromium against saved pages
```

Toolbar and store icons are drawn by `node scripts/make-icons.mjs` (no dependencies).
Project rules for contributors and agents are in [CLAUDE.md](CLAUDE.md).

## How it is published

Every push to `main` that changes the extension is uploaded to the Chrome Web Store by the publish
workflow. The version is `0.1.<run number>`. The listing text is in [store/listing.md](store/listing.md).

## Licence

MIT.
