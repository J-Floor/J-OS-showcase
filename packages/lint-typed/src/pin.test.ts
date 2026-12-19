import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { ROOT } from "./constants.ts";
import pinFile from "./pin.json";

const INSTALLED_TYPESCRIPT = join(ROOT, "node_modules/typescript/package.json");
const TAG = /^jos-v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)-\d+$/u;

describe("the pinned tsrs release", () => {
	test("is named after the upstream version it is built on", () => {
		expect(TAG.test(pinFile.tag)).toBe(true);
	});

	test("checks as the typescript the repo installs", () => {
		const installed = JSON.parse(
			readFileSync(INSTALLED_TYPESCRIPT, "utf8")
		) as { version: string };

		expect(pinFile.typescript).toBe(installed.version);
	});
});
