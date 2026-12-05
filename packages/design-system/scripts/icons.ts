import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { toError } from "@j-os/result";
import * as fontkit from "fontkit";
import { err, ok, Result } from "neverthrow";

const PACKAGE_ROOT = join(import.meta.dirname, "..");
const REPO_ROOT = join(PACKAGE_ROOT, "../..");

export const ICON_LIST = join(PACKAGE_ROOT, "src/styles/icons.txt");
export const SUBSET_FONT = join(
	PACKAGE_ROOT,
	"src/styles/material-symbols-sharp-subset.woff2"
);
export const SOURCE_FONT = join(
	PACKAGE_ROOT,
	"node_modules/@fontsource-variable/material-symbols-sharp/files/material-symbols-sharp-latin-fill-normal.woff2"
);

const SCAN_ROOTS = [
	join(PACKAGE_ROOT, "src"),
	join(PACKAGE_ROOT, "demo"),
	join(REPO_ROOT, "apps/web/src"),
	join(REPO_ROOT, "apps/web/convex"),
	join(REPO_ROOT, "apps/landing-page-legacy/src"),
];
const SKIPPED_DIRS = new Set([
	"node_modules",
	"dist",
	"generated",
	"_generated",
]);
const SOURCE_FILE = /\.(ts|tsx)$/;
const TEST_FILE = /\.test\.(ts|tsx)$/;
const QUOTED_NAME = /["'`]([a-z][a-z0-9_]*)["'`]/g;
const JSX_TEXT_NAME = />\s*([a-z][a-z0-9_]*)\s*</g;

const readEntries = Result.fromThrowable(
	(directory: string) => readdirSync(directory, { withFileTypes: true }),
	toError
);
const readText = Result.fromThrowable(
	(path: string) => readFileSync(path, "utf8"),
	toError
);

function sourceFiles(directory: string): Result<string[], Error> {
	return readEntries(directory).andThen((entries) =>
		Result.combine(
			entries.map((entry) => {
				const path = join(directory, entry.name);
				if (entry.isDirectory()) {
					return SKIPPED_DIRS.has(entry.name)
						? ok([])
						: sourceFiles(path);
				}
				return ok(
					SOURCE_FILE.test(entry.name) && !TEST_FILE.test(entry.name)
						? [path]
						: []
				);
			})
		).map((nested) => nested.flat())
	);
}

const readFont = Result.fromThrowable(
	(path: string) => fontkit.openSync(path),
	toError
);

/** The font at `path`; `Err` when it cannot be read or is a collection. */
export function openFont(path: string): Result<fontkit.Font, Error> {
	return readFont(path).andThen((font) =>
		"layout" in font
			? ok(font)
			: err(new Error(`${path} is a font collection`))
	);
}

/** The ligature glyph an icon name shapes to, or undefined when the name is
 *  not an icon in this font (it shapes to its plain letters). */
export function iconGlyphId(
	font: fontkit.Font,
	name: string
): number | undefined {
	const { glyphs } = font.layout(name);
	return name.length > 1 && glyphs.length === 1 ? glyphs[0]?.id : undefined;
}

function quotedNamesIn(text: string): string[] {
	return [QUOTED_NAME, JSX_TEXT_NAME].flatMap((pattern) =>
		[...text.matchAll(pattern)].flatMap((match) =>
			match[1] ? [match[1]] : []
		)
	);
}

/** Every string in app and design-system code that is an icon name of the
 *  full font. Deliberately generous: a plain word that happens to be an icon
 *  name costs one glyph, a missed icon renders as text. */
function namesInRoot(root: string): Result<string[], Error> {
	return sourceFiles(root).andThen((files) =>
		Result.combine(files.map((file) => readText(file))).map((texts) =>
			texts.flatMap((text) => quotedNamesIn(text))
		)
	);
}

export function usedIconNames(
	fontPath: string = SOURCE_FONT,
	roots: string[] = SCAN_ROOTS
): Result<string[], Error> {
	return openFont(fontPath).andThen((font) =>
		Result.combine(roots.map((root) => namesInRoot(root))).map((perRoot) =>
			[...new Set(perRoot.flat())]
				.filter((name) => iconGlyphId(font, name) !== undefined)
				.sort((left, right) => left.localeCompare(right))
		)
	);
}

export function listedIconNames(
	path: string = ICON_LIST
): Result<string[], Error> {
	return readText(path).map((text) => text.split("\n").filter(Boolean));
}

/** The character each icon name shapes to in `fontPath`; `Err` when a name
 *  has no glyph there. */
export function iconCharacters(
	names: string[],
	fontPath: string = SOURCE_FONT
): Result<string[], Error> {
	return openFont(fontPath).andThen((source) => {
		const byGlyph = new Map<number, number>();
		for (const codePoint of source.characterSet) {
			const id = source.glyphForCodePoint(codePoint).id;
			if (!byGlyph.has(id)) byGlyph.set(id, codePoint);
		}
		return Result.combine(
			names.map((name) => {
				const id = iconGlyphId(source, name);
				const codePoint =
					id === undefined ? undefined : byGlyph.get(id);
				return codePoint === undefined
					? err(new Error(`No glyph for icon ${name}`))
					: ok(String.fromCodePoint(codePoint));
			})
		);
	});
}

export function displayPath(path: string): string {
	return relative(REPO_ROOT, path);
}
