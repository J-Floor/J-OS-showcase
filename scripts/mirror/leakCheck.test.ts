import { afterAll, describe, expect, test } from "bun:test";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
	checkLeaks,
	copyWorkingTree,
	GATE_FILE,
	GITLEAKS_MISSING_NOTICE,
	listWorkingTree,
} from "./leakCheck.ts";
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

describe("copyWorkingTree", () => {
	test("copies exactly those files", () => {
		const repository = makeRepository();
		const destination = temporary();
		copyWorkingTree(repository, destination);
		for (const path of ["src/a.ts", "untracked.ts", SPACED, NEWLINED])
			expect(existsSync(join(destination, path))).toBe(true);
		expect(existsSync(join(destination, ".env.local"))).toBe(false);
		expect(existsSync(join(destination, "dir-link"))).toBe(false);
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

function fakeGitleaks(exitCode: number) {
	const binary = join(temporary(), "gitleaks");
	writeFileSync(
		binary,
		`#!/bin/sh\necho "gitleaks ran"\nexit ${String(exitCode)}\n`
	);
	chmodSync(binary, 0o755);
	return binary;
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

	test("passes with a notice when gitleaks is absent", () => {
		const result = checkLeaks(gateRepository(passing), TIMEOUT_MS);
		expect(result.status).toBe("pass");
		if (result.status === "pass")
			expect(result.notices).toEqual([GITLEAKS_MISSING_NOTICE]);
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

	test("hands the gitleaks binary to the gate", () => {
		const bin = fakeGitleaks(0);
		const repository = gateRepository(
			`describe("real tree", () => { test("scan", () => { expect(process.env.GITLEAKS_BIN).toBe(${JSON.stringify(bin)}); }); });`
		);
		expect(checkLeaks(repository, TIMEOUT_MS, bin).status).toBe("pass");
		expect(checkLeaks(repository, TIMEOUT_MS).status).toBe("leak");
	});

	test.each<[number, ReturnType<typeof checkLeaks>["status"]]>([
		[0, "pass"],
		[1, "leak"],
		[2, "error"],
	])("gitleaks exiting %p is %p", (exitCode, status) => {
		const result = checkLeaks(
			gateRepository(passing),
			TIMEOUT_MS,
			fakeGitleaks(exitCode)
		);
		expect(result.status).toBe(status);
	});

	test("a gitleaks that cannot start is an error", () => {
		const result = checkLeaks(
			gateRepository(passing),
			TIMEOUT_MS,
			join(temporary(), "nope")
		);
		expect(result.status).toBe("error");
	});

	test.skipIf(process.getuid?.() === 0)(
		"a working tree that cannot be copied is an error, not a throw",
		() => {
			const repository = gateRepository(passing);
			write(repository, "locked.txt", "x\n");
			chmodSync(join(repository, "locked.txt"), 0o000);
			const result = checkLeaks(repository, TIMEOUT_MS, fakeGitleaks(0));
			chmodSync(join(repository, "locked.txt"), 0o600);
			expect(result.status).toBe("error");
			if (result.status === "error")
				expect(result.cause).toContain("EACCES");
		}
	);

	test("a gate that runs past the timeout is an error", () => {
		const repository = gateRepository(
			'describe("real tree", () => { test("scan", async () => { await Bun.sleep(5000); }, 10000); });'
		);
		const result = checkLeaks(repository, SHORT_TIMEOUT_MS);
		expect(result.status).toBe("error");
	});
});

describe("workflow gitleaks pins", () => {
	const REPO_ROOT = join(import.meta.dir, "..", "..");
	function pins(workflow: string) {
		const text = readFileSync(
			join(REPO_ROOT, ".github", "workflows", workflow),
			"utf8"
		);
		return ["GITLEAKS_VERSION", "GITLEAKS_SHA256"].map(
			(name) => new RegExp(`${name}: "([^"]+)"`).exec(text)?.[1]
		);
	}

	test("checks.yml installs the same gitleaks release as mirror.yml", () => {
		const mirror = pins("mirror.yml");
		expect(mirror.every((pin) => pin !== undefined)).toBe(true);
		expect(pins("checks.yml")).toEqual(mirror);
	});
});
