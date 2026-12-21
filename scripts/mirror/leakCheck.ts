/**
 * The pre-push leak check shared by `bun run leaks` and the agent guard's
 * push gate: the mirror gate's real-tree suite, then gitleaks over the whole
 * working tree (design docs included) when a gitleaks binary is available.
 *
 * Node builtins only, so it keeps its try statements: the agent guard
 * imports this file and must load without installed packages. Every failure
 * here ends as a status.
 */
import { spawnSync } from "node:child_process";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const GATE_SOURCE = join("scripts", "mirror", "gate.ts");
export const GATE_FILE = join("scripts", "mirror", "realTree.gate.ts");
export const GATE_SUITE = "real tree";
const GITLEAKS_CONFIG = join("scripts", "mirror", "gitleaks.toml");
const GITLEAKS_FOUND_LEAKS = 1;
const ERROR_LINES = 5;

export const GITLEAKS_MISSING_NOTICE =
	"gitleaks not installed; skipped the secret scan.";

export type LeakCheck =
	| { status: "pass"; output: string; notices: string[] }
	| { status: "missing" }
	| { status: "leak"; output: string }
	| { status: "error"; output: string; cause: string };

/** `GITLEAKS_BIN` when set, else a `gitleaks` on PATH. */
function gitleaksBinary(): string | undefined {
	const configured = process.env.GITLEAKS_BIN ?? "";
	return configured === ""
		? (Bun.which("gitleaks") ?? undefined)
		: configured;
}

function isFile(path: string): boolean {
	// oxlint-disable-next-line no-try -- builtins only (see the file header); a path that cannot be read is not listed
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
}

/** Tracked plus untracked-not-ignored files that are regular files on disk
 *  (deleted files, directories, submodules and dangling links are skipped). */
export function listWorkingTree(repository: string): string[] {
	const result = spawnSync(
		// oxlint-disable-next-line no-os-command-from-path -- the developer's own git, as every repo script uses
		"git",
		[
			"-C",
			repository,
			"ls-files",
			"-z",
			"--cached",
			"--others",
			"--exclude-standard",
		],
		{ encoding: "utf8" }
	);
	// oxlint-disable-next-line no-throw -- builtins only (see the file header); checkLeaks turns it into an error status
	if (result.status !== 0) throw new Error("git ls-files failed");
	return result.stdout
		.split("\0")
		.filter((path) => path !== "" && isFile(join(repository, path)));
}

export function copyWorkingTree(
	repository: string,
	destination: string,
	files: string[] = listWorkingTree(repository)
): void {
	for (const path of files) {
		mkdirSync(dirname(join(destination, path)), { recursive: true });
		copyFileSync(join(repository, path), join(destination, path));
	}
}

function firstLines(text: string): string {
	return text
		.split("\n")
		.map((line) => line.trimEnd())
		.filter((line) => line !== "")
		.slice(0, ERROR_LINES)
		.join("\n");
}

type Run = { status: number | null; output: string; cause?: string };
type RunOptions = {
	cwd: string;
	timeoutMs: number;
	environment?: NodeJS.ProcessEnv;
};

function run(
	command: string,
	args: string[],
	{ cwd, timeoutMs, environment = process.env }: RunOptions
): Run {
	const result = spawnSync(command, args, {
		cwd,
		env: environment,
		timeout: timeoutMs,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	});
	// spawnSync leaves both streams null when the command cannot start; its
	// types do not say so.
	/* oxlint-disable no-unnecessary-condition -- see above */
	const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
	if (result.error)
		return { status: null, output, cause: result.error.message };
	if (result.status === null)
		return {
			status: null,
			output,
			cause: `${command} was stopped (${result.signal ?? "timeout"})`,
		};
	const cause = firstLines(result.stderr ?? "");
	return {
		status: result.status,
		output,
		...(cause ? { cause } : {}),
	};
	/* oxlint-enable no-unnecessary-condition -- end of the null streams */
}

/** A failed assertion in the real-tree suite is a finding; anything else that
 *  stops the test (an import error, no matching test, a throw) is not. */
