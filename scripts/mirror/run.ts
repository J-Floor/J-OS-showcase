import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  err,
  errAsync,
  ok,
  okAsync,
  type Result,
  type ResultAsync,
} from "neverthrow";

import { attempt, withTemporaryDirectory } from "../result.ts";

import { type Finding, gate, parseDenylist, runGitleaks } from "./gate.ts";
import { actionsDisabled, publish } from "./publish.ts";
import { snapshot } from "./snapshot.ts";

const DEFAULT_REF = "origin/main";
const SHOWCASE_REPOSITORY = "J-Floor/J-OS-showcase";
const REDACTED_PATH = "<path redacted>";

type RunDeps = {
  gitleaks?: (directory: string) => ResultAsync<Finding[], Error>;
};

type Args = {
  dryRun: boolean;
  ref: string;
  denylistFile: string | undefined;
  repoDir: string;
};

function valueOf(
  argv: string[],
  index: number,
  flag: string,
): Result<string, Error> {
  const value = argv[index] ?? "";
  return value === "" ? err(new Error(`${flag} needs a value`)) : ok(value);
}

function parseArgs(argv: string[]): Result<Args, Error> {
  const args: Args = {
    dryRun: false,
    ref: DEFAULT_REF,
    denylistFile: undefined,
    repoDir: process.cwd(),
  };
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (flag === "--dry-run") {
      args.dryRun = true;
      continue;
    }
    if (flag !== "--ref" && flag !== "--denylist-file" && flag !== "--repo") {
      return err(new Error(`Unknown argument: ${flag}`));
    }
    index += 1;
    const value = valueOf(argv, index, flag);
    if (value.isErr()) return err(value.error);
    if (flag === "--ref") args.ref = value.value;
    else if (flag === "--denylist-file") args.denylistFile = value.value;
    else args.repoDir = value.value;
  }
  return ok(args);
}

function report(findings: Finding[]): void {
  const deniedPaths = new Set(
    findings
      .filter((finding) => finding.layer === "denylist" && finding.line === 0)
      .map((finding) => finding.file),
  );
  for (const finding of findings) {
    if (finding.layer === "self-test") {
      console.log(`Self-test missed: ${finding.file}`);
      continue;
    }
    const file = deniedPaths.has(finding.file) ? REDACTED_PATH : finding.file;
    console.log(`${finding.layer} ${file}:${finding.line}`);
  }
  console.log(`Gate failed with ${findings.length} finding(s).`);
}

function readDenylist(
  args: Args,
  environment: Record<string, string | undefined>,
): Result<Set<string>, Error> {
  const file = args.denylistFile;
  const raw: Result<string | undefined, Error> =
    file === undefined
      ? ok(environment.MIRROR_DENYLIST)
      : attempt(() => readFileSync(file, "utf8"));
  return raw.andThen((text) => parseDenylist(text));
}

function printPublished(result: {
  files: number;
  changed: boolean;
  diffStat: string;
  pushed: boolean;
}): number {
  console.log(`Files: ${result.files}`);
  console.log(`Changed: ${String(result.changed)}`);
  console.log(`Diff stat: ${result.diffStat || "none"}`);
  console.log(`Pushed: ${String(result.pushed)}`);
  return 0;
}

/** The whole run in `work`: the exit code, or the error that stopped it. */
function mirror(
  argv: string[],
  environment: Record<string, string | undefined>,
  dependencies: RunDeps,
  work: string,
): ResultAsync<number, Error> {
  const token = environment.MIRROR_TOKEN ?? "";
  const tree = join(work, "tree");
  return parseArgs(argv)
    .andThen((args) =>
      readDenylist(args, environment).map((denylist) => ({ args, denylist })),
    )
    .asyncAndThen(({ args, denylist }) =>
      snapshot({ repoDir: args.repoDir, ref: args.ref, outDir: tree })
        .andThen(({ removed }) =>
          gate(tree, {
            denylist,
            gitleaks: dependencies.gitleaks ?? runGitleaks(),
          }).map((findings) => ({ findings, removed })),
        )
        .andThen(({ findings, removed }): ResultAsync<number, Error> => {
          if (findings.length > 0) {
            report(findings);
            return okAsync(1);
          }
          console.log(`Removed paths: ${removed.join(", ") || "none"}`);
          console.log("Gate: clean");
          if (token === "") {
            if (!args.dryRun)
              return errAsync(new Error("MIRROR_TOKEN is empty."));
            console.log("Dry run without MIRROR_TOKEN: publish skipped.");
            return okAsync(0);
          }
          return publish({
            tree,
            remote: `https://x-access-token:${token}@github.com/${SHOWCASE_REPOSITORY}.git`,
            workDir: join(work, "publish"),
            dryRun: args.dryRun,
            now: new Date(),
            actionsDisabled: actionsDisabled(SHOWCASE_REPOSITORY, token),
          }).map((result) => printPublished(result));
        }),
    );
}

export async function main(
  argv: string[],
  environment: Record<string, string | undefined>,
  dependencies: RunDeps = {},
): Promise<number> {
  const token = environment.MIRROR_TOKEN ?? "";
  const outcome = await withTemporaryDirectory("mirror-run-", (work) =>
    mirror(argv, environment, dependencies, work),
  );
  return outcome.match(
    (code) => code,
    (error) => {
      console.error(
        token === ""
          ? error.message
          : error.message.split(token).join("<token>"),
      );
      return 1;
    },
  );
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2), process.env));
}
