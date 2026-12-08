import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import pinFile from "./pin.json";

const ROOT = resolve(import.meta.dir, "../../..");
const INSTALLED_TYPESCRIPT = join(ROOT, "node_modules/typescript/package.json");
const TAG = /^jos-v(\d+\.\d+\.\d+)-\d+$/u;

describe("the pinned tsgolint tag", () => {
	test("is named after the upstream version it is built on", () => {
		expect(TAG.test(pinFile.tag)).toBe(true);
	});

	test("is built on the typescript the repo installs", () => {
		const installed = JSON.parse(
			readFileSync(INSTALLED_TYPESCRIPT, "utf8")
		) as { version: string };

		expect(pinFile.typescript).toBe(installed.version);
	});
});
