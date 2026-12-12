import { describe, expect, it } from "vitest";

import {
  PACKAGE_PATHS,
  planPublish,
  versionFor,
  type Deps,
} from "../../../scripts/publish-plan.ts";

const SECRETS = {
  EXTENSION_ID: "abcdefghijklmnopabcdefghijklmnop",
  PUBLISHER_ID: "publisher-1",
  CLIENT_ID: "client",
  CLIENT_SECRET: "secret",
  REFRESH_TOKEN: "refresh",
};

interface Scene {
  env?: Record<string, string | undefined>;
  tags?: string;
  tagStatus?: number;
  diffStatus?: number;
  tokenStatus?: number;
  tokenBody?: unknown;
  statusStatus?: number;
  statusBody?: unknown;
}

function scene(s: Scene = {}) {
  const gitCalls: string[][] = [];
  const fetchCalls: { url: string; init?: RequestInit }[] = [];
  const deps: Deps = {
    env: { GITHUB_RUN_NUMBER: "7", ...SECRETS, ...s.env },
    packageVersion: "0.1.0",
    git: (args) => {
      gitCalls.push(args);
      if (args[0] === "tag") return { status: s.tagStatus ?? 0, stdout: s.tags ?? "" };
      return { status: s.diffStatus ?? 1, stdout: "" };
    },
    fetch: (url, init) => {
      fetchCalls.push({ url, ...(init ? { init } : {}) });
      if (url.startsWith("https://oauth2.googleapis.com/")) {
        return Promise.resolve(
          Response.json(s.tokenBody ?? { access_token: "access-1" }, {
            status: s.tokenStatus ?? 200,
          }),
        );
      }
      return Promise.resolve(Response.json(s.statusBody ?? {}, { status: s.statusStatus ?? 200 }));
    },
  };
  return { deps, gitCalls, fetchCalls };
}

describe("versionFor", () => {
  it("joins the major and minor of package.json with the run number", () => {
    expect(versionFor("0.1.0", "7")).toBe("0.1.7");
    expect(versionFor("2.14.3", "65535")).toBe("2.14.65535");
  });

  it("refuses what the store would refuse", () => {
    expect(() => versionFor("0.1", "7")).toThrow(/major\.minor\.patch/);
    expect(() => versionFor("0.1.0", undefined)).toThrow(/GITHUB_RUN_NUMBER/);
    expect(() => versionFor("0.1.0", "0")).toThrow(/GITHUB_RUN_NUMBER/);
    expect(() => versionFor("0.1.0", "65536")).toThrow(/minor version/);
  });
});

describe("planPublish", () => {
  it("skips, without asking anyone, when a credential is missing", async () => {
    const { deps, gitCalls, fetchCalls } = scene({
      env: { PUBLISHER_ID: "", REFRESH_TOKEN: undefined },
    });
    await expect(planPublish(deps)).resolves.toEqual({
      publish: false,
      reason: "no_secrets",
      version: "0.1.7",
      detail: "not set: the secret CWS_PUBLISHER_ID, the secret CWS_REFRESH_TOKEN",
    });
    expect(gitCalls).toEqual([]);
    expect(fetchCalls).toEqual([]);
  });

  it("skips while the item id is not filled in yet, and says where it goes", async () => {
    const { deps, fetchCalls } = scene({ env: { EXTENSION_ID: "" } });
    await expect(planPublish(deps)).resolves.toMatchObject({
      publish: false,
      reason: "no_secrets",
      detail: "not set: EXTENSION_ID in publish.yml",
    });
    expect(fetchCalls).toEqual([]);
  });

  it("skips when the package is unchanged since the newest release", async () => {
    const { deps, gitCalls, fetchCalls } = scene({ tags: "v0.1.5\nv0.1.2\n", diffStatus: 0 });
    const plan = await planPublish(deps);
    expect(plan).toMatchObject({ publish: false, reason: "nothing_new" });
    expect(plan.detail).toContain("v0.1.5");
    expect(gitCalls[1]).toEqual(["diff", "--quiet", "v0.1.5", "HEAD", "--", ...PACKAGE_PATHS]);
    expect(fetchCalls).toEqual([]);
  });

  it("uploads a changed package when nothing is in review", async () => {
    const { deps, fetchCalls } = scene({
      tags: "v0.1.5\n",
      statusBody: { publishedItemRevisionStatus: { state: "PUBLISHED" } },
    });
    await expect(planPublish(deps)).resolves.toEqual({
      publish: true,
      reason: "ready",
      version: "0.1.7",
      detail: "published state: PUBLISHED",
    });
    expect(fetchCalls).toHaveLength(2);
    expect(String(fetchCalls[0]?.init?.body)).toContain("grant_type=refresh_token");
    expect(fetchCalls[1]?.url).toBe(
      "https://chromewebstore.googleapis.com/v2/publishers/publisher-1/items/abcdefghijklmnopabcdefghijklmnop:fetchStatus",
    );
    expect(fetchCalls[1]?.init?.headers).toEqual({ authorization: "Bearer access-1" });
  });

  it("uploads the first time, when there is no release yet", async () => {
    const { deps, gitCalls } = scene({ tags: "" });
    await expect(planPublish(deps)).resolves.toMatchObject({
      publish: true,
      detail: "published state: never published",
    });
    expect(gitCalls).toHaveLength(1);
  });

  it("skips while the store is reviewing an earlier upload", async () => {
    const { deps } = scene({
      statusBody: { submittedItemRevisionStatus: { state: "PENDING_REVIEW" } },
    });
    await expect(planPublish(deps)).resolves.toMatchObject({
      publish: false,
      reason: "pending_review",
    });
  });

  it("does not compare with the last release when forced", async () => {
    const { deps, gitCalls } = scene({
      env: { PUBLISH_FORCE: "true" },
      tags: "v0.1.5\n",
      diffStatus: 0,
    });
    await expect(planPublish(deps)).resolves.toMatchObject({ publish: true });
    expect(gitCalls).toEqual([]);
  });

  it("fails loudly on what a person has to look at", async () => {
    await expect(planPublish(scene({ statusBody: { takenDown: true } }).deps)).rejects.toThrow(
      /taken the item down/,
    );
    await expect(planPublish(scene({ tokenStatus: 400 }).deps)).rejects.toThrow(
      /refused the refresh token \(HTTP 400\)/,
    );
    await expect(planPublish(scene({ tokenBody: {} }).deps)).rejects.toThrow(/no access token/);
    await expect(planPublish(scene({ statusStatus: 403 }).deps)).rejects.toThrow(/HTTP 403/);
    await expect(planPublish(scene({ tagStatus: 128 }).deps)).rejects.toThrow(/git tag failed/);
    await expect(planPublish(scene({ tags: "v0.1.5\n", diffStatus: 129 }).deps)).rejects.toThrow(
      /git diff against v0\.1\.5 failed/,
    );
  });

  it("never puts a credential in what it reports", async () => {
    const { deps } = scene({ tags: "v0.1.5\n" });
    const text = JSON.stringify(await planPublish(deps));
    for (const value of Object.values(SECRETS)) expect(text).not.toContain(value);
  });
});
