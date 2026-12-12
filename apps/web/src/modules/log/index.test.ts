// @vitest-environment happy-dom
import { expect, test } from "vitest";

import { defineAbilityFor } from "../../lib/ability.tsx";

import { logModule } from "./index.ts";

test("the Log module is board-only: a member cannot view it", () => {
	expect(logModule.subject).toBe("Log");
	expect(defineAbilityFor("board").can("view", logModule.subject)).toBe(true);
	expect(defineAbilityFor("core").can("view", logModule.subject)).toBe(false);
	expect(defineAbilityFor("member").can("view", logModule.subject)).toBe(
		false
	);
});
