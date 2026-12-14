// The words a person's status headline reads: the tier and the stage, as the board reads them.
// The web's lifecycle copy (`src/shared/log/lifecycleCopy.ts`) and the CLI read them from here
// through the `statusLabel` a row carries, so the word is written once.
import type { PersonStatus } from "./derive.ts";
import type { Stage, Tier } from "./lifecycleTypes.ts";

export const TIER_LABEL: Record<Tier, string> = {
	// The machine calls this tier `prospect`; the board calls these people
	// applicants, which is also what the tab they sit under is called. The
	// stored value is unchanged.
	prospect: "Applicant",
	guest: "Guest",
	member: "Member",
	core: "Core member",
	board: "Board",
	admin: "Admin",
	staff: "Staff",
	former: "Former",
	visitor: "Visitor",
};

export const STAGE_LABEL: Record<Stage, string> = {
	unverified: "Unverified",
	verified: "Verified",
	queued: "In queue",
	denied: "Denied",
	onboarding: "Onboarding",
	active: "Active",
	expired: "Expired",
};

/** "Member · Active" — the one-line summary of a whole status. */
export function headline(status: PersonStatus): string {
	return `${TIER_LABEL[status.tier]} · ${STAGE_LABEL[status.stage]}`;
}
