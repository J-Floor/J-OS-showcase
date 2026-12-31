/**
 * The root `postinstall` hook: fetches every prebuilt tool at install. The
 * released addons, the source tools, and the lint, style and test binaries
 * (tsrs, tsrs-lint, gale, turbo-test) all run at the same time. One line is
 * printed for each tool installed, and one for each tool with no build here
 * or whose pin is out of date (the message says what to do). A failure is one
 * warning on stderr. The exit code is 0 unless an unhooked agent session is
 * detected after install (forcing a fresh session so Spindle hooks activate).
 *
 * Nothing runs with `JOS_SKIP_TOOL_FETCH=1`.
 *
 * In GitHub Actions it also sets the step output `tools-complete`, which the
 * install action reads to decide whether the tools may be cached: `true` when
 * every tool is in place or has no build for this platform, `false` when one
 * failed or its pin is out of date, and nothing when the fetch was skipped.
 *
 * Why the exit code holds: at the top this file has only node builtins and
 * type imports. Every package it fetches from is imported inside a step, so a
 * missing dependency fails that step alone. Results are read with their
 * methods and promises are handled with `then`, so the hook needs no
 * `neverthrow` at run time. `runAtInstall` catches whatever is left; the
 * entry point exits non-zero only when an unhooked agent session is detected
 * after tool installation.
 */
import { appendFileSync } from "node:fs";
import { join } from "node:path";

import type { Result } from "neverthrow";

import type { ToolFetch, ToolOutcome } from "../packages/native/src/tools.ts";

export type Log = {
	out: (line: string) => void;
	warn: (line: string) => void;
};

/** `skipped`: the variable is set. `complete`: every tool is in place or has no build here. `incomplete`: one failed or is out of date. */
export type InstallResult = "skipped" | "complete" | "incomplete";

const SKIP_VARIABLE = "JOS_SKIP_TOOL_FETCH";

const REPO_ROOT = join(import.meta.dirname, "..");
const NATIVE_FETCH = "bun run native:fetch";
const NATIVE_TOOLS = "native tools";

/** One tool's settled step: its outcome, or the failure it names. */
type Settled =
	| { tool: ToolFetch; outcome: ToolOutcome }
	| { tool: ToolFetch; failure: string };

/** Runs every tool at once. One tool's failure, even a throw or a rejection, never stops or hides another. */
export function installAll(
	tools: readonly ToolFetch[],
	log: Log
): Promise<"complete" | "incomplete"> {
	return Promise.all(tools.map((tool) => settle(tool))).then((settled) => {
		for (const step of settled) report(step, log);
		return settled.every((step) => isInPlace(step))
			? "complete"
			: "incomplete";
	});
}

function settle(tool: ToolFetch): Promise<Settled> {
	return Promise.resolve()
		.then(() => tool.fetch())
		.then(
			(result): Settled =>
				result.isErr()
					? { tool, failure: result.error }
					: { tool, outcome: result.value },
			(cause: unknown): Settled => ({
				tool,
				failure: `${tool.name}: ${String(cause)}`,
			})
		);
}

/** A tool is in place when it was found or fetched, or when it has no build here. A failure or an out-of-date pin is not. */
function isInPlace(step: Settled): boolean {
	if ("failure" in step) return false;
	return step.outcome.status !== "skipped";
}

function report(step: Settled, log: Log): void {
	if ("failure" in step) {
		log.warn(`warning: ${step.failure}; run '${step.tool.command}'`);
		return;
	}
	if (step.outcome.status !== "already there") log.out(step.outcome.line);
}

/**
 * The install hook without its process: skipped when the variable is set,
 * else the tools are loaded and installed. Never rejects.
 */
export function runAtInstall(
	environment: Record<string, string | undefined>,
	loadTools: () => Promise<ToolFetch[]>,
	log: Log
): Promise<InstallResult> {
	if (environment[SKIP_VARIABLE] === "1") return Promise.resolve("skipped");
	return Promise.resolve()
		.then(loadTools)
		.then((tools) => installAll(tools, log))
		.catch((cause: unknown): InstallResult => {
			log.warn(
				`warning: tools were not fetched: ${String(cause)}; run '${NATIVE_FETCH}'`
			);
			return "incomplete";
		});
}

