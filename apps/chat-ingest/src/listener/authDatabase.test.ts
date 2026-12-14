import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { proto, useSqliteAuthState } from "@whiskeysockets/baileys";
import { afterEach, describe, expect, it } from "vitest";

import { openAuthDatabase } from "./authDatabase.ts";

let directory: string;
afterEach(() => {
	rmSync(directory, { recursive: true, force: true });
});

describe("openAuthDatabase", () => {
	it("rolls a failed transaction back", () => {
		directory = mkdtempSync(join(tmpdir(), "auth-db-"));
		const database = openAuthDatabase(join(directory, "auth.db"));
		database.exec("CREATE TABLE t (v TEXT)");
		const insert = database.prepare("INSERT INTO t (v) VALUES (?)");
		const failing = database.transaction((value: string) => {
			insert.run(value);
			throw new Error("stop");
		});
		expect(() => {
			failing.immediate("kept?");
		}).toThrow("stop");
		expect(database.prepare("SELECT count(*) AS n FROM t").get()).toEqual(
			expect.objectContaining({ n: 0 })
		);
		database.close();
	});

	it("rolls back and stays usable when COMMIT itself fails", () => {
		directory = mkdtempSync(join(tmpdir(), "auth-db-"));
		const database = openAuthDatabase(join(directory, "auth.db"));
		database.exec(
			"PRAGMA foreign_keys = ON; CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (p INTEGER REFERENCES p (id) DEFERRABLE INITIALLY DEFERRED)"
		);
		const orphan = database.transaction(() => {
			database.prepare("INSERT INTO c (p) VALUES (1)").run();
		});
		expect(() => {
			orphan.immediate();
		}).toThrow("FOREIGN KEY");
		const parent = database.transaction(() => {
			database.prepare("INSERT INTO p (id) VALUES (1)").run();
		});
		parent.immediate();
		expect(database.prepare("SELECT count(*) AS n FROM p").get()).toEqual(
			expect.objectContaining({ n: 1 })
		);
		database.close();
	});
});

describe("Baileys' SQLite store on openAuthDatabase", () => {
	it("keeps the creds and keys across a reopen", async () => {
		directory = mkdtempSync(join(tmpdir(), "auth-db-"));
		const databasePath = join(directory, "auth.db");
		const first = openAuthDatabase(databasePath);
		const written = await useSqliteAuthState({
			dbPath: databasePath,
			database: first,
		});
		written.state.creds.me = { id: "person@s.whatsapp.net" };
		await written.saveCreds();
		await written.state.keys.set({
			session: { "person.1": new Uint8Array([1, 2, 3]) },
			"app-state-sync-key": {
				"AAAAAB/c": proto.Message.AppStateSyncKeyData.fromObject({
					keyData: new Uint8Array([6]),
				}),
			},
		});
		first.close();

		const second = openAuthDatabase(databasePath);
		const read = await useSqliteAuthState({
			dbPath: databasePath,
			database: second,
		});
		expect(read.state.creds.me?.id).toBe("person@s.whatsapp.net");
		const sessions = await read.state.keys.get("session", ["person.1"]);
		expect(Buffer.from(sessions["person.1"] ?? [])).toEqual(
			Buffer.from([1, 2, 3])
		);
		const syncKeys = await read.state.keys.get("app-state-sync-key", [
			"AAAAAB/c",
		]);
		expect(Buffer.from(syncKeys["AAAAAB/c"]?.keyData ?? [])).toEqual(
			Buffer.from([6])
		);
		second.close();
	});
});
