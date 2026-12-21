import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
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

import type { Result } from "neverthrow";

import type { LegacyItem } from "../../apps/web/convex/legacy/registry.ts";

import { type RetireResult, retire } from "./retire.ts";

const TODAY = "2026-12-12";
const REAL_MIN_BUILD = join(
	import.meta.dir,
	"../../apps/web/convex/legacy/minBuild.ts"
);
const MIN_BUILD_PATH = "apps/web/convex/legacy/minBuild.ts";
const REGISTRY_PATH = "apps/web/convex/legacy/registry.ts";
const APP_PATH = "apps/web/convex/app.ts";
const WHOLE = "apps/web/convex/legacy/whole.ts";
const TOP_LEVEL = "apps/web/convex/oldEvents.ts";
const WHOLE_TEST = "apps/web/convex/legacy/whole.test.ts";
const CONVEX_API_PATH = "apps/web/convex/_generated/api.d.ts";
const UNTRACKED = "0000-01-01T00:00Z";

// Mirrors the header of the real registry.ts: the builds.ts import is the
// only import, and UNTRACKED_ONLY is used by the item exits.
const REGISTRY_HEADER =
	'import { UNTRACKED_ONLY } from "../lib/builds.ts";\n\n';

function entry(name: string, exit: string, files: string[] = []): string {
	const list = files.map((file) => `"${file}"`).join(", ");
	return `\t{\n\t\tname: "${name}",\n\t\twhat: "${name}.",\n\t\tsince: "2026-11-14",\n\t\texit: ${exit},\n\t\tfiles: [${list}],\n\t},\n`;
}

function registryText(entries: string[]): string {
	return `${REGISTRY_HEADER}export const LEGACY: LegacyItem[] = [\n${entries.join("")}];\n`;
}

function item(
	name: string,
	exit: LegacyItem["exit"],
	files: string[] = []
): LegacyItem {
	return { name, what: `${name}.`, since: "2026-11-14", exit, files };
}

function moduleAlias(path: string): string {
	return path.replaceAll("/", "_");
}

/** A generated Convex API that lists `modules`, given as [path, key]. */
function convexApiText(modules: [path: string, key: string][]): string {
	const imports = modules.map(
		([path]) =>
			`import type * as ${moduleAlias(path)} from "../${path}.js";\n`
	);
	const entries = modules.map(
		([path, key]) => `  ${key}: typeof ${moduleAlias(path)};\n`
	);
	return `${imports.join("")}\ndeclare const fullApi: ApiFromModules<{\n${entries.join("")}}>;\n`;
}

const DATE_EXIT = '{ kind: "date", after: "2026-12-31" }';
const UNTRACKED_EXIT = '{ kind: "builds", before: UNTRACKED_ONLY }';
const LITERAL_EXIT = '{ kind: "builds", before: "2026-11-20T00:00Z" }';

let root: string;

function write(path: string, content: string) {
	const full = join(root, path);
	mkdirSync(dirname(full), { recursive: true });
	writeFileSync(full, content);
}

function read(path: string): string {
	return readFileSync(join(root, path), "utf8");
}

function git(args: string[]) {
	// oxlint-disable-next-line no-os-command-from-path -- git is the developer's own tool, as every package script uses
	execFileSync("git", args, { cwd: root });
}

function commit() {
	git(["add", "-A"]);
	git([
		"-c",
		"user.name=Test",
		"-c",
		"user.email=test@example.com",
		"commit",
		"-q",
		"-m",
		"fixture",
	]);
}

/** The value of an `Ok` retire result; an `Err` fails the test. */
function okOf(outcome: Result<RetireResult, string>): RetireResult {
	expect(outcome.isOk()).toBe(true);
	return outcome._unsafeUnwrap();
}

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "retire-test-"));
	git(["init", "-q"]);
	write(
		REGISTRY_PATH,
		registryText([
			entry("keep-me", DATE_EXIT),
			entry("old-builds", LITERAL_EXIT, [WHOLE]),
		])
	);
	// The real minBuild.ts, so the header under test is the one retire edits.
	write(MIN_BUILD_PATH, readFileSync(REAL_MIN_BUILD, "utf8"));
	write(WHOLE, "export const whole = 1;\n");
	write(
		CONVEX_API_PATH,
		convexApiText([
			["app", "app"],
			["legacy/whole", '"legacy/whole"'],
			["legacy/wholeOther", '"legacy/wholeOther"'],
			["oldEvents", "oldEvents"],
		])
	);
	write(
		APP_PATH,
		"export const a = 1;\n// legacy:start old-builds\nconst b = 2;\n// legacy:replace const b = 3;\n// legacy:end old-builds\nexport const c = b;\n"
	);
	// The repo tracks a symlink to a directory (.agents/skills).
	symlinkSync("apps", join(root, "linked"));
	commit();
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

