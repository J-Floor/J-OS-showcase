import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { compile, compileString } from "sass";
import { expect, test } from "vitest";

const COMMENT = /\/\*[\s\S]*?\*\//g;
const DURATION_DECLARATION = /(--jf-animation-duration-[a-z]+): (\d+m?s);/g;
const REDUCED_MOTION = "@media (prefers-reduced-motion: reduce)";
const BLOCK_END = "\n\t}";
const ZERO = /^0(?:ms|s)$/;

const source = readFileSync(
	`${import.meta.dirname}/base.scss`,
	"utf8"
).replaceAll(COMMENT, "");
const [atRest = "", afterMarker = ""] = source.split(REDUCED_MOTION);
const reduced = afterMarker.split(BLOCK_END)[0] ?? "";

function declarations(css: string): Map<string, string> {
	const found = new Map<string, string>();
	for (const [, token, value] of css.matchAll(DURATION_DECLARATION)) {
		found.set(token, value);
	}
	return found;
}

test("every duration token is zero under reduced motion", () => {
	const tokens = [...declarations(atRest).keys()];
	expect(tokens.length).toBeGreaterThan(0);
	const zeroed = declarations(reduced);
	for (const token of tokens) {
		expect(zeroed.get(token), token).toMatch(ZERO);
	}
});

test("the reduced block sets no token the rest does not declare", () => {
	const root = declarations(atRest);
	for (const token of declarations(reduced).keys()) {
		expect(root.has(token), token).toBe(true);
	}
});

const SCROLLBAR_STAR =
	/\*\s*\{[^}]*scrollbar-width:\s*thin;[^}]*scrollbar-color:\s*var\(--jf-scrollbar-thumb\)\s*transparent;/;
const SCROLLBAR_FALLBACK =
	/@supports not \(scrollbar-width: thin\) \{\n([\s\S]*?)\n\}/;
const WEBKIT_HIDDEN = /::-webkit-scrollbar\s*\{\s*display:\s*none;/;
const SCROLLBAR_THUMB_TOKEN =
	/--jf-scrollbar-thumb:\s*light-dark\(\s*var\(--core-grey-300\),\s*var\(--core-grey-600\)\s*\);/;

const compiledBase = compile(`${import.meta.dirname}/base.scss`).css;
const compiledColour = compile(`${import.meta.dirname}/colour.scss`).css;

test("the colour CSS defines the scrollbar thumb token", () => {
	expect(compiledColour).toMatch(SCROLLBAR_THUMB_TOKEN);
});

test("every scroll box gets the thin coloured scrollbar", () => {
	expect(compiledBase).toMatch(SCROLLBAR_STAR);
});

test("a Safari without scrollbar-width gets the 11px webkit fallback", () => {
	const block = SCROLLBAR_FALLBACK.exec(compiledBase)?.[1] ?? "";
	expect(block).toContain("::-webkit-scrollbar-thumb");
	expect(block).toMatch(/inline-size:\s*11px;/);
	expect(block).toMatch(/background:\s*var\(--jf-scrollbar-thumb\)/);
});

test("the hidden-scrollbar mixin hides the bar and the webkit bar", () => {
	const css = compileString(
		'@use "utils" as u;\n.probe { @include u.hidden-scrollbar; }',
		{ url: pathToFileURL(`${import.meta.dirname}/probe.scss`) }
	).css;
	expect(css).toMatch(/scrollbar-width:\s*none;/);
	expect(css).toMatch(WEBKIT_HIDDEN);
});
