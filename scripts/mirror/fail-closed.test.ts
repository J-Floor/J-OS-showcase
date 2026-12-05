// Characterization of every path that must stop the mirror: each one fails
// with a non-zero exit or a failed outcome, and its message names no secret.
// The outcome helper accepts a throw, a rejection or an Err, so these tests
// hold whichever way the code reports a failure.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseDenylist, PLANTED, runGitleaks } from "./gate.ts";
import { actionsDisabled, publish } from "./publish.ts";
import { snapshot } from "./snapshot.ts";
import { commitAll, git, hashedDenylist, writeTree } from "./test-helpers.ts";

const RUN = join(import.meta.dir, "run.ts");
const BUILD_DENYLIST = join(import.meta.dir, "build-denylist.ts");
const LEAKS = join(import.meta.dir, "..", "leaks.ts");
const DENYLIST = [...hashedDenylist(PLANTED.name)].join("\n");
const TOKEN = "tok-example-0000";
const isRoot = process.getuid?.() === 0;

type Outcome = { failed: boolean; message: string };

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error)
    return String(error.message);
  return String(error);
}

function isResult(
  value: unknown,
): value is { isErr: () => boolean; error?: unknown } {
  return (
    typeof value === "object" &&
    value !== null &&
    "isErr" in value &&
    typeof value.isErr === "function"
  );
}

async function outcome(run: () => unknown): Promise<Outcome> {
  let value: unknown;
  try {
    value = await run();
  } catch (error) {
    return { failed: true, message: messageOf(error) };
  }
  return isResult(value) && value.isErr()
    ? { failed: true, message: messageOf(value.error) }
    : { failed: false, message: "" };
}

let root: string;
const locked: string[] = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mirror-fail-closed-"));
});

afterEach(() => {
  for (const path of locked.splice(0)) chmodSync(path, 0o700);
  rmSync(root, { recursive: true, force: true });
});

function lock(path: string) {
  chmodSync(path, 0o500);
  locked.push(path);
}

function script(name: string, body: string): string {
  const directory = join(root, "bin");
  mkdirSync(directory, { recursive: true });
  const path = join(directory, name);
  writeFileSync(path, body);
  chmodSync(path, 0o755);
  return path;
}

const REPORT_ARGS = `dir="$2"
while [ $# -gt 0 ]; do
  if [ "$1" = "--report-path" ]; then out="$2"; fi
  shift
done`;

function fakeGitleaks(body: string): string {
  return script("gitleaks", `#!/bin/sh\n${REPORT_ARGS}\n${body}\n`);
}

/** A gitleaks that reports every AWS-style key, so the gate self-test passes. */
function workingGitleaks(): string {
  return script(
    "gitleaks",
    `#!${process.execPath}
import { readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
const dir = args[1];
const out = args[args.indexOf("--report-path") + 1];
const findings = [];
const walk = (d) => { for (const n of readdirSync(d)) { const f = join(d, n);
  const s = statSync(f, { throwIfNoEntry: false });
  if (s?.isDirectory()) walk(f);
  else if (s?.isFile()) readFileSync(f, "utf8").split("\\n").forEach((l, i) => {
    if (new RegExp(["AKI", "A[A-Z2-7]{16}"].join("")).test(l)) findings.push({ File: f, StartLine: i + 1 }); }); } };
walk(dir);
writeFileSync(out, JSON.stringify(findings));
`,
  );
}

/** A PATH holding git and tar only, plus `extra` when given. */
function toolPath(extra?: string): string {
  const tools = join(root, "tools");
  mkdirSync(tools, { recursive: true });
  for (const name of ["git", "tar"]) {
    const found = Bun.which(name);
    if (found !== null && !existsSync(join(tools, name)))
      symlinkSync(found, join(tools, name));
  }
  return extra === undefined ? tools : `${extra}:${tools}`;
}

