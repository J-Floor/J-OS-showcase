// The calls a held request asked for, kept on this machine per deployment. The server's status does not
// return args, so `jfloor approval wait <id>` reads them back from here. Mode 0600: args are app data.
// A record is removed once its approval is decided and run, and pruned once it expires.
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { err, ok, Result } from "neverthrow";

import type { HeldItem } from "./approvalMachine.ts";
import { CliError, describe, usageError } from "./cliError.ts";
import type { Deployment } from "./config.ts";
import { EXIT_FAILED } from "./exitCodes.ts";
import { approvalsDirectory, approvalsRootDirectory } from "./paths.ts";
import { ensurePrivateDirectory, readJsonFile, writePrivateFile } from "./privateFile.ts";
import { isPlainObject, isStringArray } from "./guards.ts";

export type ApprovalRecord = {
	id: string;
	url: string;
	expiresAtMs: number;
	argv: string[];
	items: HeldItem[];
};

const JSON_INDENT = 2;
/** Convex ids are letters, digits, `_` and `-`: anything else never names a file here. */
const ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const RECORD_SUFFIX = ".json";
const UNREADABLE_MESSAGE = "This CLI cannot read its stored approval. Run the command again.";
const MISSING_MESSAGE = "No stored approval for that id on this machine.";
const BAD_ID_MESSAGE = "J-OS sent an approval id this CLI cannot store.";

export function isApprovalId(id: string): boolean {
	return ID_PATTERN.test(id);
}

function recordPath(home: string, target: Deployment, id: string): string {
	return join(approvalsDirectory(home, target), `${id}.json`);
}

function parseItems(value: unknown): HeldItem[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const items: HeldItem[] = [];
	for (const item of value) {
		if (!isPlainObject(item) || typeof item.command !== "string" || !isPlainObject(item.args)) return undefined;
		items.push({ command: item.command, args: item.args });
	}
	return items;
}

function parseRecord(parsed: unknown): ApprovalRecord | undefined {
	if (!isPlainObject(parsed)) return undefined;
	const items = parseItems(parsed.items);
	const hasArgv = isStringArray(parsed.argv);
	if (
		items === undefined ||
		!hasArgv ||
		typeof parsed.id !== "string" ||
		typeof parsed.url !== "string" ||
		typeof parsed.expiresAtMs !== "number"
	)
		return undefined;
	return {
		id: parsed.id,
		url: parsed.url,
		expiresAtMs: parsed.expiresAtMs,
		argv: parsed.argv as string[],
		items,
	};
}

/** A record's file name: its approval id and `.json`. Anything else in the folder is not a record. */
function isRecordName(name: string): boolean {
	return name.endsWith(RECORD_SUFFIX) && isApprovalId(name.slice(0, -RECORD_SUFFIX.length));
}

/** Deletes the records of a deployment that have expired. The server will not run an open call past its expiry. */
function pruneExpired(home: string, target: Deployment, nowMs: number): void {
	const folder = approvalsDirectory(home, target);
	const names = Result.fromThrowable(() => readdirSync(folder))().unwrapOr([]);
	// A write in progress (`.<id>.json.<uuid>.tmp`) is another process's file: only records are pruned.
	for (const name of names.filter((item) => isRecordName(item))) {
		const path = join(folder, name);
		const parsed = readRecordSync(path);
		if (parsed === undefined || parsed.expiresAtMs <= nowMs)
			Result.fromThrowable(() => {
				rmSync(path, { force: true });
			})().unwrapOr(null);
	}
}

/** The record in a file, read synchronously; undefined when the file is unreadable or not a record. */
function readRecordSync(path: string): ApprovalRecord | undefined {
	return Result.fromThrowable(() => parseRecord(JSON.parse(readFileSync(path, "utf8")) as unknown))().unwrapOr(undefined);
}

/** Writes the record as a 0600 file in a 0700 folder, after pruning this deployment's expired records. An id that cannot name a file is refused. */
export function saveRecord(home: string, target: Deployment, record: ApprovalRecord): Result<void, CliError> {
	if (!isApprovalId(record.id)) return err(new CliError(BAD_ID_MESSAGE, EXIT_FAILED));
	pruneExpired(home, target, Date.now());
	const written = ensurePrivateDirectory(approvalsDirectory(home, target)).andThen(() =>
		writePrivateFile(recordPath(home, target, record.id), JSON.stringify(record, null, JSON_INDENT))
	);
	if (written.isErr())
		return err(new CliError(`Could not store the approval on this machine (${describe(written.error)}).`, EXIT_FAILED));
	return ok();
}

/** Deletes one stored approval. Nothing to delete, or a folder that cannot be removed, is not an error. */
export function removeRecord(home: string, target: Deployment, id: string): void {
	if (!isApprovalId(id)) return;
	Result.fromThrowable(() => {
		rmSync(recordPath(home, target, id), { force: true });
	})().unwrapOr(null);
}

/** The flat records a version before the per-deployment folders wrote straight into the approvals folder. */
function clearFlatRecords(home: string): number {
	const folder = approvalsRootDirectory(home);
	const names = Result.fromThrowable(() => readdirSync(folder))().unwrapOr([]);
	const flat = names.filter((name) => isRecordName(name));
	for (const name of flat)
		Result.fromThrowable(() => {
			rmSync(join(folder, name), { force: true });
		})().unwrapOr(null);
	return flat.length;
}

/** Deletes every stored approval of one deployment, and the old flat records. `jfloor logout` calls it.
 *  Returns how many old flat records it removed. */
export function clearRecords(home: string, target: Deployment): number {
	Result.fromThrowable(() => {
		rmSync(approvalsDirectory(home, target), { recursive: true, force: true });
	})().unwrapOr(null);
	return clearFlatRecords(home);
}

export async function loadRecord(home: string, target: Deployment, id: string): Promise<Result<ApprovalRecord, CliError>> {
	if (!isApprovalId(id)) return err(usageError(MISSING_MESSAGE));
	const json = await readJsonFile(recordPath(home, target, id)).mapErr((kind) =>
		kind === "missing"
			? new CliError(MISSING_MESSAGE, EXIT_FAILED)
			: new CliError(UNREADABLE_MESSAGE, EXIT_FAILED)
	);
	if (json.isErr()) return err(json.error);
	const record = parseRecord(json.value);
	return record === undefined ? err(new CliError(UNREADABLE_MESSAGE, EXIT_FAILED)) : ok(record);
}
