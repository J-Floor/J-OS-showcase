import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
	proto,
	useMultiFileAuthState,
	useSqliteAuthState,
} from "@whiskeysockets/baileys";
import { afterEach, describe, expect, it } from "vitest";

import { openAuthDatabase } from "./authDatabase.ts";
import { migrateAuthFolder } from "./authMigration.ts";

let directory: string;
afterEach(() => {
	rmSync(directory, { recursive: true, force: true });
});

/** Fake ids in the real shapes: a Signal address (`user.device`), and a sender key (`<group>::<address>`), whose `::` the folder stores as `--`. */
const SESSION_ID = "person.1";
const SENDER_KEY_ID = "123@g.us::person.0";
/** Base64, whose `/` the folder stores as `__`. */
const SYNC_KEY_ID = "AAAAAB/c";

async function seedFolder(folder: string): Promise<void> {
	// tsgolint-disable-next-line no-deprecated -- the test builds the legacy folder the migration reads
	const files = await useMultiFileAuthState(folder);
	files.state.creds.me = { id: "person@s.whatsapp.net" };
	await files.saveCreds();
	await files.state.keys.set({
		session: { [SESSION_ID]: new Uint8Array([1, 2, 3]) },
		"sender-key": { [SENDER_KEY_ID]: new Uint8Array([4, 5]) },
		"app-state-sync-key": {
			[SYNC_KEY_ID]: proto.Message.AppStateSyncKeyData.fromObject({
				keyData: new Uint8Array([6]),
			}),
		},
	});
}

describe("migrateAuthFolder", () => {
	it("copies the creds and every key into the SQLite file", async () => {
		directory = mkdtempSync(join(tmpdir(), "auth-migration-"));
		const folder = join(directory, "auth");
		const databasePath = join(directory, "auth.db");
		await seedFolder(folder);

		const migrated = await migrateAuthFolder(folder, databasePath);
		const result = migrated._unsafeUnwrap();

		expect(result.verified).toBe(true);
		const database = openAuthDatabase(databasePath);
		const sqlite = await useSqliteAuthState({
			dbPath: databasePath,
			database,
		});
		expect(sqlite.state.creds.me?.id).toBe("person@s.whatsapp.net");
		const sessions = await sqlite.state.keys.get("session", [SESSION_ID]);
		expect(Buffer.from(sessions[SESSION_ID] ?? [])).toEqual(
			Buffer.from([1, 2, 3])
		);
		const senderKeys = await sqlite.state.keys.get("sender-key", [
			SENDER_KEY_ID,
		]);
		expect(Buffer.from(senderKeys[SENDER_KEY_ID] ?? [])).toEqual(
			Buffer.from([4, 5])
		);
		const syncKeys = await sqlite.state.keys.get("app-state-sync-key", [
			SYNC_KEY_ID,
		]);
		expect(Buffer.from(syncKeys[SYNC_KEY_ID]?.keyData ?? [])).toEqual(
			Buffer.from([6])
		);
		database.close();
	});

	it("refuses to overwrite an existing auth file", async () => {
		directory = mkdtempSync(join(tmpdir(), "auth-migration-"));
		const folder = join(directory, "auth");
		const databasePath = join(directory, "auth.db");
		await seedFolder(folder);
		await migrateAuthFolder(folder, databasePath);

		const again = await migrateAuthFolder(folder, databasePath);
		expect(again._unsafeUnwrapErr()).toContain("already exists");
	});

	it("refuses a folder that holds no linked session", async () => {
		directory = mkdtempSync(join(tmpdir(), "auth-migration-"));
		const folder = join(directory, "typo");
		const databasePath = join(directory, "auth.db");

		const migrated = await migrateAuthFolder(folder, databasePath);

		expect(migrated._unsafeUnwrapErr()).toContain("no linked session");
		expect(existsSync(folder)).toBe(false);
		expect(existsSync(databasePath)).toBe(false);
	});
});
