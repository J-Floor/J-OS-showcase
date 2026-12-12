// @vitest-environment happy-dom
import { expect, test } from "vitest";

import { someoneIn } from "../../lib/ability.tsx";

import { logModule } from "./index.ts";

test("the Log module is board-only: a member cannot view it", () => {
	expect(logModule.subject).toBe("Log");
	expect(someoneIn("board").can("view").the(logModule.subject)).toBe(true);
	expect(someoneIn("core").can("view").the(logModule.subject)).toBe(false);
	expect(someoneIn("member").can("view").the(logModule.subject)).toBe(false);
});
