/**
 * The mirror gate over this checkout. `bun run leaks`, the agent guard's push
 * gate and CI run it by path. Its name keeps it out of `bun test scripts`:
 * it reads every file of the repository, so any edit would run it again.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { okAsync } from "neverthrow";

import { runGitleaks } from "./gate.ts";
import { scanWorkingTree } from "./test-helpers.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const GITLEAKS = process.env.GITLEAKS_BIN;
const TIMEOUT_MS = 60_000;

const scratch = mkdtempSync(join(tmpdir(), "mirror-real-tree-"));
afterAll(() => {
	rmSync(scratch, { recursive: true, force: true });
});

describe("real tree", () => {
	test(
		"the working tree minus design docs passes the scan",
		async () => {
			const findings = await scanWorkingTree({
				repository: REPO_ROOT,
				scratch,
				gitleaks: GITLEAKS ? runGitleaks(GITLEAKS) : () => okAsync([]),
			});
			expect(findings).toEqual([]);
		},
		TIMEOUT_MS
	);
});