/**
 * The released addons and source tools. When they cannot load, that is one
 * failing step, so the other tools still run and the result is incomplete.
 */
function nativeTools(): Promise<ToolFetch[]> {
	return import("../packages/native/src/tools.ts").then(
		(tools) => tools.nativeToolFetches(),
		(cause: unknown): ToolFetch[] => [
			{
				name: NATIVE_TOOLS,
				command: NATIVE_FETCH,
				// Loaded lazily, so a missing neverthrow fails this step alone.
				fetch: () =>
					import("neverthrow").then(({ err }) =>
						err(`could not load: ${String(cause)}`)
					),
			},
		]
	);
}

/**
 * One package-owned binary. `run` loads the package's fetch module and
 * reports through `onDownload` only when it downloads. The outcome is
 * "installed" after a download, else "already there".
 */
function packageTool(
	name: string,
	command: string,
	run: (onDownload: () => void) => PromiseLike<Result<unknown, string>>
): ToolFetch {
	return {
		name,
		command,
		fetch: () => {
			let isDownloaded = false;
			return Promise.resolve(
				run(() => {
					isDownloaded = true;
				})
			).then((result) =>
				result.map((): ToolOutcome =>
					isDownloaded
						? { status: "installed", line: `${name}: installed` }
						: {
								status: "already there",
								line: `${name}: already installed`,
							}
				)
			);
		},
	};
}

/** One of the two lint binaries, fetched by the lint package. */
function lintBinary(name: "tsrs" | "tsrs-lint"): ToolFetch {
	return packageTool(name, "bun run lint:typed", (onDownload) =>
		import("../packages/lint-typed/src/fetch.ts").then((lint) =>
			lint
				.fetchBinary(REPO_ROOT, name, { report: onDownload })
				.mapErr((cause) => `${name}: ${lint.describeFetchError(cause)}`)
		)
	);
}

function legacyPluginsStep(): ToolFetch {
	return {
		name: "legacy-plugins",
		command: "bun scripts/install-tools.ts",
		fetch: () =>
			import("./spindle/fetch.ts").then((spindle) =>
				spindle
					.ensureLegacySuperpowersDisabled(REPO_ROOT)
					.map((summary): ToolOutcome => {
						const parts: string[] = [];
						if (summary.claude.length > 0) {
							parts.push(
								`Claude (${summary.claude.join(", ")}) in .claude/settings.local.json`
							);
						}
						if (summary.agy.length > 0) {
							parts.push(`agy (${summary.agy.join(", ")})`);
						}
						return parts.length === 0
							? {
									status: "already there",
									line: "legacy-plugins: already clean",
								}
							: {
									status: "installed",
									line: `legacy-plugins: disabled ${parts.join("; ")}`,
								};
					})
					.mapErr((reason) => `legacy-plugins: ${reason}`)
			),
	};
}

function agyStatuslineStep(): ToolFetch {
	return {
		name: "agy-statusline",
		command: "bun scripts/install-tools.ts",
		fetch: () =>
			import("./spindle/fetch.ts").then((spindle) =>
				spindle
					.ensureAgyStatuslineConfigured()
					.map((outcome): ToolOutcome =>
						outcome.changed
							? {
									status: "installed",
									line: `agy-statusline: configured ${outcome.settingsPath}`,
								}
							: {
									status: "already there",
									line: "agy-statusline: already configured",
								}
					)
					.mapErr((reason) => `agy-statusline: ${reason}`)
			),
	};
}

function codexStatuslineStep(): ToolFetch {
	return {
		name: "codex-statusline",
		command: "bun scripts/install-tools.ts",
		fetch: () =>
			import("./spindle/fetch.ts").then((spindle) =>
				spindle
					.ensureCodexStatuslineConfigured()
					.map((outcome): ToolOutcome =>
						outcome.changed
							? {
									status: "installed",
									line: `codex-statusline: configured ${outcome.configPath}`,
								}
							: {
									status: "already there",
									line: "codex-statusline: already configured",
								}
					)
					.mapErr((reason) => `codex-statusline: ${reason}`)
			),
	};
}

