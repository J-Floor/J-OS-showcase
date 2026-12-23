import { expect, test } from "bun:test";

import { attempt } from "../result.ts";

import { run } from "./checkout.ts";

const LIMIT_MILLISECONDS = 500;
const TRIES = 50;
const TRY_MILLISECONDS = 20;

function isRunning(pid: number): boolean {
	return attempt(() => process.kill(pid, 0)).isOk();
}

test("a command over its time ends with everything it started", async () => {
	const outcome = await run(
		"sh",
		["-c", "sleep 60 & echo $!; wait"],
		import.meta.dir,
		LIMIT_MILLISECONDS
	);
	expect(outcome.isTimedOut).toBe(true);
	const pid = Number(outcome.stdout);
	expect(pid).toBeGreaterThan(0);
	// The system clears a killed process a moment later.
	for (let tries = 0; isRunning(pid) && tries < TRIES; tries += 1)
		await Bun.sleep(TRY_MILLISECONDS);
	expect(isRunning(pid)).toBe(false);
});

test("a command in time is not timed out", async () => {
	const outcome = await run("true", [], import.meta.dir, LIMIT_MILLISECONDS);
	expect(outcome).toMatchObject({ exitCode: 0, isTimedOut: false });
});
