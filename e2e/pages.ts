/**
 * Pages served in place of www.youtube.com in the end-to-end tests. The structure follows
 * what desktop YouTube sends (and what the DeArrow extension adds to it, see docs/dearrow.md);
 * every title, channel and video id is made up.
 */

/** What the DeArrow extension has done to a title, or "none" when it is not installed. */
export type DeArrow = "none" | "community" | "recased" | "original" | "deciding";

export interface Video {
  id: string;
  title: string;
  /** What DeArrow shows in its own element (a community title, or the original re-cased). */
  dearrowText?: string;
  dearrow?: DeArrow;
}

function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}

/** The two title elements and the button, as DeArrow leaves them, for one original element. */
function titlePair(
  v: Video,
  make: (extraClass: string, style: string, text: string) => string,
  buttonInside = true,
): string {
  const state = v.dearrow ?? "none";
  if (state === "none") return make("", "", v.title);
  const shown = state === "community" || state === "recased";
  const hidden = state === "deciding";
  const custom = make(
    "cbCustomTitle",
    shown ? "" : "display: none;",
    shown ? (v.dearrowText ?? v.title) : "",
  );
  const original = make(
    "",
    shown || hidden ? "display: none;" : "display: -webkit-box !important;",
    v.title,
  );
  const image = state === "community" ? "cbShowOriginalImage" : "cbShowOriginalImage cbAutoFormat";
  const button = `<button class="cbShowOriginal cbButton cbDontHide" videoid="${v.id}" title="Show original"><img class="${image}" alt=""></button>`;
  return custom + original + (buttonInside ? button : "");
}

/** On the watch page DeArrow puts its button in a box of its own, next to the title. */
function watchButtons(v: Video): string {
  if ((v.dearrow ?? "none") === "none") return "";
  return `<div class="cbTitleButtonContainer"><button class="cbShowOriginal cbButton cbDontHide" videoid="${v.id}" title="Show original"><img class="cbShowOriginalImage${
    v.dearrow === "community" ? "" : " cbAutoFormat"
  }" alt=""></button></div>`;
}

/** The card YouTube uses on the home page, in the watch page sidebar and on playlist pages. */
export function lockup(v: Video, link = `/watch?v=${v.id}`): string {
  const dearrow = (v.dearrow ?? "none") !== "none";
  const pair = titlePair(
    v,
    (extra, style, text) =>
      `<span class="ytAttributedStringHost ytAttributedStringWhiteSpacePreWrap ${extra}" role="text"${
        style ? ` style="${style}"` : ""
      }>${esc(text)}</span>`,
  );
  return `
<yt-lockup-view-model class="ytd-rich-item-renderer lockup ytLockupViewModelWrapper" data-test="${v.id}">
  <div class="ytLockupViewModelHost ytLockupViewModelVertical">
    <a class="ytLockupViewModelContentImage" href="${link}" aria-hidden="true"><div class="thumb"></div></a>
    <div class="ytLockupViewModelMetadata">
      <yt-lockup-metadata-view-model class="ytLockupMetadataViewModelHost ytLockupMetadataViewModelVertical">
        <div class="ytLockupMetadataViewModelTextContainer">
          <h3 class="ytLockupMetadataViewModelHeadingReset" title="${dearrow ? "" : esc(v.title)}">
            <a class="ytLockupMetadataViewModelTitle${dearrow ? " cbTitle24" : ""}" href="${link}"${
              dearrow ? ' style="display: flex; align-items: flex-start;"' : ""
            } aria-label="${esc(v.title)} 12 minutes">${pair}</a>
          </h3>
          <div class="ytLockupMetadataViewModelMetadata">Example Channel</div>
        </div>
      </yt-lockup-metadata-view-model>
    </div>
  </div>
</yt-lockup-view-model>`;
}

