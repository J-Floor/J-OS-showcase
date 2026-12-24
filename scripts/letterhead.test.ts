import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The web's letterhead is the design system's Letterhead (the framed logo, with
// a title level with its J). The PDFs draw the same letterhead in Typst, which
// cannot use the web component. These tests fail when the two drift apart.
const ROOT = join(import.meta.dir, "..");

function read(file: string): string {
	return readFileSync(join(ROOT, file), "utf8");
}

/** The text after `marker`, up to the next `"` (an attribute's value). */
function attributeAfter(text: string, marker: string): string {
	const start = text.indexOf(marker);
	if (start < 0) throw new Error(`no ${marker} in the file`);
	const from = start + marker.length;
	return text.slice(from, text.indexOf('"', from));
}

/** The path that starts at `start`, up to the `"` that closes its attribute. */
function pathAt(text: string, start: string): string {
	const from = text.indexOf(start);
	if (from < 0) throw new Error(`no ${start} in the file`);
	return text.slice(from, text.indexOf('"', from));
}

/** The J's path: the lockup's mark, which starts at its top-left corner. */
const J_START = "M83.8954";

/** The number after `name:` in a SCSS partial, up to its `;`. */
function scssValue(text: string, name: string): number {
	const start = text.indexOf(`$${name}:`);
	if (start < 0) throw new Error(`no $${name} in the lockup partial`);
	const from = start + name.length + 2;
	return Number(text.slice(from, text.indexOf(";", from)).trim());
}

type Segment = { command: string; args: number[] };

/** A path's commands and their numbers. Only the absolute commands the J uses. */
function segments(pathData: string): Segment[] {
	const out: Segment[] = [];
	let token = "";
	function flush(): void {
		if (token === "") return;
		const last = out.at(-1);
		if (last === undefined)
			throw new Error("the path starts with a number");
		const value = Number(token);
		if (Number.isNaN(value)) throw new Error(`bad number ${token}`);
		last.args.push(value);
		token = "";
	}
	for (const char of pathData) {
		const isUpper = char >= "A" && char <= "Z";
		const isLower = char >= "a" && char <= "z";
		if (isUpper || isLower) {
			flush();
			out.push({ command: char, args: [] });
		} else if (char === " " || char === ",") {
			flush();
		} else if (char === "-" && token !== "") {
			flush();
			token = char;
		} else {
			token += char;
		}
	}
	flush();
	return out;
}

/** The y coordinates a segment's numbers stand for. */
function yValues({ command, args }: Segment): number[] {
	switch (command) {
		case "M":
		case "L":
		case "C":
			return args.filter((_, index) => index % 2 === 1);
		case "V":
			return args;
		case "H":
		case "Z":
			return [];
		default:
			throw new Error(
				`the J path uses the unsupported command ${command}`
			);
	}
}

function smallestY(pathData: string): number {
	return Math.min(
		...segments(pathData).flatMap((segment) => yValues(segment))
	);
}

const logo = read("packages/design-system/src/components/Logo/Logo.tsx");
const framedSvg = read("apps/web/agreements/logo-framed.svg");
const library = read("apps/web/agreements/lib.typ");
const lockup = read("packages/design-system/src/styles/_lockup.scss");

test("the J in the web's full lockup is the J in the PDF's framed logo", () => {
	const webJ = pathAt(logo, J_START);
	const pdfJ = pathAt(framedSvg, J_START);
	expect(webJ).toBe(pdfJ);
});

test("the PDF and the lockup put the J's top at the same y, divided by the same height", () => {
	const top = smallestY(pathAt(logo, J_START));
	const lockupTop = scssValue(lockup, "mark-top");
	const lockupHeight = scssValue(lockup, "view-height");

	// The lockup's ratio is its top divided by its height, as Typst divides.
	expect(lockup).toContain("math.div($mark-top, $view-height)");
	expect(top).toBe(lockupTop);

	// The PDF's own number and divisor, in `#let _logo-j-top = top / height`.
	const marker = "#let _logo-j-top = ";
	const from = library.indexOf(marker) + marker.length;
	const expression = library.slice(from, library.indexOf("\n", from));
	const [pdfTop, pdfHeight] = expression
		.split(" / ")
		.map((part) => Number(part.trim()));
	expect(pdfTop).toBe(lockupTop);
	expect(pdfHeight).toBe(lockupHeight);

	// The framed logo's viewBox is that same height: "0 0 132 296".
	const viewBox = attributeAfter(framedSvg, 'viewBox="0 0 ').split(" ");
	expect(Number(viewBox[1])).toBe(lockupHeight);
});

test("both letterheads place the title by that number", () => {
	const web = read(
		"packages/design-system/src/components/Letterhead/Letterhead.module.scss"
	);
	expect(web).toContain("* #{lockup.$mark-top-ratio}");
	expect(web).toContain("text-box: trim-both cap alphabetic");
	expect(library).toContain("pad(top: _logo-height * _logo-j-top");
	expect(library).toContain('top-edge: "cap-height"');
});
