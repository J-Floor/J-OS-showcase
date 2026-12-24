import { readFileSync } from "node:fs";

import { expect, it } from "vitest";

import { THEME_COLOUR } from "./themeColour.ts";

const palette = readFileSync(`${import.meta.dirname}/palette.scss`, "utf8");

it("gives the status bar the palette's base colour", () => {
	const base = /--jf-surface-bg-base: light-dark\((#\w+), (#\w+)\)/.exec(
		palette
	);
	expect(THEME_COLOUR).toEqual({ light: base?.[1], dark: base?.[2] });
});
