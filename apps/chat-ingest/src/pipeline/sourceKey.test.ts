import { describe, expect, it } from "vitest";

import { sourceKey } from "./sourceKey.ts";

describe("sourceKey", () => {
	it("sorts the ids so the key does not depend on order", () => {
		expect(sourceKey("event", ["b", "a"])).toBe("event:a,b");
	});

	it("keeps the kind as the prefix", () => {
		expect(sourceKey("opinion", ["msg-1"])).toBe("opinion:msg-1");
	});

	it("does not reorder the caller's array", () => {
		const ids = ["b", "a"];
		sourceKey("congrats", ids);
		expect(ids).toEqual(["b", "a"]);
	});
});
