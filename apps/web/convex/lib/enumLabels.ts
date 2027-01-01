// The labels an enum value reads as in the CLI and on the approve page. A literal-union arg's
// members carry these labels in the manifest, so the CLI never guesses a label from the raw value.
// A field name's labels (`FIELD_LABEL_SETS`) read its stored values in the CLI's output.
// One enum has one entry: a literal union takes the entry whose keys are exactly its values, so a
// new enum needs its entry here and a test (`enumLabels.test.ts`) fails until it has one.
import { invariant } from "@j-os/result";

import { CATEGORY_INFO } from "../notify/categories.ts";

import { OUTCOME_LABEL, SLOT_LABEL } from "./activity/titles.ts";
import { JOB_OUTCOME_LABEL } from "./jobNames.ts";
import { PERK_CATEGORY_LABELS, PERK_REQUEST_STATUS_LABELS } from "./perks.ts";
import { STAGE_LABEL, TIER_LABEL } from "./statusLabel.ts";
import {
	FUNDING_STAGE_LABELS,
	PRODUCT_STAGE_LABELS,
	VERTICAL_LABELS,
} from "./ventureLabels.ts";

export type EnumLabels = Readonly<Record<string, string>>;

const TASK_STATUS_LABELS = {
	backlog: "Backlog",
	in_progress: "In progress",
	done: "Done",
} as const;

const SUGGESTION_STATUS_LABELS = {
	pending: "Pending",
	approved: "Approved",
	done: "Done",
	rejected: "Rejected",
} as const;

const SUGGESTION_KIND_LABELS = {
	event: "Event",
	congrats: "Congrats",
	opinion: "Opinion",
} as const;

const MODULE_LABELS = {
	people: "People",
	door: "Door",
	perks: "Perks",
	events: "Events",
	inventory: "Inventory",
	tasks: "Tasks",
	tv: "TV",
	space: "Wi-Fi",
	chat: "Chat",
	cli: "CLI",
	system: "Jobs",
} as const;

const PAGE_LABELS = {
	community: "Community",
	space: "Space",
	events: "Events",
	perks: "Perks",
	inventory: "Inventory",
	tasks: "Tasks",
	system: "System",
} as const;

const SIDE_LABELS = { about: "About", by: "By", both: "About and by" } as const;

const DAYS_LABELS = {
	7: "Last 7 days",
	30: "Last 30 days",
	90: "Last 90 days",
} as const;

const NOTIFICATION_CATEGORY_LABELS = Object.fromEntries(
	Object.entries(CATEGORY_INFO).map(([category, info]) => [
		category,
		info.label,
	])
);

const BOARD_TIER_LABELS = {
	member: TIER_LABEL.member,
	core: TIER_LABEL.core,
	board: TIER_LABEL.board,
	admin: TIER_LABEL.admin,
	staff: TIER_LABEL.staff,
} as const;

/** Every enum with labels, by its values. */
const ENUM_LABEL_SETS: readonly EnumLabels[] = [
	TASK_STATUS_LABELS,
	SUGGESTION_STATUS_LABELS,
	SUGGESTION_KIND_LABELS,
	MODULE_LABELS,
	PAGE_LABELS,
	SIDE_LABELS,
	DAYS_LABELS,
	NOTIFICATION_CATEGORY_LABELS,
	BOARD_TIER_LABELS,
	PRODUCT_STAGE_LABELS,
	FUNDING_STAGE_LABELS,
	VERTICAL_LABELS,
	PERK_CATEGORY_LABELS,
	PERK_REQUEST_STATUS_LABELS,
];

/** The label sets a field's stored values read as, by field name. A field name can cover more than one enum
 *  (`status` is a task's, a suggestion's and a perk request's), so its labels are the union of its sets.
 *  An enum field with no entry here prints its stored word. */
const FIELD_LABEL_SETS: Readonly<Record<string, readonly EnumLabels[]>> = {
	category: [PERK_CATEGORY_LABELS],
	days: [DAYS_LABELS],
	fundingStage: [FUNDING_STAGE_LABELS],
	module: [MODULE_LABELS],
	outcome: [OUTCOME_LABEL, JOB_OUTCOME_LABEL],
	productStage: [PRODUCT_STAGE_LABELS],
	slot: [SLOT_LABEL],
	stage: [STAGE_LABEL],
	status: [
		TASK_STATUS_LABELS,
		SUGGESTION_STATUS_LABELS,
		PERK_REQUEST_STATUS_LABELS,
	],
	tier: [TIER_LABEL],
	vertical: [VERTICAL_LABELS],
};

/** The labels of a field's stored values, merged across its label sets. Fails when two sets label one value
 *  differently. Undefined when the field has no label sets. */
export function fieldLabelsOf(field: string): EnumLabels | undefined {
	if (!Object.hasOwn(FIELD_LABEL_SETS, field)) return undefined;
	const merged = new Map<string, string>();
	const sets = FIELD_LABEL_SETS[field] ?? [];
	for (const labels of sets)
		for (const [value, label] of Object.entries(labels)) {
			const seen = merged.get(value);
			invariant(
				seen === undefined || seen === label,
				`field ${field}: ${value} has two labels, "${seen}" and "${label}"`
			);
			merged.set(value, label);
		}
	return Object.fromEntries(merged);
}

function sameValues(labels: EnumLabels, values: readonly string[]): boolean {
	const keys = Object.keys(labels).sort();
	const sorted = [...values].sort();
	return (
		keys.length === sorted.length &&
		keys.every((key, index) => key === sorted[index])
	);
}

/** The labels of an enum whose values are exactly these, or undefined when no entry has them. */
export function enumLabelsOf(
	values: readonly string[]
): EnumLabels | undefined {
	return ENUM_LABEL_SETS.find((labels) => sameValues(labels, values));
}
