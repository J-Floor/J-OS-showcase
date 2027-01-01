import type { Doc } from "../../_generated/dataModel";

import type { ActivityDetails } from "./details.ts";

export type FieldChange = Extract<ActivityDetails, { type: "fieldEdit" }>;

/** Fields whose before and after values the log keeps: short scalars that
 *  name, classify or date a thing. Any other field is logged as changed, with
 *  no values (free text, secrets, ids, arrays, objects). Each list is typed
 *  against its table, so a renamed or removed field fails to compile.
 *  Nested fields are never kept: `people.venture.name` is names-only, like
 *  any other object. */
export const FIELD_ALLOW_LIST = {
	people: [
		"email",
		"firstName",
		"lastName",
		"phone",
		"tier",
		"stage",
		"accessFrom",
		"accessUntil",
	] as const satisfies readonly (keyof Doc<"people">)[],
	perks: [
		"partner",
		"title",
		"category",
		"link",
		"validUntil",
	] as const satisfies readonly (keyof Doc<"perks">)[],
	events: [
		"name",
		"startsAt",
		"endsAt",
		"location",
		"link",
		"showOnTv",
		"showOnWebsite",
		"tvUntil",
		"tvStatus",
	] as const satisfies readonly (keyof Doc<"events">)[],
	itemCategories: [
		"name",
	] as const satisfies readonly (keyof Doc<"itemCategories">)[],
	itemTypes: ["name"] as const satisfies readonly (keyof Doc<"itemTypes">)[],
	items: ["assetTag"] as const satisfies readonly (keyof Doc<"items">)[],
	projects: [
		"name",
		"startDate",
		"endDate",
	] as const satisfies readonly (keyof Doc<"projects">)[],
	tasks: [
		"title",
		"status",
		"dueDate",
	] as const satisfies readonly (keyof Doc<"tasks">)[],
	tvSlides: [] as const satisfies readonly (keyof Doc<"tvSlides">)[],
	tvConfig: [
		"transition",
	] as const satisfies readonly (keyof Doc<"tvConfig">)[],
	wifiConfig: [] as const satisfies readonly (keyof Doc<"wifiConfig">)[],
};

type Scalar = string | number | boolean | null;

/** JSON with object keys sorted, so two equal objects compare equal whatever
 *  order their keys were written in. */
function stableStringify(value: unknown): string {
	return JSON.stringify(value, (_key, inner: unknown) =>
		inner !== null && typeof inner === "object" && !Array.isArray(inner)
			? Object.fromEntries(
					Object.entries(inner).toSorted(([left], [right]) =>
						left.localeCompare(right)
					)
				)
			: inner
	);
}

export function isScalar(value: unknown): value is Scalar {
	return (
		value === null ||
		typeof value === "string" ||
		typeof value === "number" ||
		typeof value === "boolean"
	);
}

/** The field changes of one write. `after` is the patch handed to `db.patch`:
 *  only the keys it names are compared, so an unnamed field is unchanged. A key
 *  set to `undefined` is a removal and reads as `null` after. A field absent
 *  from `before` reads as `null` before. A value that is not a scalar is
 *  logged as changed with no values. Keys starting with `_` are system fields
 *  and are skipped. */
function changeOf(
	field: string,
	old: Record<string, unknown>,
	next: Record<string, unknown>,
	allowed: readonly string[]
): FieldChange {
	const isKept =
		allowed.includes(field) &&
		isScalar(old[field] ?? null) &&
		isScalar(next[field] ?? null);
	if (!isKept) return { type: "fieldEdit", field };
	return {
		type: "fieldEdit",
		field,
		before: (old[field] ?? null) as Scalar,
		after: (next[field] ?? null) as Scalar,
	};
}

export function fieldChanges(
	table: keyof typeof FIELD_ALLOW_LIST,
	before: object,
	after: object
): FieldChange[] {
	const allowed: readonly string[] = FIELD_ALLOW_LIST[table];
	const old = before as Record<string, unknown>;
	const next = after as Record<string, unknown>;
	const changes: FieldChange[] = [];
	for (const field of Object.keys(next)) {
		if (
			field.startsWith("_") ||
			stableStringify(old[field]) === stableStringify(next[field])
		)
			continue;
		changes.push(changeOf(field, old, next, allowed));
	}
	return changes;
}

/** The details of one `*_updated` row: one change keeps its own values, several
 *  name only their fields. Callers log nothing when there are no changes. */
export function updateDetails(
	changes: readonly FieldChange[]
): FieldChange | { type: "fields"; fields: string[] } {
	const [only] = changes;
	if (changes.length === 1) return only;
	return { type: "fields", fields: fieldNames(changes) };
}

/** The names of the changed fields, with no values. */
export function fieldNames(changes: readonly FieldChange[]): string[] {
	return changes.map((change) => change.field);
}
