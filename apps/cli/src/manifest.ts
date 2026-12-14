// The command manifest the server publishes (`cli/manifest:manifest`), as the CLI reads it.
// The CLI keeps its own types: it never imports from apps/web.
import { homedir } from "node:os";
import { join } from "node:path";

import type { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { err, ok, Result, ResultAsync } from "neverthrow";

import { CliError, MANIFEST_INVALID_CODE } from "./cliError.ts";
import { type Deployment, DEPLOYMENT_CHOICES } from "./config.ts";
import { EXIT_FAILED, EXIT_OUT_OF_DATE } from "./exitCodes.ts";
import { isRecord, isStringArray } from "./guards.ts";
import { argumentSpecs } from "./flagSpecs.ts";
import { cliCommand, moduleHelp } from "./names.ts";
import { cacheDirectory } from "./paths.ts";
import { readCachedJson, writeCacheFile } from "./privateFile.ts";
import { callFailure } from "./serverError.ts";
import { CLI_VERSION } from "./version.ts";

export const MANIFEST_FUNCTION = "cli/manifest:manifest";
const VERSION_PARTS = 3;

type CommandKind = "query" | "mutation" | "action";

export type CliModule = { id: string; describe: string; whenToUse: string };

/** What one row of a list command shows: `label · fact · fact`. `items` names the array field
 *  when the list sits inside an object. */
export type RowSpec = {
	label: string;
	facts?: readonly string[];
	items?: string;
};

export type CliCommand = {
	command: string;
	/** The noun a result names: `task: Check the fire extinguishers`. */
	entity: string;
	describe: string;
	whenToUse: string;
	approval?: readonly string[];
	next?: readonly string[];
	forbiddenArgs?: readonly string[];
	approvalWhenArgs?: readonly string[];
	/** A list command's rows; absent for a command that returns one record or nothing. */
	row?: RowSpec;
	/** A write's past-tense verb, as the server declares it: `created`, `approved`. */
	done?: string | undefined;
	/** What a write touched: `result` (the id it returns), `none`, or the name of its id arg. */
	target?: string | undefined;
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

/** Whether a command takes a required flag: its bare words cannot run, so a `next:` names its help instead. */
export function needsArgs(entry: Pick<CliCommand, "args">): boolean {
	return argumentSpecs(entry.args).unwrapOr([]).some((spec) => !spec.optional);
}

/** A command's words as a `next:` item that runs: the bare command, or its help when it needs a flag. */
export function runnableOf(id: string, commands: readonly CliCommand[]): string {
	const target = commands.find((command) => command.command === id);
	return target !== undefined && needsArgs(target) ? `${cliCommand(id)} --help` : cliCommand(id);
}

/** The `next:` items for a command: its listed follow-ups, runnable as written, or its module's help. */
export function nextOf(entry: Pick<CliCommand, "next" | "module">, commands: readonly CliCommand[]): string[] {
	return entry.next !== undefined && entry.next.length > 0
		? entry.next.map((id) => runnableOf(id, commands))
		: [moduleHelp(entry.module)];
}

export type CliManifest = {
	version: string;
	minCliVersion: string;
	modules: CliModule[];
	commands: CliCommand[];
	/** Per resolvable table: its noun and plural, sample names, its list command, and what an empty reference reads as. */
	tables: Record<string, TableInfo>;
	/** The site's zone (the server's SITE_TIMEZONE): times print in it, and a zoned flag reads its wall clock in it. */
	siteTimeZone: string;
	/** How each named field reads, by field name. Output formats every value through it. */
	fields: FieldMap;
	/** What each approval tag means, in the words help's legend uses. */
	approvalTags: Record<string, string>;
};

/** What the CLI knows of a resolvable table, as the server declares it. */
export type TableInfo = {
	/** The singular: `person`, the word a flag takes (`--person`). */
	noun: string;
	plural: string;
	/** Fake names a help example can show. */
	examples: string[];
	/** The table's list command: where a name that matched nothing points. */
	list: string;
	none: string;
};

/** How one named field reads: its kind, and for an enum field the label of each stored value. */
export type FieldPresentation = { kind: FieldKind; labels?: Readonly<Record<string, string>> };

/** How each named field reads, by field name: the server's `fieldPresentation`, which output formats values by. */
export type FieldMap = Readonly<Record<string, FieldPresentation>>;

/** What formatting a value needs: each field's presentation, and the zone times print in. */
export type Presentation = { siteTimeZone: string; fields: FieldMap };

/** The presentation a manifest gives its output. */
export function presentationOf(manifest: CliManifest): Presentation {
	return { siteTimeZone: manifest.siteTimeZone, fields: manifest.fields };
}

/** How a value reads; the server's kinds, as its `fieldPresentation` declares them. */
const FIELD_KINDS = [
	"time",
	"date",
	"zoned",
	"enum",
	"person",
	"id",
	"hidden",
] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

function isOptionalStringArray(value: unknown): boolean {
	return value === undefined || isStringArray(value);
}

const COMMAND_KINDS: readonly string[] = ["query", "mutation", "action"];

function isTableInfo(value: unknown): value is TableInfo {
	return (
		isRecord(value) &&
		typeof value.noun === "string" &&
		typeof value.plural === "string" &&
		isStringArray(value.examples) &&
		typeof value.list === "string" &&
		typeof value.none === "string"
	);
}

function isTables(value: unknown): value is Record<string, TableInfo> {
	return isRecord(value) && Object.values(value).every((table) => isTableInfo(table));
}

function isFieldPresentation(value: unknown): value is FieldPresentation {
	return (
		isRecord(value) &&
		typeof value.kind === "string" &&
		(FIELD_KINDS as readonly string[]).includes(value.kind) &&
		(value.labels === undefined || isStringRecord(value.labels))
	);
}

function isFieldMap(value: unknown): value is FieldMap {
	return isRecord(value) && Object.values(value).every((field) => isFieldPresentation(field));
}

function isStringRecord(value: unknown): value is Record<string, string> {
	return isRecord(value) && Object.values(value).every((text) => typeof text === "string");
}

function isModule(value: unknown): value is CliModule {
	return (
		isRecord(value) &&
		typeof value.id === "string" &&
		typeof value.describe === "string" &&
		typeof value.whenToUse === "string"
	);
}

function isRowSpec(value: unknown): boolean {
	return (
		value === undefined ||
		(isRecord(value) &&
			typeof value.label === "string" &&
			isOptionalStringArray(value.facts) &&
			(value.items === undefined || typeof value.items === "string"))
	);
}

function hasRequiredCommandFields(value: Record<string, unknown>): boolean {
	return (
		typeof value.command === "string" &&
		typeof value.entity === "string" &&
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
		(value.done === undefined || typeof value.done === "string") &&
		(value.target === undefined || typeof value.target === "string") &&
		isOptionalStringArray(value.approval) &&
		isOptionalStringArray(value.next) &&
		isOptionalStringArray(value.forbiddenArgs) &&
		isOptionalStringArray(value.approvalWhenArgs) &&
		isRowSpec(value.row)
	);
}

function isCommand(value: unknown): value is CliCommand {
	return (
		isRecord(value) &&
		hasRequiredCommandFields(value) &&
		hasOptionalCommandFields(value)
	);
}

/** Whether the parts of a manifest the CLI reads have the shape it knows. */
function hasManifestShape(value: Record<string, unknown>): boolean {
	return (
		typeof value.version === "string" &&
		typeof value.minCliVersion === "string" &&
		Array.isArray(value.modules) &&
		value.modules.every(isModule) &&
		Array.isArray(value.commands) &&
		value.commands.every(isCommand) &&
		isTables(value.tables) &&
		typeof value.siteTimeZone === "string" &&
		isFieldMap(value.fields) &&
		isStringRecord(value.approvalTags)
	);
}

/** Reads the JSON the server sent. Any shape the CLI does not know is refused. */
export function parseManifest(value: unknown): Result<CliManifest, CliError> {
	if (!isRecord(value) || !hasManifestShape(value))
		return err(
			new CliError("The command list has a shape this CLI does not read.", EXIT_FAILED, {
				code: MANIFEST_INVALID_CODE,
			})
		);
	return ok({
		version: value.version as string,
		minCliVersion: value.minCliVersion as string,
		modules: value.modules as CliModule[],
		commands: value.commands as CliCommand[],
		tables: value.tables as Record<string, TableInfo>,
		siteTimeZone: value.siteTimeZone as string,
		fields: value.fields as FieldMap,
		approvalTags: value.approvalTags as Record<string, string>,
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

/** Exit 4 when the server needs a newer CLI than this one. Its next is `git pull`. */
function outOfDateError(target: Deployment, minimum: string): CliError {
	return new CliError(
		`This jfloor CLI (${CLI_VERSION}) is out of date; J-OS on ${target} needs ${minimum} or newer.`,
		EXIT_OUT_OF_DATE,
		{ code: "CliOutOfDate" }
	);
}

/** Exit 4 when the server needs a newer CLI than this one. */
export function checkVersion(
	manifest: CliManifest,
	target: Deployment
): Result<CliManifest, CliError> {
	if (compareVersions(manifest.minCliVersion, CLI_VERSION) <= 0)
		return ok(manifest);
	return err(outOfDateError(target, manifest.minCliVersion));
}

/** The deployments other than `target`, as the `--deployment` words that reach them. */
function otherDeployments(target: Deployment): string[] {
	return DEPLOYMENT_CHOICES.split("|")
		.filter((name) => name !== target)
		.map((name) => `jfloor --help --deployment ${name}`);
}

/** A deployment that refuses its command list to a signed-out caller predates the public list: a deploy fixes it. */
function olderRefusalError(target: Deployment): CliError {
	return new CliError(
		`J-OS on ${target} refused its command list to a signed-out caller: it is older than this CLI (${CLI_VERSION}), so J-OS needs a deploy first.`,
		EXIT_FAILED,
		{ code: MANIFEST_INVALID_CODE, next: otherDeployments(target) }
	);
}

/**
 * The error for a command list this CLI cannot read. A server that needs a newer CLI is exit 4 (`git pull`).
 * A deployment older than this CLI says so, and names the other deployments, since a pull cannot help.
 */
function unreadableError(target: Deployment, value: unknown): CliError {
	const minimum = isRecord(value) && typeof value.minCliVersion === "string" ? value.minCliVersion : undefined;
	if (minimum !== undefined && compareVersions(minimum, CLI_VERSION) > 0)
		return outOfDateError(target, minimum);
	const reason = minimum === undefined
		? "sent a command list this CLI cannot read"
		: `sent a command list older than this CLI (${CLI_VERSION}), which this CLI cannot read`;
	return new CliError(`J-OS on ${target} ${reason}.`, EXIT_FAILED, {
		code: MANIFEST_INVALID_CODE,
		next: otherDeployments(target),
	});
}

export function cachePath(
	deployment: Deployment,
	home: string = homedir()
): string {
	return join(cacheDirectory(home), `${deployment}.json`);
}

/** The refusal a deployment older than the public command list gives a signed-out caller: it still wants a session. */
const OLDER_REFUSAL_CODES: readonly string[] = ["NotAuthenticated"];

async function fetchFresh(
	client: ConvexHttpClient,
	target: Deployment
): Promise<Result<CliManifest, CliError>> {
	const reply = await ResultAsync.fromPromise(
		client.query(makeFunctionReference<"query">(MANIFEST_FUNCTION), {}),
		(cause) => callFailure(cause)
	);
	if (reply.isErr() && OLDER_REFUSAL_CODES.includes(reply.error.code))
		return err(olderRefusalError(target));
	if (reply.isErr()) return err(reply.error);
	const parsed = parseManifest(reply.value);
	return parsed.isOk() ? parsed : err(unreadableError(target, reply.value));
}

function writeCache(path: string, manifest: CliManifest): void {
	// A cache that cannot be written only costs offline help later, so its error is dropped.
	writeCacheFile(path, JSON.stringify(manifest));
}

/** The manifest the router works from: fetched and cached when J-OS answers,
 *  the cached copy when it does not, and the version gate applied either way. */
export async function loadManifest(
	publicClient: Result<ConvexHttpClient, CliError>,
	path: string,
	target: Deployment
): Promise<Result<CliManifest, CliError>> {
	const fresh = publicClient.isOk()
		? await fetchFresh(publicClient.value, target)
		: err(publicClient.error);
	if (fresh.isOk()) {
		writeCache(path, fresh.value);
		return checkVersion(fresh.value, target);
	}
	const cached = await readCachedJson(path, parseManifest, {
		missing: new CliError("No cached command list.", EXIT_FAILED, {
			code: "ManifestMissing",
		}),
		unreadable: new CliError(`The stored command list for ${target} cannot be read.`, EXIT_FAILED, {
			code: MANIFEST_INVALID_CODE,
		}),
	});
	if (cached.isErr()) return err(fresh.error);
	return checkVersion(cached.value, target);
}
