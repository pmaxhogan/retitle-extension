/**
 * Decides whether this run of the publish workflow uploads to the Chrome Web Store.
 * `node scripts/publish-plan.ts` (Node 26 runs TypeScript as it is) writes `publish`,
 * `reason` and `version` to $GITHUB_OUTPUT. It only reads; the upload is a later step.
 *
 * A run uploads when the store credentials are set, the extension changed since the last
 * release, and the store is not still reviewing an earlier upload. The store refuses a new
 * upload while one is in review, so that case is a clean skip: the daily run of the
 * workflow picks the change up once the review is over.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The files that end up in the package. A change anywhere else publishes nothing. */
export const PACKAGE_PATHS = ["src", "assets", "manifest.json", "scripts/build.mjs"];

/**
 * What a run needs. The item id is public (it is in the item's store address) and is
 * written in publish.yml; the rest are repository secrets named CWS_<name>.
 */
const SETTINGS = ["EXTENSION_ID", "PUBLISHER_ID", "CLIENT_ID", "CLIENT_SECRET", "REFRESH_TOKEN"];
const whereSet = (name: string): string =>
  name === "EXTENSION_ID" ? "EXTENSION_ID in publish.yml" : `the secret CWS_${name}`;

export type Reason = "ready" | "no_secrets" | "nothing_new" | "pending_review";

export interface Plan {
  publish: boolean;
  reason: Reason;
  /** The version this run would upload. Each upload needs a higher one than the last. */
  version: string;
  /** One line for the workflow log. Never holds a credential. */
  detail: string;
}

export interface Deps {
  env: Record<string, string | undefined>;
  /** The `version` field of package.json. */
  packageVersion: string;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  /** Runs git and reports its exit status and what it printed. */
  git: (args: string[]) => { status: number; stdout: string };
}

/** `<major>.<minor>` from package.json plus the workflow's run number. */
export function versionFor(packageVersion: string, runNumber: string | undefined): string {
  const base = /^(\d+)\.(\d+)\.\d+$/.exec(packageVersion);
  if (!base) throw new Error(`package.json version "${packageVersion}" is not major.minor.patch`);
  const run = Number(runNumber);
  if (!Number.isInteger(run) || run < 1) throw new Error("GITHUB_RUN_NUMBER is not set");
  if (run > 65535) {
    throw new Error("the run number no longer fits in a version part: raise the minor version");
  }
  return `${base[1]}.${base[2]}.${run}`;
}

export async function planPublish(deps: Deps): Promise<Plan> {
  const { env } = deps;
  const version = versionFor(deps.packageVersion, env.GITHUB_RUN_NUMBER);
  const skip = (reason: Reason, detail: string): Plan => ({
    publish: false,
    reason,
    version,
    detail,
  });

  const missing = SETTINGS.filter((name) => !env[name]);
  if (missing.length > 0) {
    return skip("no_secrets", `not set: ${missing.map(whereSet).join(", ")}`);
  }

  if (env.PUBLISH_FORCE !== "true") {
    const tag = lastReleaseTag(deps);
    if (tag !== null) {
      const diff = deps.git(["diff", "--quiet", tag, "HEAD", "--", ...PACKAGE_PATHS]);
      if (diff.status === 0) return skip("nothing_new", `the package is unchanged since ${tag}`);
      if (diff.status !== 1) throw new Error(`git diff against ${tag} failed`);
    }
  }

  const status = await fetchStatus(deps);
  if (status.takenDown === true) {
    throw new Error("the store has taken the item down: look at the developer dashboard");
  }
  const submitted = status.submittedItemRevisionStatus?.state;
  if (submitted === "PENDING_REVIEW") {
    return skip("pending_review", "an earlier upload is still in review");
  }
  return {
    publish: true,
    reason: "ready",
    version,
    detail: `published state: ${status.publishedItemRevisionStatus?.state ?? "never published"}`,
  };
}

function lastReleaseTag(deps: Deps): string | null {
  const tags = deps.git(["tag", "--list", "v*", "--sort=-version:refname"]);
  if (tags.status !== 0) throw new Error("git tag failed");
  const first = tags.stdout.split("\n")[0]?.trim() ?? "";
  return first === "" ? null : first;
}

interface ItemStatus {
  takenDown?: boolean;
  publishedItemRevisionStatus?: { state?: string };
  submittedItemRevisionStatus?: { state?: string };
}

async function fetchStatus(deps: Deps): Promise<ItemStatus> {
  const { env } = deps;
  const token = await deps.fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.CLIENT_ID ?? "",
      client_secret: env.CLIENT_SECRET ?? "",
      refresh_token: env.REFRESH_TOKEN ?? "",
      grant_type: "refresh_token",
    }).toString(),
  });
  if (!token.ok) throw new Error(`Google refused the refresh token (HTTP ${token.status})`);
  const access = ((await token.json()) as { access_token?: unknown }).access_token;
  if (typeof access !== "string" || access === "") {
    throw new Error("Google sent no access token");
  }

  const publisher = encodeURIComponent(env.PUBLISHER_ID ?? "");
  const item = encodeURIComponent(env.EXTENSION_ID ?? "");
  const res = await deps.fetch(
    `https://chromewebstore.googleapis.com/v2/publishers/${publisher}/items/${item}:fetchStatus`,
    { headers: { authorization: `Bearer ${access}` } },
  );
  if (!res.ok) throw new Error(`the store did not report the item's status (HTTP ${res.status})`);
  return (await res.json()) as ItemStatus;
}

/* v8 ignore start -- the command line wrapper: real git, real network, the workflow's files */
async function main(): Promise<void> {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string };
  const plan = await planPublish({
    env: process.env,
    packageVersion: pkg.version,
    fetch: (url, init) => fetch(url, init),
    git: (args) => {
      const run = spawnSync("git", args, { cwd: root, encoding: "utf8" });
      return { status: run.status ?? 1, stdout: run.stdout ?? "" };
    },
  });
  console.log(`publish: ${plan.publish} (${plan.reason}) version ${plan.version} - ${plan.detail}`);
  if (!plan.publish) console.log(`::notice::Nothing uploaded: ${plan.detail}.`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `publish=${plan.publish}\nreason=${plan.reason}\nversion=${plan.version}\n`,
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(`::error::${error instanceof Error ? error.message : "publish plan failed"}`);
    process.exit(1);
  });
}
/* v8 ignore stop */
