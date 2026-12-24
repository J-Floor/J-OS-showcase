import type { Infer } from "convex/values";

import {
	FUNDING_STAGE_LABELS,
	PRODUCT_STAGE_LABELS,
	VERTICAL_LABELS,
} from "../../../convex/lib/ventureLabels.ts";
import type {
	fundingStage,
	productStage,
	vertical,
} from "../../../convex/schema.ts";
import { optionsFor } from "../enumLabels.ts";

// Option lists for the public sign-up form. The values are the Convex enums,
// inferred from their validators; the labels are the server's.

export type ProductStage = Infer<typeof productStage>;
export type FundingStage = Infer<typeof fundingStage>;
export type Vertical = Infer<typeof vertical>;

type Option<Value extends string> = { value: Value; label: string };

/** The label of the option holding `value`, else the raw value. */
export function optionLabel<Value extends string>(
	options: readonly { value: Value; label: string }[],
	value: Value
): string {
	return options.find((option) => option.value === value)?.label ?? value;
}

export const productStageOptions: Option<ProductStage>[] =
	optionsFor(PRODUCT_STAGE_LABELS);

export const fundingStageOptions: Option<FundingStage>[] =
	optionsFor(FUNDING_STAGE_LABELS);

// The labels are the server's (`convex/lib/ventureLabels.ts`): the CLI's argument
// labels and this form read the same text. Authored in any order: `verticalOptions`
// below is sorted by label at module load.
const verticalOptionsUnordered: Option<Vertical>[] =
	optionsFor(VERTICAL_LABELS);

/* oxlint-disable eslint/id-length -- conventional comparator parameter names */
/** Alphabetical by label, but "Other" always sorts last as a catch-all. */
function byVerticalLabel(a: Option<Vertical>, b: Option<Vertical>): number {
	if (a.value === "other") return 1;
	return b.value === "other" ? -1 : a.label.localeCompare(b.label);
}
/* oxlint-enable eslint/id-length -- conventional comparator parameter names */

/** The verticals as shown to users: sorted by label, "Other" pinned last. */
export const verticalOptions: Option<Vertical>[] = [
	...verticalOptionsUnordered,
].sort(byVerticalLabel);
