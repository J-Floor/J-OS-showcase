// @vitest-environment node
import { describe, expect, it } from "vitest";

import { withoutThemeColor } from "./manifestThemeColor.ts";

describe("withoutThemeColor", () => {
	it("drops theme_color and keeps every other key", () => {
		const manifest = JSON.stringify({
			name: "App",
			theme_color: "#42b883",
			background_color: "#ffffff",
		});
		expect(JSON.parse(withoutThemeColor(manifest)._unsafeUnwrap())).toEqual(
			{
				name: "App",
				background_color: "#ffffff",
			}
		);
	});

	it("rejects text that is not a JSON object", () => {
		expect(withoutThemeColor("[1]")._unsafeUnwrapErr()).toBe("NotAnObject");
		expect(withoutThemeColor("{")._unsafeUnwrapErr()).toBe("InvalidJson");
	});
});
