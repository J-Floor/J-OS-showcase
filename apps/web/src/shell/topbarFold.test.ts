import { describe, expect, it } from "vitest";

import {
	type TopbarActionId,
	type TopbarSizes,
	foldedActions,
	needsMenu,
} from "./topbarFold.ts";

const ALL_ACTIONS: readonly TopbarActionId[] = [
	"notifications",
	"theme",
	"music",
	"settings",
	"signout",
	"shortcuts",
];
const GAP = 8;
const ICON = 32;

/** A bar with the given action widths; an action not listed has width 0. */
function sizesWith(
	bar: number,
	heading: number,
	search: number,
	widths: Partial<Record<TopbarActionId, number>>
): TopbarSizes {
	return {
		bar,
		heading,
		search,
		gap: GAP,
		actionGap: GAP,
		menu: ICON,
		actions: ALL_ACTIONS.map((id) => ({ id, width: widths[id] ?? 0 })),
	};
}

const EVERY_ICON = {
	notifications: ICON,
	music: ICON,
	theme: ICON,
	settings: ICON,
	signout: ICON,
	shortcuts: ICON,
} as const;

describe("foldedActions", () => {
	it.each([
		[
			"wide desktop bar keeps every action",
			sizesWith(1100, 180, 320, EVERY_ICON),
			[],
		],
		[
			"exactly fits: six icons with gaps",
			sizesWith(380, 100, 32, EVERY_ICON),
			[],
		],
		[
			"one pixel short: only shortcuts folds, with no menu",
			sizesWith(379, 100, 32, EVERY_ICON),
			["shortcuts"],
		],
		[
			"five icons fit without a menu, so only shortcuts folds",
			sizesWith(356, 100, 32, EVERY_ICON),
			["shortcuts"],
		],
		[
			"sign out and settings fold while three stay, with the menu",
			sizesWith(300, 100, 32, EVERY_ICON),
			["settings", "signout", "shortcuts"],
		],
		[
			"phone, board, long heading: keeps notifications and theme",
			sizesWith(358, 183, 32, {
				notifications: ICON,
				theme: ICON,
				settings: ICON,
				signout: ICON,
			}),
			["settings", "signout"],
		],
		[
			"zero-width actions are skipped and leave no gap",
			sizesWith(358, 183, 32, {
				notifications: ICON,
				theme: ICON,
				signout: ICON,
			}),
			[],
		],
	] as const)("%s", (_name, sizes, folded) => {
		expect(foldedActions(sizes)).toEqual(new Set(folded));
	});

	it("keeps the keep order: a folded music takes the actions after it", () => {
		const folded = foldedActions(
			sizesWith(358, 183, 32, {
				notifications: ICON,
				theme: ICON,
				music: ICON,
				settings: ICON,
				signout: ICON,
			})
		);
		expect(folded).toEqual(new Set(["music", "settings", "signout"]));
	});
});

describe("foldedActions, theme before music", () => {
	it("keeps the theme button longer than the music button", () => {
		// 358 - 183 - 32 - 16 = 127: two actions and the menu take 112.
		const folded = foldedActions(
			sizesWith(358, 183, 32, {
				notifications: ICON,
				theme: ICON,
				music: ICON,
				signout: ICON,
			})
		);
		expect(folded).toEqual(new Set(["music", "signout"]));
	});
});

describe("needsMenu", () => {
	it("is false when only shortcuts is folded", () => {
		expect(needsMenu(new Set<TopbarActionId>(["shortcuts"]))).toBe(false);
	});

	it("is true once any other action is folded", () => {
		expect(needsMenu(new Set<TopbarActionId>(["signout"]))).toBe(true);
	});

	it("is false when nothing is folded", () => {
		expect(needsMenu(new Set<TopbarActionId>())).toBe(false);
	});
});
