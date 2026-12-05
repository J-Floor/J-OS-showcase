import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { err, ok, type Result, type ResultAsync } from "neverthrow";

import { attempt, settle } from "../result.ts";
import { compareCodeUnits } from "../sort.ts";

const SUPERPOWERS_DIR = "docs/superpowers";
const EXCLUDED_PATHS: readonly string[] = [
  ".agents",
  ".claude",
  ".codex",
  ".github/dependabot.yml",
  ".github/workflows/superpowers-evidence.yml",
  "AGENTS.md",
  "docs/DEPLOYMENT.md",
  "scripts/agent-guard.test.ts",
  "scripts/agent-guard.ts",
];

function isSuperpowersPath(path: string): boolean {
  return `/${path.toLowerCase()}/`.includes(`/${SUPERPOWERS_DIR}/`);
}

export function isExcludedPath(path: string): boolean {
  return (
    EXCLUDED_PATHS.some(
      (entry) => path === entry || path.startsWith(`${entry}/`),
    ) || isSuperpowersPath(path)
  );
}

type SnapshotOptions = { repoDir: string; ref: string; outDir: string };

/** A missing outDir is fine; an existing one must be an empty directory. */
function checkEmpty(outDirectory: string): Result<void, Error> {
  const stat = attempt(() => statSync(outDirectory));
  if (stat.isErr()) return ok(undefined);
  if (!stat.value.isDirectory()) {
    return err(new Error(`outDir is not a directory: ${outDirectory}`));
  }
  return attempt(() => readdirSync(outDirectory)).andThen((names) =>
    names.length > 0
      ? err(new Error(`outDir is not empty: ${outDirectory}`))
      : ok(undefined),
  );
}

function extract({
  repoDir: repositoryDirectory,
  ref,
  outDir: outDirectory,
}: SnapshotOptions): ResultAsync<void, Error> {
  return attempt(() => {
    const archive = Bun.spawn(
      ["git", "-C", repositoryDirectory, "archive", "--format=tar", ref],
      { stdout: "pipe", stderr: "pipe" },
    );
    const tar = Bun.spawn(["tar", "-x", "-C", outDirectory], {
      stdin: archive.stdout,
      stdout: "ignore",
      stderr: "pipe",
    });
    return Promise.all([
      archive.exited,
      tar.exited,
      new Response(archive.stderr).text(),
      new Response(tar.stderr).text(),
    ]);
  })
    .asyncAndThen((exits) => settle(exits))
    .andThen(([archiveCode, tarCode, archiveError, tarError]) => {
      if (archiveCode !== 0) {
        return err(
          new Error(
            `git archive failed (${archiveCode}): ${archiveError.trim()}`,
          ),
        );
      }
      if (tarCode !== 0) {
        return err(new Error(`tar failed (${tarCode}): ${tarError.trim()}`));
      }
      return ok(undefined);
    });
}

function findSuperpowersDirectories(
  root: string,
  directory: string,
  found: string[],
): void {
  const entries = readdirSync(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const full = join(directory, entry.name);
    const relativePath = relative(root, full).split(sep).join("/");
    if (isSuperpowersPath(relativePath)) {
      found.push(relativePath);
      continue;
    }
    findSuperpowersDirectories(root, full, found);
  }
}

/** Removes the design-doc directories and the excluded paths from the tree. */
function removeExcluded(outDirectory: string): Result<string[], Error> {
  return attempt(() => {
    const removed: string[] = [];
    findSuperpowersDirectories(outDirectory, outDirectory, removed);
    removed.push(
      ...EXCLUDED_PATHS.filter((path) => existsSync(join(outDirectory, path))),
    );
    removed.sort(compareCodeUnits);
    for (const path of removed) {
      rmSync(join(outDirectory, path), { recursive: true });
    }
    return removed;
  });
}

export function snapshot(
  options: SnapshotOptions,
): ResultAsync<{ removed: string[] }, Error> {
  return checkEmpty(options.outDir)
    .andThen(() =>
      attempt(() => mkdirSync(options.outDir, { recursive: true })),
    )
    .asyncAndThen(() => extract(options))
    .andThen(() => removeExcluded(options.outDir))
    .map((removed) => ({ removed }));
}
