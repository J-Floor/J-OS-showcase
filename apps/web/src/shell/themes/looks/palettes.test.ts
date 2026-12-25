import { readdirSync, readFileSync } from "node:fs";

// @vitest-environment node
import { describe, expect, it } from "vitest";

import { WEATHER_LOOKS } from "../../../../convex/lib/weather/look.ts";

import { EVENTS } from "./calendar.ts";
import { EVENT, WEATHER } from "./registry.ts";

type Pair = [light: string, dark: string];
type Tokens = Record<string, Pair>;

/** The design system's values for the tokens a palette may leave unset, from
 *  styles/colour.scss, in hex. */
const DESIGN_SYSTEM: Tokens = {
	"--jf-surface-bg-base": ["#ffffff", "#232323"],
	"--jf-surface-bg-raised": ["#f7f4f1", "#2b2b2b"],
	"--jf-surface-bg-overlay": ["#ece8e4", "#3c3b3b"],
	"--jf-link": ["#084de2", "#9ab9fc"],
	"--jf-fg-strong": ["#000000", "#f7f4f1"],
	"--jf-fg-default": ["#232323", "#ece8e4"],
	"--jf-fg-muted": ["#767372", "#948f8b"],
	"--jf-inverted-bg": ["#232323", "#f7f4f1"],
	"--jf-inverted-fg": ["#f7f4f1", "#232323"],
};

// no-mutant: the palette values live in a stylesheet, so the test reads its text
const palettes = readFileSync(
	new URL("./palettes.scss", import.meta.url),
	"utf8"
);

const SURFACES = [
	"--jf-surface-bg-base",
	"--jf-surface-bg-raised",
	"--jf-surface-bg-overlay",
] as const;
const TEXTS = [
	"--jf-fg-strong",
	"--jf-fg-default",
	"--jf-fg-muted",
	"--jf-link",
] as const;
const MIN_CONTRAST = 4.5;
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const SHORT_HEX = 4;

/** The stylesheet without its comments, its Sass variables and its @use or
 *  @include blocks: the plain rules that set tokens and hats. */
