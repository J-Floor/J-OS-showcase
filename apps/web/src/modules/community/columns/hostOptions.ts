import type { EnumOption } from "@j-os/design-system";

import type { Doc } from "../../../../convex/_generated/dataModel";
import { shortNames } from "../../../../convex/lib/names.ts";
import type { BoardLevelPerson } from "../../../../convex/lib/personViews.ts";

/** A guest whose host is a legacy name string nobody has resolved to a host
 *  yet. One bucket, not one option per stale name. */
const UNRESOLVED_HOST = "__unresolved__";
/** A guest nobody is vouching for. */
const NO_HOST = "__none__";

type HostCandidate = Pick<BoardLevelPerson, "_id" | "firstName" | "lastName">;

/**
 * The "Hosted by" filter options: the people who may host (`people.listHosts`),
 * plus the two buckets a guest can fall into without one.
 *
 * Values are host IDs (board members or admins), not names, so a rename never
 * invalidates a saved filter and two people called Alan stay two options.
 * Labels come from {@link shortNames}, which only reaches for a surname
 * initial when it has to.
 *
 * The two synthetic buckets are last on purpose — they are states, not people,
 * and mixing them into the alphabetical run of names reads as though somebody
 * were called "Unassigned".
 */
export function hostOptions(hosts: readonly HostCandidate[]): EnumOption[] {
	const labels = shortNames(hosts);
	return [
		...hosts.map((member) => ({
			value: member._id,
			label: labels.get(member._id) ?? "—",
		})),
		{ value: UNRESOLVED_HOST, label: "Unresolved (imported)" },
		{ value: NO_HOST, label: "No host" },
	];
}

/** Which bucket a guest's host falls into, for the enum filter above. */
export function hostValue(
	row: Pick<Doc<"people">, "hostedById" | "hostedBy">
): string {
	if (row.hostedById !== undefined) return row.hostedById;
	return row.hostedBy === undefined ? NO_HOST : UNRESOLVED_HOST;
}
