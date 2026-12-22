import { expect, test } from "bun:test";

import { run } from "./checkout.ts";

const LIMIT_MILLISECONDS = 500;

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
	expect(() => process.kill(pid, 0)).toThrow();
});

test("a command in time is not timed out", async () => {
	const outcome = await run("true", [], import.meta.dir, LIMIT_MILLISECONDS);
	expect(outcome).toMatchObject({ exitCode: 0, isTimedOut: false });
});
