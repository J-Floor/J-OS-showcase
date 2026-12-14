import type { EnumOption } from "@j-os/design-system";

import type {
	StatusFact,
	StatusFlag,
	Tone,
} from "../../../convex/lib/derive.ts";
import {
	BOARD_STEPS,
	type BoardStepId,
} from "../../../convex/lib/onboardingSteps.ts";
import { STAGE_LABEL, TIER_LABEL } from "../../../convex/lib/statusLabel.ts";
import {
	formatDateOnly,
	guestChosenIso,
	isoToUtcMidnight,
	SITE_TIMEZONE,
} from "../../../convex/lib/time.ts";
import { ICONS } from "../icons.ts";

/**
 * Every user-facing word for a person's lifecycle status, in one file.
 *
 * `convex/lib/derive.ts` decides what is true; this decides how it reads. The
 * split is deliberate: wording changes should not need a backend deploy, and
 * the machine's rules should be reviewable without wading through prose. Both
 * the table's Flags column and the sheet's Status section render from here, so
 * they still cannot word the same fact two different ways.
 */

const AGREEMENT_NAME: Record<"guest" | "member", string> = {
	guest: "Guest agreement",
	member: "Member agreement",
};

/**
 * What an outstanding board step reads as in the Flags column. The board's own
 * checklist wording ("Add to WhatsApp group") is an instruction; a flag has to
 * be a statement of what is missing.
 */
const BOARD_TASK_PENDING: Record<BoardStepId, string> = {
	whatsapp: "Not added to WhatsApp group",
};

/** Who flipped the door override. Degrades when the name is unresolved. */
function byWhom(actorName: string | undefined): string {
	return actorName ?? "the board";
}

/**
 * When they entered their current state, worded as an answer to "since when".
 *
 * A point in time, not a duration: under the "State since" label, "Today" and
 * "3 days ago" both read as sentences, where a bare "3 days" would not.
 */
function sinceLabel(days: number): string {
	if (days <= 0) return "Today";
	return days === 1 ? "Yesterday" : `${String(days)} days ago`;
}

/**
 * A flag as it appears in the table, where it stands alone in a cell with no
 * label beside it — so each one is a complete statement. Contrast
 * {@link factLine}, where the label carries half the meaning.
 */
export function flagLabel(flag: StatusFlag): string {
	switch (flag.id) {
		case "agreement_missing":
			return `${AGREEMENT_NAME[flag.variant]} not signed`;
		case "board_task_pending":
			return BOARD_TASK_PENDING[flag.step];
		// "Door forced open by X" read as though the physical door were
		// standing open, when it means X can get in regardless of the rules.
		// The sheet solved this with a "Door access" label carrying half the
		// sentence; a flag has no label to lean on, so "Door access" has to be
		// part of the flag's own words. "Blocked by X" still reads fine on its
		// own, matching the sheet's Status line; the always-on case puts the
		// actor in parentheses instead, exactly as the sheet's "Allowed
		// forever (X)" does.
		case "door_suspended":
			return `Door access blocked by ${byWhom(flag.actorName)}`;
		case "door_forced_open":
			return `Door access always on (${byWhom(flag.actorName)})`;
	}
}

/**
 * Every flag the machine can raise, for the Flags column's filter. Written out
 * rather than derived, because a filter needs its options up front — before any
 * row has been seen — and a list built from the rows on screen quietly hides
 * the filter you most want ("show me everyone blocked") exactly when nobody
 * currently matches it.
 *
 * The wording is generic where a real flag names a person: the filter offers
 * "Door access blocked", the row says who blocked it. Kept word-for-word in
 * step with {@link flagLabel} minus the actor, so filtering by one of these
 * and reading a row that says something else never happens.
 */
export const FLAG_FILTER_OPTIONS: readonly EnumOption[] = [
	{ value: "agreement_missing", label: "Agreement not signed" },
	// One option per board step, worded as its row flag — a generic
	// "Board to-do outstanding" matched rows that said "Not added to
	// WhatsApp group", which is exactly the mismatch this list rules out.
	...BOARD_STEPS.map((step) => ({
		value: flagFilterValue({ id: "board_task_pending", step: step.id }),
		label: BOARD_TASK_PENDING[step.id],
	})),
	{ value: "door_suspended", label: "Door access blocked" },
	{ value: "door_forced_open", label: "Door access always on" },
];

/**
 * The value a flag files under in the Flags column filter: its id, plus the
 * step for a board task, so each board step is its own option.
 */
export function flagFilterValue(flag: StatusFlag): string {
	return flag.id === "board_task_pending"
		? `${flag.id}:${flag.step}`
		: flag.id;
}

