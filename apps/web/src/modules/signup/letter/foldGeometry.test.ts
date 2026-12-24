import { expect, test } from "vitest";

import { foldLetter, type Fold } from "./foldGeometry.ts";

const desktop = {
	sheet: { left: 290, top: -500, width: 860, height: 1350 },
	envelope: { left: 400, top: 144, width: 640, height: 400 },
	viewport: { width: 1440, height: 900 },
};
const phone = {
	sheet: { left: 0, top: -700, width: 390, height: 1580 },
	envelope: { left: 20, top: 120, width: 350, height: 218.75 },
	viewport: { width: 390, height: 844 },
};

function foldOn(device: typeof desktop): Fold {
	const fold = foldLetter(device.sheet, device.envelope, device.viewport);
	if (fold === undefined) throw new Error("the device sheet has a size");
	return fold;
}

function scaleOf(stop: string): number {
	return Number(/scale\((.+)\)/.exec(stop)?.[1]);
}

/** Rounds to three places, so float noise in the page's arithmetic does not matter. */
function places(value: number): number {
	return Math.round(value * 1000) / 1000;
}

/** Rounds every number in a transform, so the expected literal can be read. */
function roundTransform(text: string): string {
	return text.replaceAll(/-?\d+(\.\d+)?/g, (number) =>
		String(places(Number(number)))
	);
}

/** The fold with its numbers rounded to three places, to compare exactly. */
function settled(fold: Fold) {
	return {
		sheet: fold.sheet,
		panelHeight: places(fold.panelHeight),
		panels: fold.panels.map((panel) => ({
			top: places(panel.top),
			startsAt: places(panel.startsAt),
			lasts: places(panel.lasts),
			hidesAt: places(panel.hidesAt),
			leaves: panel.leaves,
			folds: panel.folds,
		})),
		stops: {
			start: roundTransform(fold.stops.start),
			whole: roundTransform(fold.stops.whole),
			above: roundTransform(fold.stops.above),
			inside: roundTransform(fold.stops.inside),
		},
	};
}

// Expected values are the approved board's fold() (TypedFilled.dc.html) run on
// the same sheet, envelope and viewport, with its fields renamed to ours.
test("on a desktop the fold matches the approved board", () => {
	expect(settled(foldOn(desktop))).toEqual({
		sheet: { width: 860, height: 1350 },
		panelHeight: 451,
		panels: [
			{
				top: 0,
				startsAt: 1940,
				lasts: 570,
				hidesAt: 1940,
				leaves: false,
				folds: false,
			},
			{
				top: 450,
				startsAt: 1370,
				lasts: 570,
				hidesAt: 1370,
				leaves: false,
				folds: true,
			},
			{
				top: 900,
				startsAt: 800,
				lasts: 570,
				hidesAt: 1085,
				leaves: true,
				folds: true,
			},
		],
		stops: {
			start: "translate(-110px, -812px) scale(1)",
			whole: "translate(48.622px, -288px) scale(0.631)",
			above: "translate(32px, -320px) scale(0.67)",
			inside: "translate(32px, 56px) scale(0.67)",
		},
	});
});

test("on a phone the fold matches the approved board", () => {
	expect(settled(foldOn(phone))).toEqual({
		sheet: { width: 390, height: 1580 },
		panelHeight: 198.5,
		panels: [
			{
				top: 0,
				startsAt: 1940,
				lasts: 162.857,
				hidesAt: 1940,
				leaves: false,
				folds: false,
			},
			{
				top: 197.5,
				startsAt: 1777.143,
				lasts: 162.857,
				hidesAt: 1777.143,
				leaves: false,
				folds: true,
			},
			{
				top: 395,
				startsAt: 1614.286,
				lasts: 162.857,
				hidesAt: 1614.286,
				leaves: true,
				folds: true,
			},
			{
				top: 592.5,
				startsAt: 1451.429,
				lasts: 162.857,
				hidesAt: 1451.429,
				leaves: true,
				folds: true,
			},
			{
				top: 790,
				startsAt: 1288.571,
				lasts: 162.857,
				hidesAt: 1288.571,
				leaves: true,
				folds: true,
			},
			{
				top: 987.5,
				startsAt: 1125.714,
				lasts: 162.857,
				hidesAt: 1125.714,
				leaves: true,
				folds: true,
			},
			{
				top: 1185,
				startsAt: 962.857,
				lasts: 162.857,
				hidesAt: 962.857,
				leaves: true,
				folds: true,
			},
			{
				top: 1382.5,
				startsAt: 800,
				lasts: 162.857,
				hidesAt: 881.429,
				leaves: true,
				folds: true,
			},
		],
		stops: {
			start: "translate(-20px, -911.875px) scale(1)",
			whole: "translate(76.759px, -187.875px) scale(0.504)",
			above: "translate(17.5px, -175px) scale(0.808)",
			inside: "translate(17.5px, 30.625px) scale(0.808)",
		},
	});
});

