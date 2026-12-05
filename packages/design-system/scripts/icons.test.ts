import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import {
	iconCharacters,
	listedIconNames,
	openFont,
	SOURCE_FONT,
	usedIconNames,
} from "./icons.ts";

const scratch = mkdtempSync(join(tmpdir(), "icons-test-"));
afterAll(() => {
	rmSync(scratch, { recursive: true });
});

describe("icon scripts failures", () => {
	it("openFont fails on a missing file", () => {
		const result = openFont(join(scratch, "missing.woff2"));
		expect(result.isErr()).toBe(true);
	});

	it("openFont fails on a file that is not a font", () => {
		const path = join(scratch, "not-a-font.woff2");
		writeFileSync(path, "plain text");
		expect(openFont(path).isErr()).toBe(true);
	});

	it("openFont names a font collection", () => {
		const path = join(scratch, "collection.ttc");
		// A TrueType collection header with no fonts.
		writeFileSync(
			path,
			Buffer.from([0x74, 0x74, 0x63, 0x66, 0, 1, 0, 0, 0, 0, 0, 0])
		);
		const result = openFont(path);
		expect(result.isErr()).toBe(true);
	});

	it("listedIconNames fails on a missing list", () => {
		const result = listedIconNames(join(scratch, "icons.txt"));
		expect(result.isErr()).toBe(true);
	});

	it("listedIconNames reads the names", () => {
		const path = join(scratch, "list.txt");
		writeFileSync(path, "add\nclose\n");
		expect(listedIconNames(path)._unsafeUnwrap()).toEqual(["add", "close"]);
	});

	it("usedIconNames fails on a missing source font", () => {
		expect(
			usedIconNames(join(scratch, "missing.woff2"), [scratch]).isErr()
		).toBe(true);
	});

	it("usedIconNames fails on a missing scan root", () => {
		expect(
			usedIconNames(SOURCE_FONT, [join(scratch, "nowhere")]).isErr()
		).toBe(true);
	});

	it("iconCharacters names an icon with no glyph", () => {
		const result = iconCharacters(["not_an_icon_at_all"]);
		expect(result.isErr()).toBe(true);
		expect(result._unsafeUnwrapErr().message).toBe(
			"No glyph for icon not_an_icon_at_all"
		);
	});

	it("iconCharacters maps a real icon", () => {
		expect(iconCharacters(["close"])._unsafeUnwrap()).toHaveLength(1);
	});
});
