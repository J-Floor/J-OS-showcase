// @vitest-environment happy-dom
import { expect, test, vi } from "vitest";

import { consumeUpdateBoot, markUpdateBoot } from "./updateBoot.ts";

test("only the next launch resumes an update", () => {
	expect(consumeUpdateBoot()).toBe(false);
	markUpdateBoot();
	expect(sessionStorage.getItem("jf-update-boot")).toBe("1");
	expect(consumeUpdateBoot()).toBe(true);
	expect(consumeUpdateBoot()).toBe(false);
});

test("blocked storage preserves ordinary boot", () => {
	vi.stubGlobal("sessionStorage", undefined);
	try {
		markUpdateBoot();
		expect(consumeUpdateBoot()).toBe(false);
	} finally {
		vi.unstubAllGlobals();
	}
});
