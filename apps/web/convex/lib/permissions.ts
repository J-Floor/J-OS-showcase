import type { Tier } from "./lifecycleTypes.ts";
import {
	ACCESS_TIERS,
	BOARD_LEVEL,
	COMMUNITY_TIERS,
	CORE_AND_BOARD,
} from "./roles.ts";

type PermissionTable = Record<string, Record<string, readonly Tier[]>>;

/**
 * Who may do what, by tier: the one table behind both the backend gate
 * (`can(action).the(subject)` in `lib/functions.ts`) and the app's CASL
 * ability (`src/lib/ability.tsx`), so the two cannot drift.
 *
 * `Community` is the community page; `Applications`, `Members` and `Guests`
 * are its board tabs. `Space` is the space page (the door for everyone with
 * access); `SpaceInfo` is its Wi-Fi, occupancy and house rules. `App` is what
 * every signed-in person does with their own account and session.
 */
export const PERMISSIONS = {
	view: {
		Community: ACCESS_TIERS,
		Applications: BOARD_LEVEL,
		Members: BOARD_LEVEL,
		Guests: BOARD_LEVEL,
		Space: ACCESS_TIERS,
		SpaceInfo: COMMUNITY_TIERS,
		Events: COMMUNITY_TIERS,
		Notifications: COMMUNITY_TIERS,
		Tasks: CORE_AND_BOARD,
		Inventory: BOARD_LEVEL,
		Analytics: BOARD_LEVEL,
		Log: BOARD_LEVEL,
		Perks: COMMUNITY_TIERS,
		App: ACCESS_TIERS,
	},
	manage: {
		Community: BOARD_LEVEL,
		Applications: BOARD_LEVEL,
		Members: BOARD_LEVEL,
		Guests: BOARD_LEVEL,
		Space: BOARD_LEVEL,
		Events: BOARD_LEVEL,
		Tasks: CORE_AND_BOARD,
		Inventory: BOARD_LEVEL,
		Perks: BOARD_LEVEL,
		Cli: BOARD_LEVEL,
	},
	create: {
		Events: BOARD_LEVEL,
		Perks: BOARD_LEVEL,
	},
} as const satisfies PermissionTable;

export type Action = keyof typeof PERMISSIONS;
export type SubjectOf<ActionName extends Action> =
	keyof (typeof PERMISSIONS)[ActionName];
export type Subject = { [ActionName in Action]: SubjectOf<ActionName> }[Action];

const TABLE: PermissionTable = PERMISSIONS;

/** The tiers that may do `action` on `subject`. */
export function tiersFor<ActionName extends Action>(
	action: ActionName,
	subject: SubjectOf<ActionName> & string
): readonly Tier[] {
	return TABLE[action][subject];
}

/** Whether a person's tier may do an action on a subject:
 *  `isAllowed(context.viewer).to("manage").the("Perks")`. */
// tsgolint-disable-next-line unicorn-consistent-boolean-name -- isAllowed(person).to(a).the(s) is the approved sentence; the boolean is the.the() result
export function isAllowed(person: { tier: Tier }) {
	return {
		to: <ActionName extends Action>(action: ActionName) => ({
			the: (subject: SubjectOf<ActionName> & string): boolean =>
				tiersFor(action, subject).includes(person.tier),
		}),
	};
}

/** Every (action, subject, tiers) row of the table. */
export const PERMISSION_ENTRIES = Object.entries(TABLE).flatMap(
	([action, subjects]) =>
		Object.entries(subjects).map(([subject, tiers]) => ({
			action: action as Action,
			subject: subject as Subject,
			tiers,
		}))
);
