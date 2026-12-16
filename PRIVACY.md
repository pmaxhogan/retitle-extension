# Privacy policy for Retitle

Effective 2026-12-15.

Retitle is a Chrome extension that shows plain AI-written titles on desktop YouTube. It gets those
titles from a retitle server that you choose and enter yourself. There is no default server. This
page says what the extension sends, to whom, what it stores, and what it never does.

## What is sent, and to whom

Requests go only to the server address you entered in the extension's options. Nothing goes to the
extension's author, to DeArrow or to anyone
else. The extension has no analytics, no tracking and no remote code.

- **To find a title** the extension sends a 4-character prefix of a hash of the video id. The server
  answers with every title in that bucket, so the look up does not say which video it is about.
- **When the server has no title yet** for a video that is shown on a page, the extension asks the
  server to make one. That request carries the video id.
- **Every request carries your token** (if you set one), so the server knows the request is allowed.
- **The server's operator** can also see ordinary request data: your IP address, your browser's user
  agent and the time of each request.

The extension asks about a video when its title is on screen on a YouTube page, not only when you
watch it. It never asks about YouTube Shorts.

## The server is run by someone you chose

The retitle server is run by you or by whoever gave you its address. That operator has their own
practices for logs and for what they keep. This policy cannot speak for them. Ask them. The server
software is open source: https://github.com/pmaxhogan/retitle

## What is stored on your computer

- Your settings, including the server address and the token, in `chrome.storage.sync`. When Chrome
  Sync is on, Chrome copies them to your Google account and to your other computers signed in to it,
  as it does for your other synced data; when it is off they stay on your computer. The extension
  itself sends the token only to the server address you entered.
- Answers from the server are cached in memory only (`chrome.storage.session`). They are gone when
  the browser closes.

Nothing is stored anywhere else by the extension's author. The author runs no server for this
extension and receives no data from it.

## What the extension never does

- It does not collect analytics or usage statistics.
- It does not sell data or share it with advertisers or data brokers.
- It does not show ads.
- It does not use data for anything other than finding and showing titles.
- It does not read your accounts, your password fields, your cookies or the pages you visit outside
  YouTube. It only runs on www.youtube.com.
- It does not send anything to DeArrow. When the DeArrow extension is installed, it works on its own.

## Removing your data

- Clear the server address and token in the options page to delete them everywhere they synced to.
  Removing the extension deletes them from that computer.
- The "Forget cached titles" button in the options page clears the cached answers at once.
- Titles and request logs held by the server belong to its operator. Ask the operator to remove them.

## Limited Use

The use of information received from Google APIs will adhere to the Chrome Web Store User Data
Policy, including the Limited Use requirements. The extension's use of data is limited to providing
its single purpose, showing plain titles on YouTube. It does not sell or transfer user data to third
parties other than the server you chose, and it does not use or transfer user data to determine
creditworthiness or for lending purposes.

## Changes and contact

If this policy changes, the new text is committed to the extension's repository with its date. Questions or
problems: open an issue at https://github.com/pmaxhogan/retitle-extension/issues
