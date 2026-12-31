import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { isExcludedPath, snapshot } from "./snapshot.ts";
import { commitAll, git } from "./test-helpers.ts";

let root: string;
let repositoryDirectory: string;
let outDirectory: string;

function takeSnapshot(reference: string) {
	return snapshot({
		repoDir: repositoryDirectory,
		ref: reference,
		outDir: outDirectory,
	});
}

/** The paths a snapshot of HEAD removed; a failed snapshot fails the test. */
async function removedPaths(): Promise<string[]> {
	const result = await takeSnapshot("HEAD");
	return result._unsafeUnwrap().removed;
}

const BINARY = Buffer.from([
	0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x00, 0x01,
]);

const KEPT: Record<string, Buffer | string> = {
	"docs/README.md": "plain text\n",
	"apps/web/docs/other.md": "other\n",
	"apps/web/AGENTS.md": "kept\n",
	".github/workflows/checks.yml": "on: push\n",
	"apps/web/logo.png": BINARY,
	"src/index.ts": "export {};\n",
	"apps/web/docs/DEPLOYMENT.md": "nested, kept\n",
	"apps/web/.spindle.toml": "nested, kept\n",
	"apps/web/docs/spindle/tasks/001.md": "nested, kept\n",
};

const REMOVED: Record<string, string> = {
	"docs/superpowers/specs/a.md": "spec\n",
	"apps/web/docs/superpowers/plans/b.md": "plan\n",
	"packages/x/Docs/SuperPowers/c.md": "case variant\n",
	"docs/DEPLOYMENT.md": "runbook\n",
	".spindle.toml": 'merge = "by-type"\n',
	"docs/spindle/tasks/001.md": "task\n",
	"AGENTS.md": "agents\n",
	".agents/skills/x/SKILL.md": "skill\n",
	".claude/settings.json": "{}\n",
	".claude/skills/x/SKILL.md": "skill\n",
	".codex/config.toml": "x\n",
	"scripts/agent-guard.ts": "guard\n",
	"scripts/agent-guard.test.ts": "guard test\n",
	".github/dependabot.yml": "version: 2\n",
	"scripts/caddy-apply.test.ts": "caddy test\n",
	".github/workflows/deploy-caddy.yml": "name: caddy\n",
};

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "mirror-snapshot-"));
	repositoryDirectory = join(root, "repo");
	outDirectory = join(root, "out");
	mkdirSync(repositoryDirectory, { recursive: true });
	git(repositoryDirectory, "init", "-q", "-b", "main");
	commitAll(repositoryDirectory, { ...KEPT, ...REMOVED });
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

describe("snapshot", () => {
	test("removes every docs/superpowers directory, any case, and the excluded paths, sorted", async () => {
		const removed = await removedPaths();
		expect(removed).toEqual([
			".agents",
			".claude",
			".codex",
			".github/dependabot.yml",
			".github/workflows/deploy-caddy.yml",
			".spindle.toml",
			"AGENTS.md",
			"apps/web/docs/superpowers",
			"docs/DEPLOYMENT.md",
			"docs/spindle",
			"docs/superpowers",
			"packages/x/Docs/SuperPowers",
			"scripts/agent-guard.test.ts",
			"scripts/agent-guard.ts",
			"scripts/caddy-apply.test.ts",
		]);
		expect(existsSync(join(outDirectory, ".claude"))).toBe(false);
		expect(existsSync(join(outDirectory, "apps/web/AGENTS.md"))).toBe(true);
		expect(
			existsSync(join(outDirectory, ".github/workflows/checks.yml"))
		).toBe(true);
		expect(existsSync(join(outDirectory, "docs/DEPLOYMENT.md"))).toBe(
			false
		);
		expect(existsSync(join(outDirectory, "docs/spindle"))).toBe(false);
		expect(existsSync(join(outDirectory, "packages/x/Docs"))).toBe(true);
		expect(existsSync(join(outDirectory, "docs/superpowers"))).toBe(false);
		expect(
			existsSync(join(outDirectory, "apps/web/docs/superpowers"))
		).toBe(false);
	});

	test("keeps every other file byte-identical, binary included", async () => {
		await removedPaths();
		for (const [path, content] of Object.entries(KEPT)) {
			const actual = readFileSync(join(outDirectory, path));
			expect(actual.equals(Buffer.from(content))).toBe(true);
		}
	});

	test("accepts an existing empty outDir", async () => {
		mkdirSync(outDirectory);
		const removed = await removedPaths();
		expect(removed).toHaveLength(15);
	});

	test("a tree without the excluded paths still snapshots", async () => {
		git(repositoryDirectory, "rm", "-q", "docs/DEPLOYMENT.md");
		git(repositoryDirectory, "commit", "-q", "-m", "drop runbook");
		const removed = await removedPaths();
		expect(removed).not.toContain("docs/DEPLOYMENT.md");
	});

	test("isExcludedPath covers design docs and the excluded paths only", () => {
		expect(isExcludedPath("docs/DEPLOYMENT.md")).toBe(true);
		expect(isExcludedPath(".spindle.toml")).toBe(true);
		expect(isExcludedPath("apps/web/.spindle.toml")).toBe(false);
		expect(isExcludedPath("docs/spindle/tasks/001.md")).toBe(true);
		expect(isExcludedPath("docs/spindle-other/a.md")).toBe(false);
		expect(isExcludedPath("docs/superpowers/specs/a.md")).toBe(true);
		expect(isExcludedPath("apps/web/docs/DEPLOYMENT.md")).toBe(false);
		expect(isExcludedPath("apps/web/docs/spindle/tasks/001.md")).toBe(
			false
		);
		expect(isExcludedPath("docs/README.md")).toBe(false);
		expect(isExcludedPath(".claude/skills/x/SKILL.md")).toBe(true);
		expect(isExcludedPath("AGENTS.md")).toBe(true);
		expect(isExcludedPath("apps/web/AGENTS.md")).toBe(false);
		expect(isExcludedPath(".claudex/a")).toBe(false);
		expect(isExcludedPath(".agents/skills/x/SKILL.md")).toBe(true);
		expect(isExcludedPath(".github/dependabot.yml")).toBe(true);
		expect(isExcludedPath("infra/tofu/server.tf")).toBe(true);
		expect(isExcludedPath("infrastructure/a")).toBe(false);
	});

	test("fails on a bad ref", async () => {
		const result = await takeSnapshot("no-such-ref");
		expect(result.isErr()).toBe(true);
	});

	test("fails on a non-empty outDirectory and leaves it untouched", async () => {
		mkdirSync(outDirectory);
		writeFileSync(join(outDirectory, "stale.txt"), "stale");
		const result = await takeSnapshot("HEAD");
		expect(result.isErr()).toBe(true);
		expect(readFileSync(join(outDirectory, "stale.txt"), "utf8")).toBe(
			"stale"
		);
	});
});
