# Living next to the DeArrow extension

DeArrow replaces YouTube titles with titles its community wrote. This extension fills in the videos
DeArrow has no community title for, with a title from a retitle server. Both can be installed at once.
This page records what DeArrow does to a YouTube page and the rules this extension follows around it.
It describes behaviour only; none of DeArrow's code is used here (DeArrow is GPL-3.0, this repo is MIT).

Measured on desktop YouTube with DeArrow 2.3.10 on 2026-12-12, plus a reading of its source. YouTube
and DeArrow both change; when a rule below stops matching a real page, fix the page model in
`src/content/` and this file together.

## This extension never calls DeArrow's API

DeArrow's API documentation opens with "The DeArrow API is free to use for all non browser-extensions",
and the data is CC BY-NC-SA 4.0 unless its author gives permission. So this extension does not ask
`sponsor.ajay.app` for anything. Community titles reach the user in two ways that need no call from here:

- the DeArrow extension itself, when it is installed, and
- the retitle server, which checks for a community title before it writes one and answers `none` with
  reason `community` when there is one. The extension then leaves the title alone.

Alone, the extension therefore shows an AI title or the title YouTube sent, never a community title.

## What DeArrow puts on the page

- `style.cb-css` in the head from the first moment (removed about a second later when DeArrow is switched
  off or set to leave titles alone). `#dearrow-unactivated-warning` means installed but not activated:
  it replaces nothing then.
- For each video card and for the watch page title it inserts a copy of the title element, with the
  extra class `cbCustomTitle`, directly before the original. The copy keeps the original's tag, classes
  and `id`, so two elements on the page share `id="video-title"`.
- It adds a `button.cbShowOriginal` (attribute `videoid`) after the two, holding an
  `img.cbShowOriginalImage`. The image has class `cbAutoFormat` when the shown text is only the original
  re-cased, `cbCasualTitle` in casual mode, and neither when the text is a community title.
- It shows one of the two title elements with inline `display`:
  - copy shown: the original has `style="display: none"`, the copy has no inline `display`;
  - original shown: the copy has `display: none` (sometimes `!important`), the original has an inline
    `display` such as `-webkit-box` or `block !important`;
  - while its own lookup is running both are `display: none`.
- It sets `display: flex` and other inline layout on the title's parent, and empties the `title`
  attribute of the parent and grandparent.
- With its default settings it re-cases every original title it has no community title for (title case),
  so on a typical page most cards show a copy that differs from the original only in case.
- Shorts cards get the same treatment. Playlist and mix cards get a hidden copy and are left as they are.
- On the watch page it also rewrites the tab title, the player's own title link (`.ytp-title-link`) and
  the titles on the end screen.
- It watches the text of the ORIGINAL watch page title and re-runs whenever that text changes, and it
  watches each card link's `href` for recycled cards. It has no listener for other extensions and sets
  no attribute on a card to say what it did.

## How this extension tells what DeArrow did with one title

1. DeArrow is active on the page when `style.cb-css` exists or any `.cbCustomTitle` does.
2. In a title slot (the parent that holds the original title element):
   - no `.cbCustomTitle`: DeArrow has not handled it (yet);
   - copy and original both hidden: DeArrow is still deciding - wait;
   - original shown: DeArrow shows nothing of its own here;
   - copy shown and its text equals the original ignoring case, punctuation and emoji, or the button
     image has `cbAutoFormat` or `cbCasualTitle`: a re-cased original, not a community title;
   - copy shown and none of the above: a community title.

## Rules

- A community title DeArrow is showing is never hidden, changed or replaced. The server is not asked
  about that video at all.
- A re-cased original is not a community title. When the server has a title for that video, this
  extension shows it in place of the re-cased text.
- DeArrow decides a moment after a card appears. The extension waits briefly before asking the server
  when DeArrow is active, and it re-checks every time the slot changes: if DeArrow shows a community
  title later, this extension's title is taken away again.
- This extension adds its own element and never writes into YouTube's or DeArrow's elements: no text,
  class, attribute or inline style of theirs is touched. Its element carries the class `retitle-title`.
  The elements it stands in for are hidden by a stylesheet rule that keys on the presence of the
  `retitle-title` element, so removing that one element puts the page back exactly as it was.
- The hiding rule does not rely on `display`, because DeArrow sets `display` inline, sometimes with
  `!important`, which no stylesheet can override.
- The tab title is left to DeArrow whenever DeArrow is active on the page.
- Thumbnails are never touched.
