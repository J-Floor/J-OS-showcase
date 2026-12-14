import type { JSX } from "solid-js";

import type { PageCardRecord } from "../../../convex/cli/heldCard.ts";

import type { CardMode } from "./cardMode.tsx";

/** The `cli` mode a held record renders in. */
export function cliModeOf<Field extends string>(
	record: PageCardRecord
): Extract<CardMode<Field>, { kind: "cli" }> {
	// The server keys fields by the record's schema names.
	return {
		kind: "cli",
		fields: record.fields,
		before: record.before,
	} as Extract<CardMode<Field>, { kind: "cli" }>;
}

/** A held record's name for an id, when the record carries one. No id, or an id it does not name: none. */
export function heldNameOf(
	names: Readonly<Record<string, string>>,
	id: string | null | undefined
): string | undefined {
	return id !== undefined && id !== null && Object.hasOwn(names, id)
		? names[id]
		: undefined;
}

/** A held record's values, read as the document they name. The server keys `values` by the record's schema
 *  names but types them as `Value`: this is the one place that reading is asserted. */
export function valuesOf<Document>(record: PageCardRecord): Partial<Document> {
	return record.values as Partial<Document>;
}

/** A held command's card: renders one held record read-only. */
export type CliCard = (props: { record: PageCardRecord }) => JSX.Element;

/** The held commands a card module renders, by command id (`tasks.create`). */
export type CliCards = Readonly<Record<string, CliCard>>;

/** A module's CLI cards, loaded on demand: each loader imports one card module, and the cards merge. A
 *  module's `entity.ts` exposes this, so the approve page loads card code only when it opens. */
export function cliCardsFrom(
	...loaders: readonly (() => Promise<CliCards>)[]
): () => Promise<CliCards> {
	return async () => {
		const modules = await Promise.all(loaders.map((load) => load()));
		return modules.reduce<CliCards>(
			(all, cards) => ({ ...all, ...cards }),
			{}
		);
	};
}