function gateFoundLeaks(junit: string): boolean {
	return junit.includes('<failure type="AssertionError"');
}

function runGate(
	repository: string,
	gitleaks: string | undefined,
	timeoutMs: number
): LeakCheck {
	const work = mkdtempSync(join(tmpdir(), "leak-gate-"));
	const report = join(work, "junit.xml");
	const environment = { ...process.env };
	if (gitleaks === undefined) delete environment.GITLEAKS_BIN;
	else environment.GITLEAKS_BIN = gitleaks;
	// oxlint-disable-next-line no-try -- builtins only (see the file header); the finally removes the scratch directory
	try {
		const result = run(
			process.execPath,
			[
				"test",
				`./${GATE_FILE}`,
				"-t",
				`^${GATE_SUITE} `,
				"--reporter=junit",
				"--reporter-outfile",
				report,
			],
			{ cwd: repository, timeoutMs, environment }
		);
		if (result.status === 0)
			return { status: "pass", output: result.output, notices: [] };
		const junit = existsSync(report) ? readFileSync(report, "utf8") : "";
		if (result.status !== null && gateFoundLeaks(junit))
			return { status: "leak", output: result.output };
		return {
			status: "error",
			output: result.output,
			cause:
				result.cause ?? `the gate exited with ${String(result.status)}`,
		};
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
}

function runGitleaksDirectory(
	repository: string,
	gitleaks: string,
	timeoutMs: number
): LeakCheck {
	const scratch = mkdtempSync(join(tmpdir(), "leaks-"));
	// oxlint-disable-next-line no-try -- builtins only (see the file header); the finally removes the scratch copy
	try {
		copyWorkingTree(repository, scratch);
		const result = run(
			gitleaks,
			[
				"dir",
				".",
				"--config",
				join(repository, GITLEAKS_CONFIG),
				"--ignore-gitleaks-allow",
				"--redact",
				"--no-banner",
			],
			{ cwd: scratch, timeoutMs }
		);
		if (result.status === 0)
			return { status: "pass", output: result.output, notices: [] };
		if (result.status === GITLEAKS_FOUND_LEAKS)
			return { status: "leak", output: result.output };
		return {
			status: "error",
			output: result.output,
			cause:
				result.cause ?? `gitleaks exited with ${String(result.status)}`,
		};
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}

function checkCheckout(
	repository: string,
	timeoutMs: number,
	gitleaks: string | undefined
): LeakCheck {
	if (!existsSync(join(repository, GATE_FILE))) {
		if (!existsSync(join(repository, GATE_SOURCE)))
			return { status: "missing" };
		return {
			status: "error",
			output: "",
			cause: `this checkout has a mirror gate but no ${GATE_FILE}; merge main into it`,
		};
	}
	const deadline = Date.now() + timeoutMs;
	function remaining() {
		return Math.max(1, deadline - Date.now());
	}
	const gate = runGate(repository, gitleaks, remaining());
	if (gate.status !== "pass") return gate;
	if (gitleaks === undefined)
		return { ...gate, notices: [GITLEAKS_MISSING_NOTICE] };
	const scan = runGitleaksDirectory(repository, gitleaks, remaining());
	return scan.status === "pass"
		? { ...scan, output: gate.output + scan.output }
		: scan;
}

/** Runs the leak check on the checkout at `repository`. "missing" when that
 *  checkout has no gate (a branch from before it existed); "error" for a gate
 *  without its real-tree suite and for any failure on the way, so a caller never sees a throw. */
export function checkLeaks(
	repository: string,
	timeoutMs: number,
	gitleaks: string | undefined = gitleaksBinary()
): LeakCheck {
	// oxlint-disable-next-line no-try -- builtins only (see the file header); every failure becomes an error status
	try {
		return checkCheckout(repository, timeoutMs, gitleaks);
	} catch (error) {
		return {
			status: "error",
			output: "",
			cause: error instanceof Error ? error.message : String(error),
		};
	}
}
