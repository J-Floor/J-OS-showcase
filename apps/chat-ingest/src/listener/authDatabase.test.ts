import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
