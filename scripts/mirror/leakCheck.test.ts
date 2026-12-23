import { afterAll, describe, expect, test } from "bun:test";
import {
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { checkLeaks, GATE_FILE, listWorkingTree } from "./leakCheck.ts";
import { git } from "./test-helpers.ts";

const TIMEOUT_MS = 60_000;
const SHORT_TIMEOUT_MS = 500;
const SPACED = "with space.ts";
const NEWLINED = "with\nnewline.ts";

const roots: string[] = [];
function temporary() {
	const directory = mkdtempSync(join(tmpdir(), "leak-check-test-"));
	roots.push(directory);
	return directory;
}
afterAll(() => {
	for (const directory of roots)
		rmSync(directory, { recursive: true, force: true });
});

function write(repository: string, path: string, text: string) {
	mkdirSync(dirname(join(repository, path)), { recursive: true });
	writeFileSync(join(repository, path), text);
}

function makeRepository() {
	const repository = temporary();
	git(repository, "init", "-q");
	write(repository, ".gitignore", ".env.local\n");
	write(repository, "src/a.ts", "export {};\n");
	write(repository, ".env.local", "SECRET=1\n");
	write(repository, "untracked.ts", "x\n");
	write(repository, SPACED, "x\n");
	write(repository, NEWLINED, "x\n");
	write(repository, "gone.ts", "x\n");
	mkdirSync(join(repository, "dir"));
	symlinkSync(join(repository, "dir"), join(repository, "dir-link"));
	git(repository, "add", ".gitignore", "src/a.ts", "gone.ts");
	rmSync(join(repository, "gone.ts"));
	return repository;
}

describe("listWorkingTree", () => {
	test("lists tracked and untracked-not-ignored files, skips ignored, deleted and directories", () => {
		const files = listWorkingTree(makeRepository());
		expect(files).toContain("src/a.ts");
		expect(files).toContain("untracked.ts");
		expect(files).toContain(SPACED);
		expect(files).toContain(NEWLINED);
		expect(files).not.toContain(".env.local");
		expect(files).not.toContain("gone.ts");
		expect(files).not.toContain("dir-link");
	});
});

function gateRepository(body: string) {
	const repository = temporary();
	git(repository, "init", "-q");
	write(
		repository,
		GATE_FILE,
		`import { describe, expect, test } from "bun:test";\n${body}\n`
	);
	return repository;
}

describe("checkLeaks", () => {
	const passing =
		'describe("real tree", () => { test("scan", () => { expect([]).toEqual([]); }); });';

	test("is missing when the checkout has no gate", () => {
		expect(checkLeaks(temporary(), TIMEOUT_MS)).toEqual({
			status: "missing",
		});
	});

	test("a gate without the real-tree file is an error, not missing", () => {
		const repository = temporary();
		write(repository, "scripts/mirror/gate.ts", "export {};\n");
		const result = checkLeaks(repository, TIMEOUT_MS);
		expect(result.status).toBe("error");
		if (result.status === "error")
			expect(result.cause).toContain("merge main");
	});

	test("passes when the real-tree suite passes", () => {
		const result = checkLeaks(gateRepository(passing), TIMEOUT_MS);
		expect(result.status).toBe("pass");
	});

	test("a failed assertion in the real-tree suite is a leak", () => {
		const repository = gateRepository(
			'describe("real tree", () => { test("scan", () => { expect([1]).toEqual([]); }); });'
		);
		expect(checkLeaks(repository, TIMEOUT_MS).status).toBe("leak");
	});

	test("a throw in the real-tree suite is an error, not a leak", () => {
		const repository = gateRepository(
			'describe("real tree", () => { test("scan", () => { throw new Error("git ls-files failed"); }); });'
		);
		const result = checkLeaks(repository, TIMEOUT_MS);
		expect(result.status).toBe("error");
		if (result.status === "error")
			expect(result.cause).toContain("git ls-files failed");
	});

	test("a gate without the real-tree suite is an error", () => {
		const repository = gateRepository(
			'describe("renamed", () => { test("scan", () => {}); });'
		);
		const result = checkLeaks(repository, TIMEOUT_MS);
		expect(result.status).toBe("error");
		if (result.status === "error")
			expect(result.cause).toContain("matched 0 tests");
	});

	test("an import error is an error", () => {
		const repository = gateRepository(
			'import "./does-not-exist";\n' + passing
		);
		expect(checkLeaks(repository, TIMEOUT_MS).status).toBe("error");
	});

	test("a gate that runs past the timeout is an error", () => {
		const repository = gateRepository(
			'describe("real tree", () => { test("scan", async () => { await Bun.sleep(5000); }, 10000); });'
		);
		const result = checkLeaks(repository, SHORT_TIMEOUT_MS);
		expect(result.status).toBe("error");
	});
});