/** The older card still used for search results. */
export function videoRenderer(v: Video): string {
  const link = `/watch?v=${v.id}&pp=abc`;
  const pair = titlePair(
    v,
    (extra, style, text) =>
      `<a id="video-title" class="yt-simple-endpoint style-scope ytd-video-renderer ${extra}" href="${link}" title="${esc(
        text,
      )}"${style ? ` style="${style}"` : ""}>${
        extra
          ? esc(text)
          : `<yt-formatted-string class="style-scope ytd-video-renderer">${esc(text)}</yt-formatted-string>`
      }</a>`,
  );
  return `
<ytd-video-renderer class="style-scope ytd-item-section-renderer" data-test="${v.id}">
  <div id="dismissible" class="style-scope ytd-video-renderer">
    <a id="thumbnail" class="yt-simple-endpoint" href="${link}"><div class="thumb"></div></a>
    <div class="text-wrapper style-scope ytd-video-renderer">
      <div id="meta" class="style-scope ytd-video-renderer">
        <div id="title-wrapper" class="style-scope ytd-video-renderer">
          <h3 class="title-and-badge style-scope ytd-video-renderer">${pair}</h3>
        </div>
      </div>
      <div id="channel-info">Example Channel</div>
    </div>
  </div>
</ytd-video-renderer>`;
}

/** A Shorts card. The extension must never ask about one. */
export function shortsLockup(v: Video): string {
  return `
<ytm-shorts-lockup-view-model class="shortsLockupViewModelHost" data-test="${v.id}">
  <a class="shortsLockupViewModelHostEndpoint reel-item-endpoint" href="/shorts/${v.id}" aria-hidden="true"><div class="thumb"></div></a>
  <div class="shortsLockupViewModelHostOutsideMetadata">
    <h3 class="shortsLockupViewModelHostMetadataTitle">
      <a class="shortsLockupViewModelHostEndpoint" href="/shorts/${v.id}" title="${esc(v.title)}">
        <span class="ytAttributedStringHost ytAttributedStringWhiteSpacePreWrap" role="text">${esc(v.title)}</span>
      </a>
    </h3>
  </div>
</ytm-shorts-lockup-view-model>`;
}

/** A playlist card: its link names a list and no position in it. Never retitled. */
export function playlistLockup(v: Video): string {
  return lockup(v, `/watch?v=${v.id}&list=PLexampleexampleexample`);
}

const STYLE = `
  body { font: 14px/1.4 sans-serif; margin: 16px; }
  yt-lockup-view-model, ytd-video-renderer, ytm-shorts-lockup-view-model { display: block; margin: 0 0 12px; max-width: 420px; }
  .thumb { width: 160px; height: 90px; background: #ccc; }
  h1, h3 { font-size: 16px; margin: 4px 0; }
  .ytAttributedStringHost, #video-title, yt-formatted-string { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
  a { color: inherit; text-decoration: none; }
`;

/** A whole page. `dearrow` adds the stylesheet DeArrow puts in every page it is active on. */
export function page(options: { title: string; body: string; dearrow?: boolean }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(options.title)}</title>
<style>${STYLE}</style>
${options.dearrow ? '<style class="cb-css">/* DeArrow */</style>' : ""}
</head>
<body>
<ytd-app>
${options.body}
</ytd-app>
</body>
</html>`;
}

/** The watch page: the title under the player, then the sidebar. */
export function watchPage(options: {
  video: Video;
  sidebar: Video[];
  notifications?: number;
  dearrow?: boolean;
}): string {
  const v = options.video;
  const pair = titlePair(
    v,
    (extra, style, text) =>
      extra
        ? `<span class="cbCustomTitle" title="${esc(text)}"${style ? ` style="${style}"` : ""}>${esc(text)}</span>`
        : `<yt-formatted-string class="style-scope ytd-watch-metadata" title="${esc(text)}"${
            style ? ` style="${style}"` : ""
          }>${esc(text)}</yt-formatted-string>`,
    false,
  );
  const prefix = options.notifications ? `(${options.notifications}) ` : "";
  return page({
    title: `${prefix}${v.title} - YouTube`,
    ...(options.dearrow === undefined ? {} : { dearrow: options.dearrow }),
    body: `
<ytd-watch-flexy>
  <div id="primary">
    <div id="player"></div>
    <ytd-watch-metadata class="style-scope ytd-watch-flexy">
      <div id="title" class="style-scope ytd-watch-metadata">
        <h1 class="style-scope ytd-watch-metadata">${pair}</h1>
        ${watchButtons(v)}
      </div>
      <div id="owner">Example Channel</div>
    </ytd-watch-metadata>
  </div>
  <div id="secondary">
    ${options.sidebar.map((s) => lockup(s)).join("\n")}
  </div>
</ytd-watch-flexy>`,
  });
}
