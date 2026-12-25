import { readFileSync } from "node:fs";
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

const readText = Result.fromThrowable(
	(path: string) => readFileSync(path, "utf8"),
	toError
);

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
