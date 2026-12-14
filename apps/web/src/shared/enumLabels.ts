import { invariant } from "@j-os/result";

import { enumLabelsOf } from "../../convex/lib/enumLabels.ts";

/** The labels for an enum's values, from the server's one map of enum labels
 *  (`convex/lib/enumLabels.ts`). Every enum the web labels has an entry there,
 *  so a missing one is a build bug, not a value the page can show. */
export function labelsFor<Value extends string>(
	values: readonly Value[]
): Record<Value, string> {
	const labels = enumLabelsOf(values);
	invariant(labels !== undefined, `No label set for ${values.join(", ")}`);
	return Object.fromEntries(
		values.map((value) => [value, labels[value]])
	) as Record<Value, string>;
}

/** Select options from a label map, in the map's own key order. */
export function optionsFor<Value extends string>(
	labels: Readonly<Record<Value, string>>
): { value: Value; label: string }[] {
	return (Object.keys(labels) as Value[]).map((value) => ({
		value,
		label: labels[value],
	}));
}