function plainRules(source: string): string {
	return source
		.replaceAll(/\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\//g, "")
		.replaceAll(/^[ \t]*(\$|@use)[^\n]*\n/gm, "")
		.replace(/@include bp\.phone \{[\s\S]*?\n\}\n/, "");
}

type Rule = { selectors: string[]; body: string };

function rulesOf(source: string): Rule[] {
	const rules: Rule[] = [];
	for (const chunk of plainRules(source).split("}")) {
		const open = chunk.indexOf("{");
		if (open === -1) continue;
		rules.push({
			selectors: chunk
				.slice(0, open)
				.split(",")
				.map((selector) => selector.trim()),
			body: chunk.slice(open + 1),
		});
	}
	return rules;
}

/** One token's two values: `light-dark(light, dark)`, or one hex for both. */
function fullHex(hex: string): string {
	if (hex.length !== SHORT_HEX) return hex;
	return `#${Array.from(hex.slice(1))
		.map((digit) => digit + digit)
		.join("")}`;
}

function valueOf(text: string): Pair {
	const pair = /^light-dark\((#[0-9a-f]{3,6}),\s*(#[0-9a-f]{3,6})\)$/i.exec(
		text
	);
	if (pair) return [fullHex(pair[1]), fullHex(pair[2])];
	if (HEX.test(text)) return [fullHex(text), fullHex(text)];
	throw new Error(`not a colour the test can read: ${text}`);
}

/** The tokens one plain selector sets, in its rules, in source order. */
function tokensSetBy(selector: string): Tokens {
	const tokens: Tokens = {};
	for (const rule of rulesOf(palettes)) {
		if (!rule.selectors.includes(selector)) continue;
		for (const declaration of rule.body.matchAll(
			/(--jf-[\w-]+):([^;]+);/g
		)) {
			tokens[declaration[1]] = valueOf(
				declaration[2].replaceAll(/\s+/g, " ").trim()
			);
		}
	}
	return tokens;
}

/** What a palette sets, over the design system: a weather first, then an event
 *  over it, as the attributes on the root cascade. */
function paletteOf(
	weather: string | undefined,
	event: string | undefined
): Tokens {
	const weatherTokens = weather
		? tokensSetBy(`:root[data-weather="${weather}"]`)
		: {};
	const eventTokens = event
		? tokensSetBy(`:root[data-event="${event}"]`)
		: {};
	return { ...DESIGN_SYSTEM, ...weatherTokens, ...eventTokens };
}

/** WCAG contrast ratio of two hex colours. */
function luminance(hex: string): number {
	const channels = [1, 3, 5].map((start) => {
		const value = parseInt(hex.slice(start, start + 2), 16) / 255;
		return value <= 0.03928
			? value / 12.92
			: ((value + 0.055) / 1.055) ** 2.4;
	});
	const [red, green, blue] = channels as [number, number, number];
	return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(foreground: string, background: string): number {
	const [light, dark] = [luminance(foreground), luminance(background)].sort(
		(first, second) => second - first
	) as [number, number];
	return (light + 0.05) / (dark + 0.05);
}

/** The text pairs one palette must keep readable, in each theme. */
function failingPairs(tokens: Tokens, theme: 0 | 1): string[] {
	const failures: string[] = [];
	for (const surface of SURFACES) {
		for (const text of TEXTS) {
			const ratio = contrast(tokens[text][theme], tokens[surface][theme]);
			if (ratio < MIN_CONTRAST)
				failures.push(`${text} on ${surface}: ${ratio.toFixed(2)}`);
		}
	}
	const inverted = contrast(
		tokens["--jf-inverted-fg"][theme],
		tokens["--jf-inverted-bg"][theme]
	);
	if (inverted < MIN_CONTRAST)
		failures.push(`inverted: ${inverted.toFixed(2)}`);
	return failures;
}

describe("the Zurich palettes", () => {
	it("measures contrast in a way that can fail", () => {
		expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 0);
		expect(contrast("#777777", "#ffffff")).toBeLessThan(MIN_CONTRAST);
	});

	it("sets a palette for every weather and every event", () => {
		for (const weather of WEATHER_LOOKS) {
			expect(
				tokensSetBy(`:root[data-weather="${weather}"]`)
			).toHaveProperty("--jf-surface-bg-base");
		}
		for (const event of EVENTS) {
			expect(tokensSetBy(`:root[data-event="${event}"]`)).toHaveProperty(
				"--jf-surface-bg-base"
			);
		}
	});

	it("lets an event win over a weather: events come later in the file", () => {
		const tokenRules = rulesOf(palettes).filter((rule) =>
			rule.body.includes("--jf-")
		);
		function indexesOf(prefix: string): number[] {
			return tokenRules.flatMap((rule, index) =>
				rule.selectors.some((selector) => selector.startsWith(prefix))
					? [index]
					: []
			);
		}
		const lastWeather = Math.max(...indexesOf(':root[data-weather="'));
		const firstEvent = Math.min(...indexesOf(':root[data-event="'));
		expect(firstEvent).toBeGreaterThan(lastWeather);
	});

	it("keeps the text readable on every surface, in both themes, for every weather", () => {
		for (const weather of WEATHER_LOOKS) {
			const tokens = paletteOf(weather, undefined);
			expect(failingPairs(tokens, 0), `${weather} light`).toEqual([]);
			expect(failingPairs(tokens, 1), `${weather} dark`).toEqual([]);
		}
	});

	it("keeps the text readable for every event, over every weather", () => {
		for (const event of EVENTS) {
			for (const weather of [undefined, ...WEATHER_LOOKS]) {
				const tokens = paletteOf(weather, event);
				expect(
					failingPairs(tokens, 0),
					`${weather ?? "no weather"} + ${event} light`
				).toEqual([]);
				expect(
					failingPairs(tokens, 1),
					`${weather ?? "no weather"} + ${event} dark`
				).toEqual([]);
			}
		}
	});

	it("points every hat at a file that exists", () => {
		const files = readdirSync(new URL("./hats", import.meta.url));
		const named = [...palettes.matchAll(/hats\/(\w+)\.svg/g)].map(
			(match) => `${match[1]}.svg`
		);
		expect(named.length).toBeGreaterThan(0);
		for (const file of named) expect(files).toContain(file);
	});

	it("gives every weather's status bar the base colour of its palette, in both themes", () => {
		for (const weather of WEATHER_LOOKS) {
			const base = paletteOf(weather, undefined)["--jf-surface-bg-base"];
			expect(
				[
					WEATHER[weather].statusBar.light,
					WEATHER[weather].statusBar.dark,
				],
				`${weather} status bar`
			).toEqual(base);
		}
	});

	it("gives every event's status bar the base colour of its palette, in both themes", () => {
		for (const event of EVENTS) {
			const base = paletteOf(undefined, event)["--jf-surface-bg-base"];
			expect(
				[EVENT[event].statusBar.light, EVENT[event].statusBar.dark],
				`${event} status bar`
			).toEqual(base);
		}
	});

	it("sets the frame of every event", () => {
		for (const event of EVENTS) {
			const declared = rulesOf(palettes)
				.filter((rule) =>
					rule.selectors.includes(`:root[data-event="${event}"]`)
				)
				.map((rule) => rule.body)
				.join("");
			expect(declared, `${event} frame`).toContain("--event-frame:");
		}
	});

	it("gives every event a hat", () => {
		const selectors = rulesOf(palettes).flatMap((rule) => rule.selectors);
		for (const event of EVENTS)
			expect(selectors, `${event} hat`).toContain(
				`:root[data-event="${event}"] [data-brand-frame] > a:first-child::after`
			);
	});
});
