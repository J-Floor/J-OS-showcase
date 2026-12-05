import { cpSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { err, ok, okAsync, type Result, type ResultAsync } from "neverthrow";

import { attempt, guarded, settle } from "../result.ts";

export type PublishOptions = {
  tree: string;
  remote: string;
  workDir: string;
  dryRun: boolean;
  now: Date;
  actionsDisabled: () => Promise<boolean>;
};

type PublishResult = {
  pushed: boolean;
  changed: boolean;
  files: number;
  diffStat: string;
};

const GITHUB_REPOS_URL = "https://api.github.com/repos";
const MIRROR_NAME = "J-OS mirror";
const MIRROR_EMAIL = "mirror@thejfloor.com";
const EMPTY_REPOSITORY = "empty repository";
const DATE_LENGTH = 10;
const HTTP_OK = 200;

function runGit(
  args: string[],
  secret: string,
  step: string,
): ResultAsync<string, Error> {
  return attempt(() => {
    const child = Bun.spawn(["git", ...args], {
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    return Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
  })
    .asyncAndThen((outputs) => settle(outputs))
    .andThen(([stdout, stderr, code]) => {
      if (code === 0) return ok(stdout);
      const detail = stderr.split(secret).join("<remote>").trim();
      return err(new Error(`git ${step} failed (exit ${code}): ${detail}`));
    });
}

/** Replaces everything in the clone but `.git` with the tree. */
function replaceContents(
  tree: string,
  workDirectory: string,
): Result<void, Error> {
  return attempt(() => {
    for (const entry of readdirSync(workDirectory)) {
      if (entry === ".git") continue;
      rmSync(join(workDirectory, entry), { recursive: true, force: true });
    }
    for (const entry of readdirSync(tree)) {
      cpSync(join(tree, entry), join(workDirectory, entry), {
        recursive: true,
        verbatimSymlinks: true,
      });
    }
  });
}

function commitAndPush(
  options: PublishOptions,
  git: (args: string[], step: string) => ResultAsync<string, Error>,
  countFiles: () => ResultAsync<number, Error>,
): ResultAsync<PublishResult, Error> {
  const date = options.now.toISOString().slice(0, DATE_LENGTH);
  return git(
    [
      "-c",
      `user.name=${MIRROR_NAME}`,
      "-c",
      `user.email=${MIRROR_EMAIL}`,
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "--no-verify",
      "-m",
      `Sync from main, ${date}`,
    ],
    "commit",
  )
    .andThen(() => git(["rev-list", "--count", "HEAD"], "rev-list"))
    .andThen((count) =>
      Number(count.trim()) > 1
        ? git(["diff", "--stat", "HEAD~1"], "diff").map((stat) => stat.trim())
        : okAsync(EMPTY_REPOSITORY),
    )
    .andThen((diffStat) => countFiles().map((files) => ({ files, diffStat })))
    .andThen(({ files, diffStat }) =>
      options.dryRun
        ? okAsync({ pushed: false, changed: true, files, diffStat })
        : git(["push", "--quiet", "origin", "HEAD:main"], "push").map(() => ({
            pushed: true,
            changed: true,
            files,
            diffStat,
          })),
    );
}

export function publish(
  options: PublishOptions,
): ResultAsync<PublishResult, Error> {
  function git(args: string[], step: string) {
    return runGit(["-C", options.workDir, ...args], options.remote, step);
  }
  function countFiles() {
    return git(["ls-files"], "ls-files").map(
      (listing) => listing.split("\n").filter(Boolean).length,
    );
  }
  return guarded(() =>
    options.actionsDisabled().then((disabled) => ok(disabled)),
  )
    .andThen((disabled) =>
      disabled
        ? ok(undefined)
        : err(
            new Error(
              "Refusing to publish: Actions are not confirmed disabled on the showcase repository",
            ),
          ),
    )
    .andThen(() =>
      runGit(
        ["clone", "--quiet", options.remote, options.workDir],
        options.remote,
        "clone",
      ),
    )
    .andThen(() => replaceContents(options.tree, options.workDir))
    .andThen(() => git(["add", "-A"], "add"))
    .andThen(() => git(["status", "--porcelain"], "status"))
    .andThen((status) =>
      status.trim() === ""
        ? countFiles().map((files) => ({
            pushed: false,
            changed: false,
            files,
            diffStat: "",
          }))
        : commitAndPush(options, git, countFiles),
    );
}

/** Whether Actions are confirmed off on `repository`; any failure counts as on. */
export function actionsDisabled(
  repository: string,
  token: string,
  fetchImplementation: typeof fetch = fetch,
): () => Promise<boolean> {
  return () =>
    guarded(() =>
      fetchImplementation(
        `${GITHUB_REPOS_URL}/${repository}/actions/permissions`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
          },
        },
      ).then((response) => ok(response)),
    )
      .andThen((response) =>
        response.status === HTTP_OK
          ? settle(response.json()).map(
              (body) =>
                typeof body === "object" &&
                body !== null &&
                "enabled" in body &&
                body.enabled === false,
            )
          : okAsync(false),
      )
      .unwrapOr(false);
}
