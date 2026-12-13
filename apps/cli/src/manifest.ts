// The command manifest the server publishes (`cli/manifest:manifest`), as the CLI reads it.
// The CLI keeps its own types: it never imports from apps/web.
import { homedir } from "node:os";
import { join } from "node:path";

import type { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { err, ok, Result, ResultAsync } from "neverthrow";

import { CliError, MANIFEST_INVALID_CODE } from "./cliError.ts";
import type { Deployment } from "./config.ts";
import { EXIT_FAILED, EXIT_OUT_OF_DATE } from "./exitCodes.ts";
import { isRecord } from "./guards.ts";
import { cliCommand, moduleHelp } from "./names.ts";
import { cacheDirectory } from "./paths.ts";
import { readCachedJson, writeCacheFile } from "./privateFile.ts";
import { callFailure } from "./serverError.ts";
import { CLI_VERSION } from "./version.ts";

export const MANIFEST_FUNCTION = "cli/manifest:manifest";
const VERSION_PARTS = 3;
const UNREADABLE_MESSAGE = "J-OS sent a command list this CLI cannot read.";

type CommandKind = "query" | "mutation" | "action";

export type CliModule = { id: string; describe: string; whenToUse: string };

export type CliCommand = {
	command: string;
	describe: string;
	whenToUse: string;
	approval?: readonly string[];
	next?: readonly string[];
	forbiddenArgs?: readonly string[];
	approvalWhenArgs?: readonly string[];
	module: string;
	kind: CommandKind;
	functionPath: string;
	/** The function's args validator, as Convex's `exportArgs()` JSON gives it. */
	args: unknown;
};

/** Whether the server holds this command for a board member's approval. Mirrors `needsApproval` in the server's cliSpec. */
export function needsApproval(entry: Pick<CliCommand, "approval">): boolean {
	return (entry.approval?.length ?? 0) > 0;
}

/** The `next:` items for a command: its listed follow-ups, or its module's help. */
export function nextOf(entry: Pick<CliCommand, "next" | "module">): string[] {
	return entry.next !== undefined && entry.next.length > 0
		? entry.next.map((id) => cliCommand(id))
		: [moduleHelp(entry.module)];
}

export type CliManifest = {
	version: string;
	minCliVersion: string;
	modules: CliModule[];
	commands: CliCommand[];
	/** Per resolvable table, the list commands a name that matched nothing points at. */
	listCommands: Record<string, string[]>;
};

function isStringArray(value: unknown): value is string[] {
	return (
		Array.isArray(value) && value.every((item) => typeof item === "string")
	);
}

function isOptionalStringArray(value: unknown): boolean {
	return value === undefined || isStringArray(value);
}

const COMMAND_KINDS: readonly string[] = ["query", "mutation", "action"];

function isListCommands(value: unknown): value is Record<string, string[]> {
	return (
		isRecord(value) &&
		Object.values(value).every((list) => isStringArray(list))
	);
}

function isModule(value: unknown): value is CliModule {
	return (
		isRecord(value) &&
		typeof value.id === "string" &&
		typeof value.describe === "string" &&
		typeof value.whenToUse === "string"
	);
}

function hasRequiredCommandFields(value: Record<string, unknown>): boolean {
	return (
		typeof value.command === "string" &&
		typeof value.describe === "string" &&
		typeof value.whenToUse === "string" &&
		typeof value.module === "string" &&
		typeof value.kind === "string" &&
		COMMAND_KINDS.includes(value.kind) &&
		typeof value.functionPath === "string" &&
		"args" in value
	);
}

function hasOptionalCommandFields(value: Record<string, unknown>): boolean {
	return (
		isOptionalStringArray(value.approval) &&
		isOptionalStringArray(value.next) &&
		isOptionalStringArray(value.forbiddenArgs) &&
		isOptionalStringArray(value.approvalWhenArgs)
	);
}

function isCommand(value: unknown): value is CliCommand {
	return (
		isRecord(value) &&
		hasRequiredCommandFields(value) &&
		hasOptionalCommandFields(value)
	);
}

/** Reads the JSON the server sent. Any shape the CLI does not know is refused. */
export function parseManifest(value: unknown): Result<CliManifest, CliError> {
	if (
		!isRecord(value) ||
		typeof value.version !== "string" ||
		typeof value.minCliVersion !== "string" ||
		!Array.isArray(value.modules) ||
		!value.modules.every(isModule) ||
		!Array.isArray(value.commands) ||
		!value.commands.every(isCommand) ||
		!isListCommands(value.listCommands)
	)
		return err(
			new CliError(UNREADABLE_MESSAGE, EXIT_FAILED, {
				code: MANIFEST_INVALID_CODE,
			})
		);
	return ok({
		version: value.version,
		minCliVersion: value.minCliVersion,
		modules: value.modules,
		commands: value.commands,
		listCommands: value.listCommands,
	});
}

function versionParts(version: string): number[] {
	const parts = version.split(".").map((part) => Number(part));
	return Array.from(
		{ length: VERSION_PARTS },
		(_, index) => parts[index] ?? 0
	);
}

/** Negative when `left` is older than `right`, zero when equal, positive when newer. */
export function compareVersions(left: string, right: string): number {
	const leftParts = versionParts(left);
	const rightParts = versionParts(right);
	for (let index = 0; index < VERSION_PARTS; index++) {
		const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
		if (difference !== 0) return difference;
	}
	return 0;
}

/** Exit 4 when the server needs a newer CLI than this one. */
export function checkVersion(
	manifest: CliManifest
): Result<CliManifest, CliError> {
	if (compareVersions(manifest.minCliVersion, CLI_VERSION) <= 0)
		return ok(manifest);
	return err(
		new CliError(
			`This jfloor CLI (${CLI_VERSION}) is out of date; J-OS needs ${manifest.minCliVersion} or newer.`,
			EXIT_OUT_OF_DATE,
			{ code: "CliOutOfDate" }
		)
	);
}

export function cachePath(
	deployment: Deployment,
	home: string = homedir()
): string {
	return join(cacheDirectory(home), `${deployment}.json`);
}

async function fetchFresh(
	client: ConvexHttpClient
): Promise<Result<CliManifest, CliError>> {
	const reply = await ResultAsync.fromPromise(
		client.query(makeFunctionReference<"query">(MANIFEST_FUNCTION), {}),
		(cause) => callFailure(cause)
	);
	if (reply.isErr()) return err(reply.error);
	return parseManifest(reply.value);
}

function writeCache(path: string, manifest: CliManifest): void {
	// A cache that cannot be written only costs offline help later, so its error is dropped.
	writeCacheFile(path, JSON.stringify(manifest));
}

/** The manifest the router works from: fetched and cached when J-OS answers,
 *  the cached copy when it does not, and the version gate applied either way. */
export async function loadManifest(
	client: Result<ConvexHttpClient, CliError>,
	path: string
): Promise<Result<CliManifest, CliError>> {
	const fresh = client.isOk()
		? await fetchFresh(client.value)
		: err(client.error);
	if (fresh.isOk()) {
		writeCache(path, fresh.value);
		return checkVersion(fresh.value);
	}
	const cached = await readCachedJson(path, parseManifest, {
		missing: new CliError("No cached command list.", EXIT_FAILED, {
			code: "ManifestMissing",
		}),
		unreadable: new CliError(UNREADABLE_MESSAGE, EXIT_FAILED, {
			code: MANIFEST_INVALID_CODE,
		}),
	});
	if (cached.isErr()) return err(fresh.error);
	return checkVersion(cached.value);
}
