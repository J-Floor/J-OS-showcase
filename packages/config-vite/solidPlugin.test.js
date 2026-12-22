import { describe, expect, test } from "bun:test";

import { solidPlugin } from "./index.js";

describe("solidPlugin", () => {
	test("adds the pinned native compilers to the key of Vitest's file cache", () => {
		const generators = [];
		for (const plugin of solidPlugin("test")) {
			if (plugin.name !== "jos-native-tools-cache-key") continue;
			plugin.configureVitest({
				defineCacheKeyGenerator: (generator) =>
					generators.push(generator),
			});
		}
		expect(generators.map((generator) => generator())).toEqual([
			expect.stringMatching(/^jos-native-tools:[0-9a-f]{64}$/),
		]);
	});
});
