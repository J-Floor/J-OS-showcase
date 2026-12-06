// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

import { ACCESS_TIERS } from "../../convex/lib/roles.ts";

import { defineAbilityFor, type Role } from "./ability.tsx";

const ROLES: Role[] = [...ACCESS_TIERS, "none"];
const BOARD = ["board", "admin"];
const CORE_AND_BOARD = ["core", "board", "admin"];
const COMMUNITY = ["guest", "member", "core", "board", "admin"];
const ACCESS = [...COMMUNITY, "staff"];
const NOBODY: string[] = [];

function byName(first: string, second: string): number {
	return first.localeCompare(second);
}

/**
 * What the hand-written ability granted before the permission table, for
 * every action on every subject it knew. CASL treats `manage` as every
 * action, so a `manage` grant answers `create` and `view` too.
 */
const LEGACY: Record<"view" | "manage" | "create", Record<string, string[]>> = {
	view: {
		Community: ACCESS,
		Applications: BOARD,
		Members: BOARD,
		Guests: BOARD,
		Space: ACCESS,
		SpaceInfo: COMMUNITY,
		Events: COMMUNITY,
		Notifications: COMMUNITY,
		Tasks: CORE_AND_BOARD,
		Inventory: BOARD,
		Analytics: BOARD,
		Perks: COMMUNITY,
		App: ACCESS,
	},
	manage: {
		Community: BOARD,
		Applications: BOARD,
		Members: BOARD,
		Guests: BOARD,
		Space: BOARD,
		SpaceInfo: NOBODY,
		Events: BOARD,
		Notifications: NOBODY,
		Tasks: CORE_AND_BOARD,
		Inventory: BOARD,
		Analytics: NOBODY,
		Perks: BOARD,
	},
	create: {
		Community: BOARD,
		Applications: BOARD,
		Members: BOARD,
		Guests: BOARD,
		Space: BOARD,
		SpaceInfo: NOBODY,
		Events: BOARD,
		Notifications: NOBODY,
		Tasks: CORE_AND_BOARD,
		Inventory: BOARD,
		Analytics: NOBODY,
		Perks: BOARD,
	},
};

describe("the ability grants what it always granted", () => {
	for (const [action, subjects] of Object.entries(LEGACY))
		for (const [subject, roles] of Object.entries(subjects))
			it(`${action} ${subject}`, () => {
				const granted = ROLES.filter((role) =>
					defineAbilityFor(role).can(
						action as "view",
						subject as "Community"
					)
				);
				expect(granted.toSorted(byName)).toEqual(
					[...roles].sort(byName)
				);
			});
});
