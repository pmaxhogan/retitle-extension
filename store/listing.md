# Chrome Web Store listing (unlisted)

Drafted 2026-12-12 for the developer console, under the owner's account. Everything below is
pasted into the dashboard by hand: the API only uploads and publishes. Keep it in sync with the
manifest and with PRIVACY.md.

## Store listing

- Title (from manifest): Retitle - AI titles for YouTube
- Summary (from manifest description, max 132 chars):
  Plain, descriptive AI titles for YouTube videos, from your own retitle server. Works alone or next to DeArrow.
- Category: Functionality & UI (the closest fit; pick it if the dashboard offers it, otherwise Productivity)
- Language: English (United States)
- Detailed description:

  Retitle shows plain, descriptive titles on desktop YouTube. A title is written by a model, on a
  retitle server that you run or that someone gives you access to, and replaces the title YouTube
  shows. Thumbnails are never changed.

  A retitle server is required. The extension does nothing until you enter a server address in its
  options, and it has no default server. The server is open source: run your own from
  https://github.com/pmaxhogan/retitle, or ask whoever runs one for an address and a token.

  How it works:
  - The options page takes the server address and the token, tests them and saves them.
  - A small mark in front of a title that a model wrote is available, and off by default.
  - It works alone. If you also use the DeArrow extension, DeArrow's community titles are left
    alone and this extension fills in videos that have none. It never calls DeArrow's API.
  - Videos are asked about when their title is on screen, not only when you watch them. YouTube
    Shorts are never asked about.

  What it sends, and where: requests go only to the server you entered. To find a title it sends a
  4-character prefix of a hash of the video id, so the look up does not say which video. When the
  server has no title yet for a video shown on a page, the extension asks it to make one, and that
  request carries the video id. Every request carries your token. The server's operator can also see
  ordinary request data such as your IP address and user agent. Nothing goes to the author, to
  DeArrow or to anyone else. There are no analytics and no remote code. Settings, including the
  token, are kept in Chrome's synced storage, so they follow you to your other computers when
  Chrome Sync is on. Cached answers are kept in memory and are gone when the
  browser closes.

  Source: https://github.com/pmaxhogan/retitle-extension
  Privacy policy: https://github.com/pmaxhogan/retitle-extension/blob/main/PRIVACY.md

  YouTube is a trademark of Google LLC. Use of this trademark is subject to Google Permissions. This
  extension is not affiliated with, endorsed by or sponsored by YouTube, Google or DeArrow.

- Icon: assets/icons/icon-128.png (96x96 art with 16 px transparent padding; included in the zip)
- Official URL: leave empty (it needs a Search Console verified site)
- Homepage URL: https://github.com/pmaxhogan/retitle-extension
- Support URL: https://github.com/pmaxhogan/retitle-extension/issues
- Mature content: No

## Privacy practices

- Single purpose: Show plain, descriptive AI-written titles on youtube.com video titles, using a
  retitle server the user chooses.
- Permission justifications:
  - storage: keeps the user's settings (server address, token, on/off, mark AI titles) in
    `chrome.storage.sync` (so they follow the user to their other computers), and caches answers from the server in memory with
    `chrome.storage.session`. The extension cannot work without remembering the server address.
  - Content script on https://www.youtube.com/*: finds the video titles on the page and shows the
    title the server returned. It runs only on www.youtube.com.
  - Host permissions: none are requested. The service worker reaches the user's server with plain
    cross-origin requests, which the server allows, so no host permission is
    needed. The only host in the manifest is the content script match for www.youtube.com.
- Remote code: No, I am not using remote code. All code ships in the package. Data from the server is
  titles (text) and is shown with textContent, never run.
- Data use (what the extension handles):
  - Web history: ticked. The video ids of videos shown on a YouTube page are sent to the user's
    server (a hash prefix for look ups, the full id when a title has to be made). The policy counts
    information about web resources a user interacts with as web browsing activity, so this is
    declared to match behaviour.
  - User activity: ticked, with the same reasoning, because titles are asked about as they appear on
    screen while the user browses YouTube.
  - Authentication information: ticked. The token the user enters is kept in `chrome.storage.sync`
    (Chrome Sync carries it to the user's other computers) and sent only to the server address the
    user entered.
  - Everything else (personally identifiable information, health, financial, authentication other
    than the token, personal communications, location, website content): not ticked. Titles shown on
    the page are not collected or stored; only answers are cached in memory.
  - If the dashboard's checkbox names differ from the above, keep the same meaning and the same set
    of declarations. A mismatch between the dashboard, the policy and behaviour is itself a violation.
- Certifications (tick all three):
  - I do not sell or transfer user data to third parties, outside of the approved use cases.
  - I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
  - I do not use or transfer user data to determine creditworthiness or for lending purposes.
- Privacy policy URL: https://github.com/pmaxhogan/retitle-extension/blob/main/PRIVACY.md

## Distribution

- Visibility: Unlisted
- Regions: all
- Pricing: free
- Trader declaration: the owner answers this in the account settings (an EU requirement for every developer).

## Notes for the reviewer (Test instructions tab)

- The extension does nothing without a server address. There is no default server, on purpose.
- To test: open the extension's options page, enter the test server address and token below, press
  Test (it should say the server works), press Save, then open https://www.youtube.com/ and watch
  the titles of videos on the home page and search results change to plain titles. Open a video: its
  title on the watch page changes too. Shorts are never changed.
- Test server address and test token: the owner types these into the dashboard only, never into this
  repository: a working https address of a retitle server, and a token made for the review that the
  owner revokes once the review is over.
- Permissions: only `storage` and the content script on www.youtube.com. No host permissions.
- Source code: https://github.com/pmaxhogan/retitle-extension (the server: https://github.com/pmaxhogan/retitle).
  The extension is built with esbuild and is not minified or obfuscated.

## Screenshots (1280x800, at least 1, up to 5)

Taken so far, in `store/screenshots/` (the address in them is an example one):

- `options-working-1280x800.png` - number 3 below.
- `options-empty-1280x800.png` - number 4 below.

Numbers 1, 2 and 5 need a real YouTube page and are still to take.

Use a browser window sized so the capture is exactly 1280x800, with the extension installed and a
working test server set. Do not show a real token or a real server address (use a test server).

1. A YouTube search results page with several titles replaced, with "Mark AI titles" on so the
   marks show which ones came from a model.
2. A video's watch page with the plain title above the player, next to the original title in the
   suggested list for comparison (or the same video before and after).
3. The options page: server address filled with the test server, the token hidden, a passing Test
   message, and the status line saying Working.
4. The options page with no server set, showing the empty state that says nothing happens until a
   server is entered, and the "What this sends" box.
5. The toolbar popup open over a YouTube page, showing the on/off switch and the status line.
