# retitle-extension

A Chrome extension that shows plain, descriptive titles on YouTube.

- Where [DeArrow](https://dearrow.ajay.app) has a community title for a video, that title is shown.
- For every other video it asks a [retitle](https://github.com/pmaxhogan/retitle) server, which writes a
  title from the video's transcript.
- It replaces titles only. Thumbnails are left alone.
- It works alone, and next to the DeArrow extension: when DeArrow is active on the page its titles are left
  to it and this extension only fills in the videos DeArrow has no title for.

It does nothing until you give it the address of a retitle server and a token for it (Options).

More to come here as the extension is built: install, settings, privacy, development.
