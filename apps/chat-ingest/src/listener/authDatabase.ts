import { DatabaseSync, type StatementSync } from "node:sqlite";

import { Result } from "neverthrow";

type Transaction<Args extends unknown[]> = ((...args: Args) => void) & {
	immediate: (...args: Args) => void;
};

/**
 * The better-sqlite3 calls Baileys' useSqliteAuthState makes, served by
 * node:sqlite: Bun cannot load better-sqlite3 (oven-sh/bun#4290), and the
 * message store already uses node:sqlite.
 */
export type AuthDatabase = {
	pragma: (statement: string) => void;
	exec: (sql: string) => void;
	prepare: (sql: string) => StatementSync;
	transaction: <Args extends unknown[]>(
		run: (...args: Args) => void
	) => Transaction<Args>;
	close: () => void;
};

/** better-sqlite3's default: wait this long for a lock instead of failing at once. */
const BUSY_TIMEOUT_MS = 5000;

export function openAuthDatabase(path: string): AuthDatabase {
	const database = new DatabaseSync(path, { timeout: BUSY_TIMEOUT_MS });
	function inTransaction<Args extends unknown[]>(
		begin: string,
		run: (...args: Args) => void,
		args: Args
	): void {
		database.exec(begin);
		const committed = Result.fromThrowable(
			() => {
				run(...args);
				database.exec("COMMIT");
			},
			(error) => error
		)();
		if (committed.isOk()) return;
		// SQLite may have rolled back by itself (a failed COMMIT on a full disk, say).
		if (database.isTransaction) database.exec("ROLLBACK");
		// tsgolint-disable-next-line no-throw -- better-sqlite3's contract, which Baileys relies on: a failed transaction rethrows its error
		throw committed.error;
	}
	function transaction<Args extends unknown[]>(
		run: (...args: Args) => void
	): Transaction<Args> {
		return Object.assign(
			(...args: Args) => {
				inTransaction("BEGIN", run, args);
			},
			{
				immediate: (...args: Args) => {
					inTransaction("BEGIN IMMEDIATE", run, args);
				},
			}
		);
	}
	return {
		pragma: (statement) => {
			database.exec(`PRAGMA ${statement}`);
		},
		exec: (sql) => {
			database.exec(sql);
		},
		prepare: (sql) => database.prepare(sql),
		transaction,
		close: () => {
			database.close();
		},
	};
}
