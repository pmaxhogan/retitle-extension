import { describe, expect, it } from "vitest";

import { isVideoId, videoRefFromHref } from "../../../src/shared/videoid.ts";

describe("videoRefFromHref", () => {
  it("reads a watch link, relative or absolute, with other parameters", () => {
    expect(videoRefFromHref("/watch?v=aircAruvnKk")).toEqual({
      videoId: "aircAruvnKk",
      kind: "watch",
    });
    expect(
      videoRefFromHref("https://www.youtube.com/watch?v=aircAruvnKk&t=30s&list=PLabc"),
    ).toEqual({
      videoId: "aircAruvnKk",
      kind: "watch",
    });
    expect(videoRefFromHref("https://m.youtube.com/watch?list=PLabc&v=aircAruvnKk")).toEqual({
      videoId: "aircAruvnKk",
      kind: "watch",
    });
  });

  it("tells Shorts, live and embed links apart", () => {
    expect(videoRefFromHref("/shorts/aircAruvnKk")).toEqual({
      videoId: "aircAruvnKk",
      kind: "shorts",
    });
    expect(videoRefFromHref("/live/aircAruvnKk?feature=share")).toEqual({
      videoId: "aircAruvnKk",
      kind: "live",
    });
    expect(videoRefFromHref("https://www.youtube.com/embed/aircAruvnKk")).toEqual({
      videoId: "aircAruvnKk",
      kind: "embed",
    });
    expect(videoRefFromHref("https://youtu.be/aircAruvnKk?t=5")).toEqual({
      videoId: "aircAruvnKk",
      kind: "watch",
    });
  });

  it("answers null for anything that is not one video", () => {
    for (const href of [
      null,
      undefined,
      "",
      "/",
      "/watch",
      "/watch?v=short",
      "/watch?v=aircAruvnKk12",
      "/playlist?list=PLabc",
      "/@somechannel/videos",
      "/shorts/",
      "/shorts/not-an-id",
      "https://example.org/watch?v=aircAruvnKk",
      "https://notyoutube.com/watch?v=aircAruvnKk",
      "http://[bad",
    ]) {
      expect(videoRefFromHref(href), String(href)).toBeNull();
    }
  });
});

describe("isVideoId", () => {
  it("takes eleven characters of the id alphabet and nothing else", () => {
    expect(isVideoId("aircAruvnKk")).toBe(true);
    expect(isVideoId("a-b_c1D2e3F")).toBe(true);
    expect(isVideoId("aircAruvnK")).toBe(false);
    expect(isVideoId("aircAruvnKk!")).toBe(false);
    expect(isVideoId(12345678901)).toBe(false);
  });
});