function cli(
  file: string,
  args: string[],
  environment: Record<string, string>,
  cwd = root,
) {
  const result = Bun.spawnSync([process.execPath, file, ...args], {
    cwd,
    env: { HOME: root, ...environment },
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

function repository(files: Record<string, string> = { "a.txt": "hello\n" }) {
  const directory = join(root, "repo");
  mkdirSync(directory);
  git(directory, "init", "-q", "-b", "main");
  commitAll(directory, files);
  return directory;
}

function scannedTree(): string {
  const tree = join(root, "tree");
  writeTree(tree, { "a.txt": "x\n" });
  return tree;
}

function publishOptions(
  over: Partial<Parameters<typeof publish>[0]> = {},
): Parameters<typeof publish>[0] {
  const tree = scannedTree();
  const bare = join(root, "remote.git");
  Bun.spawnSync(["git", "init", "-q", "--bare", "-b", "main", bare]);
  const workDirectory = join(root, "work");
  mkdirSync(workDirectory);
  return {
    tree,
    remote: bare,
    workDir: workDirectory,
    dryRun: false,
    now: new Date("2026-10-08T00:00:00Z"),
    actionsDisabled: () => Promise.resolve(true),
    ...over,
  };
}

function respondWith(status: number, body: string): typeof fetch {
  return (() =>
    Promise.resolve(new Response(body, { status }))) as unknown as typeof fetch;
}

function runMirror(args: string[], environment: Record<string, string>) {
  return cli(RUN, args, { PATH: toolPath(), ...environment });
}

function buildDenylistCli(...args: string[]) {
  return cli(BUILD_DENYLIST, args, { PATH: toolPath() });
}

function gateCheckout(body: string): string {
  const directory = join(root, "checkout");
  mkdirSync(join(directory, "scripts", "mirror"), { recursive: true });
  git(directory, "init", "-q");
  writeFileSync(
    join(directory, "scripts", "mirror", "gate.test.ts"),
    `import { describe, expect, test } from "bun:test";\ndescribe("real tree", () => { test("scan", () => { ${body} }); });\n`,
  );
  return directory;
}

function leaksCli(cwd: string) {
  return cli(LEAKS, [], { PATH: toolPath(), GITLEAKS_BIN: "" }, cwd);
}

describe("denylist", () => {
  test.each([[undefined], [""], [" \n\n "]])(
    "an empty denylist (%p) fails",
    async (raw) => {
      expect(await outcome(() => parseDenylist(raw))).toEqual({
        failed: true,
        message: "The denylist is empty.",
      });
    },
  );

  test("a line that is not a truncated hash fails without echoing it", async () => {
    expect(
      await outcome(() => parseDenylist(`${DENYLIST}\n${PLANTED.name}`)),
    ).toEqual({
      failed: true,
      message: "The denylist has a line that is not a truncated hash.",
    });
  });
});

describe("runGitleaks", () => {
  test("a missing binary fails", async () => {
    expect(
      await outcome(() =>
        runGitleaks(join(root, "nope", "gitleaks"))(scannedTree()),
      ),
    ).toEqual({
      failed: true,
      message: "gitleaks could not be started; is it installed?",
    });
  });

  test.skipIf(isRoot)("a binary that cannot start fails", async () => {
    const binary = fakeGitleaks("exit 0");
    chmodSync(binary, 0o600);
    expect(await outcome(() => runGitleaks(binary)(scannedTree()))).toEqual({
      failed: true,
      message: "gitleaks could not be started; is it installed?",
    });
  });

  test("a bad exit fails", async () => {
    const binary = fakeGitleaks(`printf '[]' > "$out"\nexit 3`);
    expect(await outcome(() => runGitleaks(binary)(scannedTree()))).toEqual({
      failed: true,
      message: "gitleaks exited with code 3.",
    });
  });

  test("a missing report fails", async () => {
    const binary = fakeGitleaks("exit 0");
    expect(await outcome(() => runGitleaks(binary)(scannedTree()))).toEqual({
      failed: true,
      message: "The gitleaks report is missing or not valid JSON.",
    });
  });

  test("an unreadable report fails", async () => {
    const binary = fakeGitleaks(`mkdir "$out"`);
    expect(await outcome(() => runGitleaks(binary)(scannedTree()))).toEqual({
      failed: true,
      message: "The gitleaks report is missing or not valid JSON.",
    });
  });

  test("a report that is not JSON fails without echoing it", async () => {
    const binary = fakeGitleaks(`printf 'not json ${PLANTED.phone}' > "$out"`);
    expect(await outcome(() => runGitleaks(binary)(scannedTree()))).toEqual({
      failed: true,
      message: "The gitleaks report is missing or not valid JSON.",
    });
  });

  test("a report that is not a list fails", async () => {
    const binary = fakeGitleaks(`printf '{"File":"a.txt"}' > "$out"`);
    expect(await outcome(() => runGitleaks(binary)(scannedTree()))).toEqual({
      failed: true,
      message: "The gitleaks report is not a list.",
    });
  });

  test.each([
    ['[{"File":1,"StartLine":1}]'],
    ['[{"File":"a.txt","StartLine":"1"}]'],
  ])("a report row of the wrong shape (%s) fails", async (report) => {
    const binary = fakeGitleaks(`printf '%s' '${report}' > "$out"`);
    expect(await outcome(() => runGitleaks(binary)(scannedTree()))).toEqual({
      failed: true,
      message: "The gitleaks report has an unexpected shape.",
    });
  });

  test("a report row that is not an object fails", async () => {
    const binary = fakeGitleaks(`printf '[null]' > "$out"`);
    const result = await outcome(() => runGitleaks(binary)(scannedTree()));
    expect(result.failed).toBe(true);
  });
});

describe("snapshot", () => {
  test("an outDir that is a file fails", async () => {
    const source = repository();
    const outDirectory = join(root, "file");
    writeFileSync(outDirectory, "x");
    expect(
      await outcome(() =>
        snapshot({ repoDir: source, ref: "HEAD", outDir: outDirectory }),
      ),
    ).toEqual({
      failed: true,
      message: `outDir is not a directory: ${outDirectory}`,
    });
  });

  test("a non-empty outDir fails and stays untouched", async () => {
    const source = repository();
    const outDirectory = join(root, "out");
    writeTree(outDirectory, { "keep.txt": "x" });
    expect(
      await outcome(() =>
        snapshot({ repoDir: source, ref: "HEAD", outDir: outDirectory }),
      ),
    ).toEqual({
      failed: true,
      message: `outDir is not empty: ${outDirectory}`,
    });
    expect(readdirSync(outDirectory)).toEqual(["keep.txt"]);
  });

  test("a failed git archive fails", async () => {
    const source = repository();
    const result = await outcome(() =>
      snapshot({
        repoDir: source,
        ref: "no-such-ref",
        outDir: join(root, "o"),
      }),
    );
    expect(result.failed).toBe(true);
    expect(result.message).toStartWith("git archive failed (128): ");
  });

  test.skipIf(isRoot)("a failed tar fails", async () => {
    const source = repository();
    const outDirectory = join(root, "o");
    mkdirSync(outDirectory);
    lock(outDirectory);
    const result = await outcome(() =>
      snapshot({ repoDir: source, ref: "HEAD", outDir: outDirectory }),
    );
    expect(result.failed).toBe(true);
    expect(result.message).toMatch(/^tar failed \(\d+\): /);
  });
});

describe("publish", () => {
  test("refuses before cloning when Actions are not confirmed disabled", async () => {
    const options = publishOptions({
      actionsDisabled: () => Promise.resolve(false),
    });
    expect(await outcome(() => publish(options))).toEqual({
      failed: true,
      message:
        "Refusing to publish: Actions are not confirmed disabled on the showcase repository",
    });
    expect(readdirSync(options.workDir)).toEqual([]);
  });

  test("a failed git step fails without naming the remote", async () => {
    const remote = join(root, `missing-${TOKEN}.git`);
    const result = await outcome(() => publish(publishOptions({ remote })));
    expect(result.failed).toBe(true);
    expect(result.message).toStartWith("git clone failed (exit 128): ");
    expect(result.message).toContain("<remote>");
    expect(result.message).not.toContain(TOKEN);
  });

  test.each<[string, typeof fetch]>([
    [
      "the request fails",
      (() =>
        Promise.reject(new Error("network down"))) as unknown as typeof fetch,
    ],
    ["the status is not 200", respondWith(403, '{"enabled":false}')],
    ["Actions are enabled", respondWith(200, '{"enabled":true}')],
    ["the field is missing", respondWith(200, "{}")],
    ["the body is not JSON", respondWith(200, "not json")],
  ])("Actions count as enabled when %s", async (_, fetchImplementation) => {
    expect(await actionsDisabled("o/r", TOKEN, fetchImplementation)()).toBe(
      false,
    );
  });
});

describe("run.ts", () => {
  test("an empty denylist exits 1", () => {
    const result = runMirror(
      ["--dry-run", "--ref", "HEAD", "--repo", repository()],
      {
        MIRROR_DENYLIST: "",
      },
    );
    expect(result.code).toBe(1);
    expect(result.stderr).toBe("The denylist is empty.\n");
  });

  test("a malformed denylist exits 1 without echoing it", () => {
    const result = runMirror(
      ["--dry-run", "--ref", "HEAD", "--repo", repository()],
      {
        MIRROR_DENYLIST: PLANTED.name,
      },
    );
    expect(result.code).toBe(1);
    expect(result.stderr).toBe(
      "The denylist has a line that is not a truncated hash.\n",
    );
  });

  test("an unknown argument exits 1", () => {
    const result = runMirror(["--bogus"], { MIRROR_DENYLIST: DENYLIST });
    expect(result.code).toBe(1);
    expect(result.stderr).toBe("Unknown argument: --bogus\n");
  });

  test("a flag without a value exits 1", () => {
    const result = runMirror(["--ref"], { MIRROR_DENYLIST: DENYLIST });
    expect(result.code).toBe(1);
    expect(result.stderr).toBe("--ref needs a value\n");
  });

  test("an unreadable denylist file exits 1 with the token scrubbed", () => {
    const result = runMirror(
      ["--dry-run", "--denylist-file", join(root, `missing-${TOKEN}.txt`)],
      { MIRROR_TOKEN: TOKEN },
    );
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("<token>");
    expect(result.stderr).not.toContain(TOKEN);
  });

  test("a failed git archive exits 1", () => {
    const result = runMirror(
      ["--dry-run", "--ref", "no-such-ref", "--repo", repository()],
      {
        MIRROR_DENYLIST: DENYLIST,
      },
    );
    expect(result.code).toBe(1);
    expect(result.stderr).toStartWith("git archive failed (128): ");
  });

  test("a missing gitleaks exits 1", () => {
    const result = runMirror(
      ["--dry-run", "--ref", "HEAD", "--repo", repository()],
      {
        MIRROR_DENYLIST: DENYLIST,
      },
    );
    expect(result.code).toBe(1);
    expect(result.stderr).toBe(
      "gitleaks could not be started; is it installed?\n",
    );
  });

  test("a failing gitleaks exits 1", () => {
    fakeGitleaks("exit 3");
    const result = cli(
      RUN,
      ["--dry-run", "--ref", "HEAD", "--repo", repository()],
      { PATH: toolPath(join(root, "bin")), MIRROR_DENYLIST: DENYLIST },
    );
    expect(result.code).toBe(1);
    expect(result.stderr).toBe("gitleaks exited with code 3.\n");
  });

  test("a finding exits 1 without the matched value", () => {
    workingGitleaks();
    const result = cli(
      RUN,
      [
        "--dry-run",
        "--ref",
        "HEAD",
        "--repo",
        repository({ "a.txt": `Signed, ${PLANTED.name}\n` }),
      ],
      { PATH: toolPath(join(root, "bin")), MIRROR_DENYLIST: DENYLIST },
    );
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("denylist a.txt:1");
    expect(result.stdout).toContain("Gate failed with 1 finding(s).");
    expect(result.stdout + result.stderr).not.toContain(PLANTED.name);
  });

  test("a clean dry run exits 0; a real run without a token exits 1", () => {
    workingGitleaks();
    const environment = {
      PATH: toolPath(join(root, "bin")),
      MIRROR_DENYLIST: DENYLIST,
    };
    const source = repository();
    const dry = cli(
      RUN,
      ["--dry-run", "--ref", "HEAD", "--repo", source],
      environment,
    );
    expect(dry.code).toBe(0);
    expect(dry.stdout).toContain(
      "Dry run without MIRROR_TOKEN: publish skipped.",
    );
    const real = cli(RUN, ["--ref", "HEAD", "--repo", source], environment);
    expect(real.code).toBe(1);
    expect(real.stderr).toBe("MIRROR_TOKEN is empty.\n");
  });
});

describe("build-denylist.ts", () => {
  test("no input exits 1 with the usage", () => {
    const result = buildDenylistCli();
    expect(result.code).toBe(1);
    expect(result.stderr).toBe(
      "usage: build-denylist.ts <file.jsonl>... [--raw <file>]\n",
    );
  });

  test("--raw without a file exits 1", () => {
    const result = buildDenylistCli("--raw");
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("--raw needs a file");
    expect(result.stdout).toBe("");
  });

  test("a bad raw line exits 1 naming only its number", () => {
    const raw = join(root, "raw.txt");
    writeFileSync(raw, ` ${PLANTED.secret}\n`);
    const result = buildDenylistCli("--raw", raw);
    expect(result.code).toBe(1);
    expect(result.stderr).toBe(
      "Raw line 1 has leading or trailing whitespace.\n",
    );
    expect(result.stdout).toBe("");
  });

  test("an export that would build nothing exits 1", () => {
    const people = join(root, "people.jsonl");
    writeFileSync(people, "");
    const result = buildDenylistCli(people);
    expect(result.code).toBe(1);
    expect(result.stderr).toBe("The denylist would be empty.\n");
    expect(result.stdout).toBe("");
  });

  test("a missing export exits 1", () => {
    const result = buildDenylistCli(join(root, "missing.jsonl"));
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("ENOENT");
    expect(result.stdout).toBe("");
  });

  test("a malformed export exits 1", () => {
    const people = join(root, "people.jsonl");
    writeFileSync(people, "{ not json\n");
    const result = buildDenylistCli(people);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
  });
});

describe("leaks.ts", () => {
  test("a checkout without a gate exits 2", () => {
    const result = leaksCli(root);
    expect(result.code).toBe(2);
    expect(result.stderr).toBe(
      "No leak gate in this checkout (scripts/mirror/gate.test.ts).\n",
    );
  });

  test("a finding exits 1", () => {
    expect(leaksCli(gateCheckout("expect([1]).toEqual([]);")).code).toBe(1);
  });

  test("a gate that cannot run exits 2", () => {
    const result = leaksCli(gateCheckout('throw new Error("gate broke");'));
    expect(result.code).toBe(2);
    expect(result.stderr).toStartWith("The leak check could not run: ");
    expect(result.stderr).toContain("gate broke");
  });
});
