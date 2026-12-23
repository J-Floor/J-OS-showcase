/**
 * The mirror gate over this checkout. `bun run leaks`, the agent guard's push
 * gate and CI run it by path. Its name keeps it out of `bun test scripts`:
 * it reads every file of the repository, so any edit would run it again.
 */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { scanWorkingTree } from "./test-helpers.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const TIMEOUT_MS = 60_000;

describe("real tree", () => {
	test(
		"the files that the mirror publishes pass the scan",
		async () => {
			expect(await scanWorkingTree(REPO_ROOT, "published")).toEqual([]);
		},
		TIMEOUT_MS
	);

	test(
		"the files that stay private hold no secret",
		async () => {
			expect(await scanWorkingTree(REPO_ROOT, "private")).toEqual([]);
		},
		TIMEOUT_MS
	);
});
