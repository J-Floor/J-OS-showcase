import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { repositoryStateOf } from "./repositoryState.ts";
import { temporaryDirectory, writeRepository } from "./testRepository.ts";

/** Runs git with a test identity, without signing: the machine signs every commit. */
function git(cwd: string, args: string[]) {
	const gitBinary = Bun.which("git") ?? "/usr/bin/git";
	return spawnSync(
		gitBinary,
		[
			"-C",
			cwd,
			"-c",
			"user.name=test",
			"-c",
			"user.email=test@example.com",
			"-c",
			"commit.gpgsign=false",
			...args,
		],
		{ encoding: "utf8" }
	);
}

function gitRepository(files: Record<string, string>): string {
	const root = writeRepository(files, "jos-repo-state-");
	expect(git(root, ["init", "-q"]).status).toBe(0);
	expect(git(root, ["add", "-A"]).status).toBe(0);
	expect(git(root, ["commit", "-q", "-m", "init"]).status).toBe(0);
	return root;
}

function digestOf(root: string): string {
	const state = repositoryStateOf(root);
	if (state === undefined) throw new Error("no repository state");
	return state.digest;
}

const FILES = {
	".gitignore": "*.log\n",
	"a.txt": "one\n",
	"b.txt": "other\n",
};

describe("the digest of a checkout", () => {
	test("the same content unstaged, staged and committed gives the same digest", () => {
		const root = gitRepository(FILES);
		const committed = digestOf(root);
		writeFileSync(path.join(root, "a.txt"), "two\n");
		const unstaged = digestOf(root);
		expect(git(root, ["add", "a.txt"]).status).toBe(0);
		const staged = digestOf(root);
		expect(git(root, ["commit", "-q", "-m", "edit"]).status).toBe(0);
		const edited = digestOf(root);
		expect(unstaged).not.toBe(committed);
		expect(staged).toBe(unstaged);
		expect(edited).toBe(unstaged);
	});

	test("a new file counts by its content, and staging it changes the digest", () => {
		const root = gitRepository(FILES);
		writeFileSync(path.join(root, "c.txt"), "new\n");
		const untracked = digestOf(root);
		writeFileSync(path.join(root, "c.txt"), "newer\n");
		expect(digestOf(root)).not.toBe(untracked);
		writeFileSync(path.join(root, "c.txt"), "new\n");
		expect(digestOf(root)).toBe(untracked);
		expect(git(root, ["add", "c.txt"]).status).toBe(0);
		expect(digestOf(root)).not.toBe(untracked);
	});

	test("an edit to a tracked file changes the digest, and putting it back restores it", () => {
		const root = gitRepository(FILES);
		const before = digestOf(root);
		writeFileSync(path.join(root, "b.txt"), "changed\n");
		expect(digestOf(root)).not.toBe(before);
		writeFileSync(path.join(root, "b.txt"), "other\n");
		expect(digestOf(root)).toBe(before);
	});

	test("a deleted tracked file changes the digest, and restoring it restores the digest", () => {
		const root = gitRepository(FILES);
		const before = digestOf(root);
		rmSync(path.join(root, "b.txt"));
		expect(digestOf(root)).not.toBe(before);
		writeFileSync(path.join(root, "b.txt"), "other\n");
		expect(digestOf(root)).toBe(before);
	});

	test("a change of the mode of a tracked file changes the digest", () => {
		const root = gitRepository(FILES);
		const before = digestOf(root);
		chmodSync(path.join(root, "a.txt"), 0o755);
		expect(digestOf(root)).not.toBe(before);
		chmodSync(path.join(root, "a.txt"), 0o644);
		expect(digestOf(root)).toBe(before);
	});

	test("an ignored file does not count", () => {
		const root = gitRepository(FILES);
		const before = digestOf(root);
		writeFileSync(path.join(root, "debug.log"), "noise\n");
		expect(digestOf(root)).toBe(before);
	});

	test("a symbolic link counts by its target text, and a changed link is seen unstaged", () => {
		const root = gitRepository(FILES);
		symlinkSync("a.txt", path.join(root, "link.txt"));
		expect(git(root, ["add", "link.txt"]).status).toBe(0);
		expect(git(root, ["commit", "-q", "-m", "link"]).status).toBe(0);
		const committed = digestOf(root);
		rmSync(path.join(root, "link.txt"));
		symlinkSync("b.txt", path.join(root, "link.txt"));
		expect(digestOf(root)).not.toBe(committed);
		rmSync(path.join(root, "link.txt"));
		symlinkSync("a.txt", path.join(root, "link.txt"));
		expect(digestOf(root)).toBe(committed);
	});

	test("the files it covers are listed in order: tracked and untracked, never ignored", () => {
		const root = gitRepository(FILES);
		writeFileSync(path.join(root, "c.txt"), "new\n");
		writeFileSync(path.join(root, "debug.log"), "noise\n");
		expect(repositoryStateOf(root)?.files).toEqual([
			".gitignore",
			"a.txt",
			"b.txt",
			"c.txt",
		]);
	});

	test("a merge conflict gives no state", () => {
		const root = gitRepository(FILES);
		expect(git(root, ["checkout", "-q", "-b", "side"]).status).toBe(0);
		writeFileSync(path.join(root, "a.txt"), "side\n");
		expect(git(root, ["commit", "-q", "-am", "side"]).status).toBe(0);
		expect(git(root, ["checkout", "-q", "-"]).status).toBe(0);
		writeFileSync(path.join(root, "a.txt"), "main\n");
		expect(git(root, ["commit", "-q", "-am", "main"]).status).toBe(0);
		expect(git(root, ["merge", "-q", "side"]).status).not.toBe(0);
		expect(repositoryStateOf(root)).toBeUndefined();
	});

	test("a directory that is not a git repository gives no state", () => {
		const root = temporaryDirectory("jos-repo-state-none-");
		writeFileSync(path.join(root, "a.txt"), "one\n");
		expect(repositoryStateOf(root)).toBeUndefined();
	});
});