/** Severity for a flag's badge. Only real problems are red. */
export function flagTone(flag: StatusFlag): Tone {
	switch (flag.id) {
		case "agreement_missing":
		case "door_suspended":
			return "error";
		// Board work outstanding, not a problem with the person — same weight
		// as a door left forced open.
		case "board_task_pending":
		case "door_forced_open":
			return "warning";
	}
}

type FactOf<Id extends StatusFact["id"]> = Extract<StatusFact, { id: Id }>;

const AGREEMENT_FACT: Record<
	FactOf<"agreement">["state"],
	Pick<FactLine, "value" | "tone">
> = {
	not_required: { value: "Not required" },
	signed: { value: "Signed", tone: "success" },
	missing: { value: "Not signed", tone: "error" },
};

const FORMER_FACT: Record<
	FactOf<"former">["reason"],
	Pick<FactLine, "value" | "tone">
> = {
	kicked: { value: "Kicked out", tone: "error" },
	left: { value: "Left voluntarily" },
};

const DOOR_FACT_TONE: Record<FactOf<"door">["state"], Tone | undefined> = {
	suspended: "error",
	forced_open: "warning",
	open: undefined,
	closed: undefined,
};

/** The door line's tone, or no key at all where the state has none. */
function doorFactTone(state: FactOf<"door">["state"]): { tone?: Tone } {
	const tone = DOOR_FACT_TONE[state];
	return tone === undefined ? {} : { tone };
}

const DOOR_FACT_VALUE: Record<
	FactOf<"door">["state"],
	(fact: FactOf<"door">) => string
> = {
	suspended: (fact) => `Blocked by ${byWhom(fact.actorName)}`,
	// Not "forced by X": that said who did it but not what it costs. The
	// override never expires, so this person keeps getting in long after their
	// membership ends. "Forever" is the part worth reading; the actor is the
	// footnote.
	forced_open: (fact) => `Allowed forever (${byWhom(fact.actorName)})`,
	open: () => "Allowed",
	closed: () => "Not allowed",
};

/** "Door: Open" read as a statement about the building. This line is about one
 *  person: whether the lock lets THEM in right now. */
function doorFactValue(fact: FactOf<"door">): string {
	return DOOR_FACT_VALUE[fact.state](fact);
}

export type FactLine = {
	icon: string;
	label: string;
	value: string;
	/** Set only where the value is worth colouring; most lines read as plain
	 *  text so the section stays a list rather than a wall of pills. */
	tone?: Tone;
};

/**
 * A fact as one labelled line. The value never repeats its own label — "Agreement /
 * Not signed", not "Agreement / Member agreement not signed".
 */
export function factLine(fact: StatusFact): FactLine {
	switch (fact.id) {
		case "role":
			return {
				icon: ICONS.role,
				label: "Role",
				value: TIER_LABEL[fact.tier],
			};
		case "state":
			return {
				icon: ICONS.status,
				label: "State",
				value: STAGE_LABEL[fact.stage],
				tone: fact.tone,
			};
		case "since":
			// "Since" alone did not say since WHAT. This line always sits
			// directly under "State", and that is exactly what it dates — so
			// the label names it rather than leaving the reader to infer the
			// pairing from the layout.
			return {
				icon: ICONS.time,
				label: "State since",
				value: sinceLabel(fact.days),
			};
		case "agreement":
			return {
				icon: ICONS.agreement,
				label: "Agreement",
				...AGREEMENT_FACT[fact.state],
			};
		case "door":
			// "Door: Open" read as a statement about the building. This line is
			// about one person: whether the lock lets THEM in right now.
			return {
				icon: ICONS.door,
				label: "Door access",
				value: doorFactValue(fact),
				...doorFactTone(fact.state),
			};
		case "access_until":
			// No tone: the State line already says "Expired" when this date has
			// passed, and colouring both makes one expiry look like two
			// problems.
			return {
				icon: "event_busy",
				label: "Access until",
				// Site-zone chosen END day, matching AccessUntilControl — not the
				// admin's browser zone. `guestChosenIso` handles the three
				// encodings (absent local, 00:00:01 end-of-day-exclusive, or a
				// preserved arbitrary instant); the result is a plain YYYY-MM-DD
				// rendered short via the date-only formatter.
				value: formatDateOnly(
					isoToUtcMidnight(
						guestChosenIso(fact.local, fact.at, SITE_TIMEZONE)
					)
				),
			};
		case "former":
			return {
				icon: ICONS.departed,
				label: "How they left",
				...FORMER_FACT[fact.reason],
			};
	}
}
