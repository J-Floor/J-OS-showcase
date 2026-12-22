import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { pictureFileName, purgePictures } from "./pictureFiles.ts";

describe("pictureFileName", () => {
	it("is a hash of the message id, the same for the same id", () => {
		expect(pictureFileName("abc")).toMatch(/^[0-9a-f]{64}$/);
		expect(pictureFileName("abc")).toBe(pictureFileName("abc"));
		expect(pictureFileName("abc")).not.toBe(pictureFileName("abd"));
	});
});

describe("purgePictures", () => {
	it("deletes every file whose message is gone, and keeps the rest", () => {
		const directory = mkdtempSync(join(tmpdir(), "purge-"));
		writeFileSync(join(directory, pictureFileName("kept")), "a");
		writeFileSync(join(directory, pictureFileName("gone")), "b");
		writeFileSync(join(directory, "left-over-from-a-crash"), "c");
		expect(purgePictures(directory, ["kept"])).toBe(2);
		expect(readdirSync(directory)).toEqual([pictureFileName("kept")]);
	});
	it("does nothing when there is no picture folder yet", () => {
		const directory = join(
			mkdtempSync(join(tmpdir(), "purge-")),
			"missing"
		);
		expect(purgePictures(directory, [])).toBe(0);
	});
	it("skips a sub-folder rather than failing", () => {
		const directory = mkdtempSync(join(tmpdir(), "purge-"));
		mkdirSync(join(directory, "nested"));
		expect(purgePictures(directory, [])).toBe(0);
	});
});
