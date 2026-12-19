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

	it("prints the rest exactly as JSON.stringify does", () => {
		const manifest =
			'{"name":"A\\u2028\\u0001","2":1.0,"theme_color":"#fff","1":1e21,"icons":[{"sizes":"64x64","n":-0,"s":0.0000001}],"a":1,"a":2}';
		const expected = JSON.parse(manifest) as Record<string, unknown>;
		delete expected["theme_color"];
		expect(withoutThemeColor(manifest)._unsafeUnwrap()).toBe(
			JSON.stringify(expected)
		);
	});

	it("rejects text that is not a JSON object", () => {
		expect(withoutThemeColor("[1]")._unsafeUnwrapErr()).toBe("NotAnObject");
		expect(withoutThemeColor("{")._unsafeUnwrapErr()).toBe("InvalidJson");
	});
});
