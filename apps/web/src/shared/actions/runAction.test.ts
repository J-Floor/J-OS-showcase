// @vitest-environment happy-dom
import { expect, test } from "vitest";

import { isRunning, runAction } from "./runAction.ts";
import type { ActionDescriptor } from "./shortcuts.ts";

function action(
	run: ActionDescriptor<string>["run"]
): ActionDescriptor<string> {
	return { can: () => true, run } as unknown as ActionDescriptor<string>;
}

test("hands back the outcome and frees the target", async () => {
	const settled = action(() => Promise.resolve({ refused: false }));
	expect(await runAction(settled, "a")).toEqual({ refused: false });
	expect(isRunning(settled, "a")).toBe(false);
});

test("frees the target and passes the rejection on when the action rejects", async () => {
	const lost = new Error("write lost");
	const broken = action(() => Promise.reject(lost));
	await expect(runAction(broken, "a")).rejects.toBe(lost);
	expect(isRunning(broken, "a")).toBe(false);
});
