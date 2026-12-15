import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import pinFile from "./pin.json";

const ROOT = resolve(import.meta.dir, "../../..");
const INSTALLED_TYPESCRIPT = join(ROOT, "node_modules/typescript/package.json");
const TAG = /^jos-v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)-\d+$/u;

describe("the pinned tsrs-lint tag", () => {
	test("is named after the upstream version it is built on", () => {
		expect(TAG.test(pinFile.tag)).toBe(true);
	});

	test("checks with a typescript no older than the one the repo installs", () => {
		const installed = JSON.parse(
			readFileSync(INSTALLED_TYPESCRIPT, "utf8")
		) as { version: string };

		expect(
			Bun.semver.order(pinFile.typescript, installed.version)
		).toBeGreaterThanOrEqual(0);
	});
});
