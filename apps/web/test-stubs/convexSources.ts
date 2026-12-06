// @vitest-environment node
// apps/web/test-stubs/convexSources.ts
//
// Reads the convex/ source tree for the static invariant tests and strips
// comments and literals out of it, so a rule matches code, not prose.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** Source path relative to convex/ (forward slashes) -> file contents. */
export type Sources = ReadonlyMap<string, string>;

const CONVEX_DIR = fileURLToPath(new URL("../convex/", import.meta.url));

function listSourceFiles(directory: string): string[] {
	return readdirSync(directory).flatMap((name) => {
		const full = join(directory, name);
		if (name === "_generated") return [];
		if (statSync(full).isDirectory()) return listSourceFiles(full);
		const isSource =
			name.endsWith(".ts") &&
			!name.endsWith(".test.ts") &&
			!name.endsWith(".d.ts");
		return isSource ? [full] : [];
	});
}

export function convexSources(): Sources {
	return new Map(
		listSourceFiles(CONVEX_DIR).map((full) => [
			relative(CONVEX_DIR, full).split(sep).join("/"),
			readFileSync(full, "utf8"),
		])
	);
}

function blank(text: string): string {
	return text.replaceAll(/[^\n]/g, " ");
}

/** Index just past the string, template or regex literal opening at `start`. */
function literalEnd(source: string, start: number): number {
	const quote = source.charAt(start);
	let isInClass = false;
	for (let index = start + 1; index < source.length; index++) {
		const character = source.charAt(index);
		if (character === "\\") {
			index++;
		} else if (quote === "/" && character === "[") {
			isInClass = true;
		} else if (quote === "/" && character === "]") {
			isInClass = false;
		} else if (character === quote && !isInClass) {
			return index + 1;
		} else if (character === "\n" && quote !== "`") {
			return index;
		}
	}
	return source.length;
}

/** Characters after which a `/` opens a regex literal rather than dividing. */
const REGEX_PRECEDERS = new Set([
	"",
	"(",
	",",
	"=",
	":",
	"[",
	"!",
	"&",
	"|",
	"?",
	"{",
	"}",
	";",
]);

/**
 * The source with comments blanked out (same length, newlines kept so
 * offsets and line numbers still line up). With `shouldKeepStrings: false`, string,
 * template and regex contents are blanked too, leaving only code: a gate named
 * in a comment or an error message does not count as a gate.
 */
export function scrub(source: string, shouldKeepStrings: boolean): string {
	let out = "";
	let last = "";
	let index = 0;
	while (index < source.length) {
		const character = source.charAt(index);
		const next = source.charAt(index + 1);
		let stop = index + 1;
		if (character === "/" && next === "/") {
			const newline = source.indexOf("\n", index);
			stop = newline === -1 ? source.length : newline;
			out += blank(source.slice(index, stop));
		} else if (character === "/" && next === "*") {
			const close = source.indexOf("*/", index + 2);
			stop = close === -1 ? source.length : close + 2;
			out += blank(source.slice(index, stop));
		} else if (
			character === '"' ||
			character === "'" ||
			character === "`" ||
			(character === "/" && REGEX_PRECEDERS.has(last))
		) {
			stop = literalEnd(source, index);
			const literal = source.slice(index, stop);
			out += shouldKeepStrings
				? literal
				: character + blank(literal.slice(1, -1)) + literal.slice(-1);
			last = character;
		} else {
			out += character;
			if (character.trim() !== "") last = character;
		}
		index = stop;
	}
	return out;
}

export function codeOf(source: string): string {
	return scrub(source, false);
}
