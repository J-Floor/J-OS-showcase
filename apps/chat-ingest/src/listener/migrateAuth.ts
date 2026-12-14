/* oxlint-disable eslint/no-console -- a one-time operator command; it prints counts, and warnings that name key types and ids, never key material */
import { describeConfigError, loadConfig } from "../config.ts";

import { migrateAuthFolder } from "./authMigration.ts";

const [folder] = process.argv.slice(2);
if (folder === undefined) {
	console.error("Usage: bun src/listener/migrateAuth.ts <old auth folder>");
	process.exit(1);
}
const loaded = loadConfig(process.env);
if (loaded.isErr()) {
	console.error(describeConfigError(loaded.error));
	process.exit(1);
}
const migrated = await migrateAuthFolder(folder, loaded.value.authDbPath);
if (migrated.isErr()) {
	console.error(migrated.error);
	process.exit(1);
}
const result = migrated.value;
console.log(`creds copied: ${String(result.creds.copied)}`);
console.log(`keys copied: ${JSON.stringify(result.counts)}`);
for (const warning of result.warnings) console.log(`warning: ${warning}`);
console.log(`verified: ${String(result.verified)}`);
if (!result.verified) process.exit(1);