describe("retire", () => {
	test("removes the code of a builds item; the real minBuild takes a literal and drops its import", () => {
		const old = {
			...item(
				"old-builds",
				{ kind: "builds", before: "2026-11-20T00:00Z" },
				[WHOLE]
			),
			dataStep: "Remove the field in prod.",
		};
		const keep = item("keep-me", { kind: "date", after: "2026-12-31" });
		const result = okOf(retire(root, "old-builds", TODAY, [keep, old]));

		expect(result.removedFiles).toEqual([WHOLE]);
		expect(existsSync(join(root, WHOLE))).toBe(false);

		const app = read(APP_PATH);
		expect(app).toContain("const b = 3;");
		expect(app).not.toContain("legacy:");

		const registry = read(REGISTRY_PATH);
		expect(registry).not.toContain('name: "old-builds"');
		expect(registry).toContain('name: "keep-me"');
		// Nothing left uses UNTRACKED_ONLY, so its import goes too.
		expect(registry).not.toContain("import");
		expect(() =>
			new Bun.Transpiler({ loader: "ts" }).transformSync(registry)
		).not.toThrow();

		const minBuild = read(MIN_BUILD_PATH);
		expect(minBuild).toContain(
			'export const MIN_BUILD = "2026-11-20T00:00Z";'
		);
		expect(minBuild).not.toContain("import");
		expect(result.minBuild).toBe("2026-11-20T00:00Z");
		expect(result.editedFiles).toEqual([
			APP_PATH,
			REGISTRY_PATH,
			MIN_BUILD_PATH,
			CONVEX_API_PATH,
		]);

		const plan = read(
			`docs/superpowers/plans/${TODAY}-retire-old-builds.md`
		);
		expect(plan).toContain("# Retire legacy item `old-builds`");
		expect(plan).toContain(`- Removed files: ${WHOLE}.`);
		expect(plan).toContain(
			"## Before merging\n\nRemove the field in prod."
		);
		expect(result.planPath).toBe(
			join(root, `docs/superpowers/plans/${TODAY}-retire-old-builds.md`)
		);
	});

	test("drops only the deleted modules from the generated Convex API", () => {
		write(TOP_LEVEL, "export const old = 1;\n");
		write(WHOLE_TEST, "export {};\n");
		commit();
		const old = item("old-builds", { kind: "builds", before: UNTRACKED }, [
			WHOLE,
			WHOLE_TEST,
			TOP_LEVEL,
		]);
		okOf(retire(root, "old-builds", TODAY, [old]));

		expect(read(CONVEX_API_PATH)).toBe(
			convexApiText([
				["app", "app"],
				["legacy/wholeOther", '"legacy/wholeOther"'],
			])
		);
	});

	test("drops the builds.ts import from the registry when the removed item was its only user", () => {
		const old = item("old-builds", { kind: "builds", before: UNTRACKED });
		const keep = item("keep-me", { kind: "date", after: "2026-12-31" });
		write(
			REGISTRY_PATH,
			registryText([
				entry("keep-me", DATE_EXIT),
				entry("old-builds", UNTRACKED_EXIT),
			])
		);
		commit();
		okOf(retire(root, "old-builds", TODAY, [keep, old]));

		const registry = read(REGISTRY_PATH);
		expect(registry).not.toContain("UNTRACKED_ONLY");
		expect(registry).not.toContain("import");
		expect(registry).toContain('name: "keep-me"');
	});

	test("keeps the builds.ts import in the registry while another item still uses it", () => {
		const old = item("old-builds", { kind: "builds", before: UNTRACKED });
		const other = item("other-builds", {
			kind: "builds",
			before: UNTRACKED,
		});
		write(
			REGISTRY_PATH,
			registryText([
				entry("old-builds", UNTRACKED_EXIT),
				entry("other-builds", UNTRACKED_EXIT),
			])
		);
		commit();
		okOf(retire(root, "old-builds", TODAY, [old, other]));

		const registry = read(REGISTRY_PATH);
		expect(
			registry.startsWith(
				'import { UNTRACKED_ONLY } from "../lib/builds.ts";\n'
			)
		).toBe(true);
		expect(registry).toContain('name: "other-builds"');
		expect(registry).not.toContain('name: "old-builds"');
	});

	test("an untracked cutoff keeps MIN_BUILD as the UNTRACKED_ONLY name and its import", () => {
		const old = item("old-builds", { kind: "builds", before: UNTRACKED });
		const before = read(MIN_BUILD_PATH);
		const result = okOf(retire(root, "old-builds", TODAY, [old]));

		expect(result.minBuild).toBe(UNTRACKED);
		expect(read(MIN_BUILD_PATH)).toBe(before);
		expect(result.editedFiles).not.toContain(MIN_BUILD_PATH);
	});

	test("adds the builds.ts import when MIN_BUILD is written as the untracked name without one", () => {
		write(MIN_BUILD_PATH, "export const MIN_BUILD = UNTRACKED_ONLY;\n");
		commit();
		const old = item("old-builds", { kind: "builds", before: UNTRACKED });
		okOf(retire(root, "old-builds", TODAY, [old]));

		expect(read(MIN_BUILD_PATH)).toBe(
			'import { UNTRACKED_ONLY } from "../lib/builds.ts";\n\nexport const MIN_BUILD = UNTRACKED_ONLY;\n'
		);
	});

	test("an unknown name is an Err and changes nothing", () => {
		const outcome = retire(root, "nope", TODAY);
		expect(outcome.isErr()).toBe(true);
		if (outcome.isErr()) expect(outcome.error).toMatch(/nope/);
		expect(existsSync(join(root, WHOLE))).toBe(true);
	});
});
