// @vitest-environment node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { CUTOFF_PATTERN, UNTRACKED_ONLY } from "../lib/builds.ts";

import {
	findBlocks,
	isMarkerCandidate,
	MARKED_ROOTS,
	type Block,
} from "./markers.ts";
import { LEGACY } from "./registry.ts";

const ROOT = new URL("../../../../", import.meta.url);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

type Found = { file: string; blocks: Block[] };

/** Every block in the tracked web and package sources, or the first error. */
function scan(): { found: Found[]; errors: string[] } {
	// tsgolint-disable-next-line no-os-command-from-path -- git is the developer's own tool, as every package script uses
	const files = execFileSync("git", ["ls-files", ...MARKED_ROOTS], {
		cwd: ROOT,
		encoding: "utf8",
	})
		.split("\n")
		.filter((file) => isMarkerCandidate(file));
	const found: Found[] = [];
	const errors: string[] = [];
	for (const file of files) {
		const text = readFileSync(new URL(file, ROOT), "utf8");
		if (!text.includes("legacy:")) continue;
		const result = findBlocks(text.split("\n"));
		if (result.isErr())
			errors.push(`${file}:${result.error.line} ${result.error.message}`);
		else found.push({ file, blocks: result.value });
	}
	return { found, errors };
}

const { found, errors } = scan();
const blockNames = found.flatMap(({ blocks }) =>
	blocks.map((block) => block.name)
);

describe("legacy registry", () => {
	it("parses every marker in the tracked sources", () => {
		expect(errors).toEqual([]);
	});

	it("names every block after an item in LEGACY", () => {
		const known = new Set(LEGACY.map((item) => item.name));
		expect(blockNames.filter((name) => !known.has(name))).toEqual([]);
	});

	it("gives every item a block or a file to delete", () => {
		for (const item of LEGACY)
			expect(
				item.files.length > 0 || blockNames.includes(item.name),
				item.name
			).toBe(true);
	});

	it("names only files that exist", () => {
		const missing = LEGACY.flatMap((item) => item.files).filter(
			(file) => !existsSync(new URL(file, ROOT))
		);
		expect(missing).toEqual([]);
	});

	it("has well-formed items", () => {
		for (const item of LEGACY) {
			expect(item.since, item.name).toMatch(DATE);
			if (item.exit.kind === "builds")
				expect(
					item.exit.before === UNTRACKED_ONLY ||
						CUTOFF_PATTERN.test(item.exit.before),
					item.name
				).toBe(true);
			else expect(item.exit.after, item.name).toMatch(DATE);
		}
	});

	it("uses unique kebab-case names", () => {
		const names = LEGACY.map((item) => item.name);
		expect(new Set(names).size).toBe(names.length);
		for (const name of names) expect(name, name).toMatch(KEBAB);
	});
});
