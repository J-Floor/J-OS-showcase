import { existsSync } from "node:fs";
import { join } from "node:path";

import {
	type AuthenticationState,
	migrateAuthState,
	type MigrateAuthStateResult,
	useMultiFileAuthState,
	useSqliteAuthState,
} from "@whiskeysockets/baileys";
import { err, type Result, ResultAsync } from "neverthrow";

import { type AuthDatabase, openAuthDatabase } from "./authDatabase.ts";

/** A store error names what failed (a full disk, a corrupt file), never the keys. */
function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function readFolder(folder: string): ResultAsync<AuthenticationState, string> {
	// tsgolint-disable-next-line no-deprecated -- reads the legacy folder once, to move it to SQLite
	return ResultAsync.fromPromise(useMultiFileAuthState(folder), messageOf)
		.map(({ state }) => state)
		.andThen((state) =>
			state.creds.me === undefined
				? err(`${folder} holds no linked session.`)
				: ResultAsync.fromSafePromise(Promise.resolve(state))
		);
}

function copyInto(
	from: AuthenticationState,
	database: AuthDatabase,
	databasePath: string
): ResultAsync<MigrateAuthStateResult, string> {
	return ResultAsync.fromPromise(
		useSqliteAuthState({ dbPath: databasePath, database }),
		messageOf
	).andThen((to) =>
		ResultAsync.fromPromise(
			migrateAuthState({ from, to: to.state }).then(async (result) => {
				await to.saveCreds();
				return result;
			}),
			messageOf
		)
	);
}

/** One-time copy of the old auth folder into the SQLite file. Deleted once prod has moved (plan 2026-12-14-chat-auth-sqlite, Task 4). */
export async function migrateAuthFolder(
	folder: string,
	databasePath: string
): Promise<Result<MigrateAuthStateResult, string>> {
	if (existsSync(databasePath)) return err(`${databasePath} already exists.`);
	// Checked first: reading a missing folder would create it, with fresh creds.
	if (!existsSync(join(folder, "creds.json")))
		return err(`${folder} holds no linked session.`);
	const from = await readFolder(folder);
	if (from.isErr()) return err(from.error);
	const database = openAuthDatabase(databasePath);
	const migrated = await copyInto(from.value, database, databasePath);
	database.close();
	return migrated;
}