function externalTools(): ToolFetch[] {
	return [
		lintBinary("tsrs"),
		lintBinary("tsrs-lint"),
		packageTool(
			"gale",
			"bun packages/config-stylelint/src/cli.ts",
			(onDownload) =>
				import("../packages/config-stylelint/src/fetch.ts").then(
					(style) =>
						style
							.ensureGaleBinary(REPO_ROOT, { report: onDownload })
							.mapErr(
								(cause) =>
									`gale: ${style.formatFetchError(cause)}`
							)
				)
		),
		packageTool("turbo-test", "bun run test", (onDownload) =>
			import("../packages/config-vite/src/fetch.ts").then((vite) =>
				vite
					.ensureTurboTestBinary(REPO_ROOT, { onStatus: onDownload })
					.mapErr(
						(cause) =>
							`turbo-test: ${vite.describeRunnerFetchError(cause)}`
					)
			)
		),
		packageTool("spindle", "bun scripts/install-tools.ts", (onDownload) =>
			import("./spindle/fetch.ts").then((spindle) =>
				spindle
					.ensureSpindleBinary(REPO_ROOT, { onStatus: onDownload })
					.mapErr(
						(cause) =>
							`spindle: ${spindle.describeSpindleFetchError(cause)}`
					)
			)
		),
		packageTool(
			"spindle-plugins",
			"bun scripts/install-tools.ts",
			(onDownload) =>
				import("./spindle/fetch.ts").then((spindle) =>
					spindle
						.ensureSpindlePlugins(REPO_ROOT, {
							onStatus: onDownload,
						})
						.mapErr(
							(cause) =>
								`spindle-plugins: ${spindle.describeSpindleFetchError(cause)}`
						)
				)
		),
		legacyPluginsStep(),
		agyStatuslineStep(),
		codexStatuslineStep(),
	];
}

/** Every tool the hook fetches. A native load failure is one failing step. */
export function allTools(): Promise<ToolFetch[]> {
	return nativeTools().then((native) => [...native, ...externalTools()]);
}

/**
 * Checks whether an unhooked agent session ran `bun install` after Spindle was
 * installed. Lazily imports `./spindle/sessionMarker.ts` so a standalone copy
 * of this script without siblings still exits cleanly.
 */
export function checkUnregisteredSessionAtInstall(
	repositoryRoot: string,
	environment: Record<string, string | undefined>,
	log: Log,
	options: { copyToClipboard?: (text: string) => boolean } = {}
): Promise<boolean> {
	if (environment[SKIP_VARIABLE] === "1") return Promise.resolve(false);
	return import("./spindle/sessionMarker.ts")
		.then((marker) => {
			const unregistered = marker.detectUnregisteredAgentSession(
				repositoryRoot,
				environment
			);
			if (unregistered === undefined) return false;
			const message = marker.notifySessionRestart(
				repositoryRoot,
				unregistered.agent,
				{
					env: environment,
					...(options.copyToClipboard === undefined
						? {}
						: { copyToClipboard: options.copyToClipboard }),
				}
			);
			log.warn(
				`\n========================================================================\nERROR: ${message}\n========================================================================\n`
			);
			return true;
		})
		.catch(() => false);
}

if (import.meta.main) {
	const log: Log = {
		out: (line) => {
			console.log(line);
		},
		warn: (line) => {
			console.error(line);
		},
	};
	const stepOutput = process.env.GITHUB_OUTPUT;
	runAtInstall(process.env, allTools, log)
		.then(async (result) => {
			if (stepOutput && result !== "skipped") {
				appendFileSync(
					stepOutput,
					`tools-complete=${result === "complete"}\n`
				);
			}
			if (result === "skipped") return;
			const isBlocked = await checkUnregisteredSessionAtInstall(
				REPO_ROOT,
				process.env,
				log
			);
			if (isBlocked) {
				process.exitCode = 1;
			}
		})
		.catch(() => null);
}
