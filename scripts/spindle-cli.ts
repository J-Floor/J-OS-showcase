/**
 * Builtins-only CLI launcher for the repo-pinned `spindle` binary.
 *
 * Resolves `SPINDLE_BIN`, a verified cached binary (+ plugins), or auto-installs
 * them on demand, then runs `spindle` with `process.argv.slice(2)`, inheriting
 * stdio and exiting with its exact exit code.
 */
import { spawnSync } from "node:child_process";

import {
	formatSetupBlockedReason,
	resolveSpindle,
	type ResolveSpindleOptions,
} from "./spindle-hook.ts";

export async function runSpindleCli(
	args: readonly string[],
	options: ResolveSpindleOptions = {}
): Promise<number> {
	const resolved = await resolveSpindle({ autoInstall: true, ...options });
	if (!resolved.ok) {
		process.stderr.write(`${formatSetupBlockedReason(resolved.reason)}\n`);
		return 1;
	}
	const spawned = spawnSync(resolved.binary, [...args], {
		stdio: "inherit",
	});
	if (spawned.error !== undefined) {
		process.stderr.write(
			`Failed to launch spindle (${resolved.binary}): ${spawned.error.message}\n`
		);
		return 1;
	}
	if (spawned.status === null) {
		process.stderr.write(
			`spindle terminated by signal ${spawned.signal ?? "unknown"}\n`
		);
		return 1;
	}
	return spawned.status;
}

if (import.meta.main) {
	const exitCode = await runSpindleCli(process.argv.slice(2));
	if (exitCode !== 0) {
		process.exit(exitCode);
	}
}