test("the first stop is the sheet at its own size", () => {
	expect(scaleOf(foldOn(desktop).stops.start)).toBe(1);
});

test("a longer, narrower letter takes more folds", () => {
	expect(foldOn(phone).panels.length).toBeGreaterThan(
		foldOn(desktop).panels.length
	);
});

test("a very short letter still folds once", () => {
	const short = { ...desktop.sheet, height: 200 };

	expect(
		foldLetter(short, desktop.envelope, desktop.viewport)?.panels
	).toHaveLength(2);
});

test("a very tall letter folds into ten panels that cover the whole sheet", () => {
	const tall = { ...phone, sheet: { ...phone.sheet, height: 18000 } };
	const fold = foldOn(tall);
	const last = fold.panels[9];

	expect(fold.panels).toHaveLength(10);
	expect(last.top + fold.panelHeight).toBeGreaterThanOrEqual(
		tall.sheet.height
	);
});

test("a very tall letter still folds into the envelope", () => {
	const tall = { ...phone, sheet: { ...phone.sheet, height: 18000 } };
	const fold = foldOn(tall);
	const scale = scaleOf(fold.stops.inside);

	expect(tall.sheet.width * scale).toBeLessThan(phone.envelope.width);
	expect(fold.panelHeight * scale).toBeLessThan(phone.envelope.height);
});

test.each([
	["a sheet with no width", { ...desktop.sheet, width: 0 }, desktop.envelope],
	[
		"a sheet with no height",
		{ ...desktop.sheet, height: 0 },
		desktop.envelope,
	],
	[
		"an envelope with no width",
		desktop.sheet,
		{ ...desktop.envelope, width: 0 },
	],
	[
		"an envelope with no height",
		desktop.sheet,
		{ ...desktop.envelope, height: 0 },
	],
])("%s has no fold", (_name, sheet, envelope) => {
	expect(foldLetter(sheet, envelope, desktop.viewport)).toBeUndefined();
});

test.each([
	["desktop", desktop],
	["phone", phone],
])("on a %s the folded letter fits in the envelope", (_name, device) => {
	const { stops, panelHeight } = foldOn(device);
	const scale = scaleOf(stops.inside);

	expect(device.sheet.width * scale).toBeLessThan(device.envelope.width);
	expect(panelHeight * scale).toBeLessThan(device.envelope.height);
});

test.each([
	["desktop", desktop],
	["phone", phone],
])("on a %s the whole letter is seen before it folds", (_name, device) => {
	const { stops } = foldOn(device);

	expect(device.sheet.height * scaleOf(stops.whole)).toBeLessThanOrEqual(
		device.viewport.height
	);
});

test("the panels turn up from the bottom, one after the other", () => {
	const [first, middle, last] = foldOn(desktop).panels;

	expect(first.folds).toBe(false);
	expect(last.startsAt).toBeLessThan(middle.startsAt);
	expect(last.startsAt + last.lasts).toBe(middle.startsAt);
	expect(last.leaves).toBe(true);
	expect(middle.leaves).toBe(false);
});

test("a panel's writing hides once its back shows", () => {
	const [, middle, last] = foldOn(desktop).panels;

	expect(last.hidesAt).toBe(last.startsAt + last.lasts / 2);
	expect(middle.hidesAt).toBe(middle.startsAt);
});
