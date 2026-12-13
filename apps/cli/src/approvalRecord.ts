// The calls a held request asked for, kept on this machine. The server's status does not
// return args, so `jfloor approval wait <id>` reads them back from here. Mode 0600: args are app data.
import { join } from "node:path";

import { err, ok, Result } from "neverthrow";

import type { HeldItem } from "./approvalMachine.ts";
import { CliError, describe, usageError } from "./cliError.ts";
import { EXIT_FAILED } from "./exitCodes.ts";
import { approvalsDirectory } from "./paths.ts";
import { ensurePrivateDirectory, readJsonFile, writePrivateFile } from "./privateFile.ts";
import { isPlainObject } from "./guards.ts";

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
const UNREADABLE_MESSAGE = "This CLI cannot read its stored approval. Run the command again.";
const MISSING_MESSAGE = "No stored approval for that id on this machine.";
const BAD_ID_MESSAGE = "J-OS sent an approval id this CLI cannot store.";

export function isApprovalId(id: string): boolean {
	return ID_PATTERN.test(id);
}

function recordPath(home: string, id: string): string {
	return join(approvalsDirectory(home), `${id}.json`);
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
	const hasArgv = Array.isArray(parsed.argv) && parsed.argv.every((word) => typeof word === "string");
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

/** Writes the record as a 0600 file in a 0700 folder. An id that cannot name a file is refused. */
export function saveRecord(home: string, record: ApprovalRecord): Result<void, CliError> {
	if (!isApprovalId(record.id)) return err(new CliError(BAD_ID_MESSAGE, EXIT_FAILED));
	const written = ensurePrivateDirectory(approvalsDirectory(home)).andThen(() =>
		writePrivateFile(recordPath(home, record.id), JSON.stringify(record, null, JSON_INDENT))
	);
	if (written.isErr())
		return err(new CliError(`Could not store the approval on this machine (${describe(written.error)}).`, EXIT_FAILED));
	return ok();
}

export async function loadRecord(home: string, id: string): Promise<Result<ApprovalRecord, CliError>> {
	if (!isApprovalId(id)) return err(usageError(MISSING_MESSAGE));
	const json = await readJsonFile(recordPath(home, id)).mapErr((kind) =>
		kind === "missing"
			? new CliError(MISSING_MESSAGE, EXIT_FAILED)
			: new CliError(UNREADABLE_MESSAGE, EXIT_FAILED)
	);
	if (json.isErr()) return err(json.error);
	const record = parseRecord(json.value);
	return record === undefined ? err(new CliError(UNREADABLE_MESSAGE, EXIT_FAILED)) : ok(record);
}
