import type { Accessor, JSX } from "solid-js";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import type { PageCardRecord } from "../../../../convex/cli/heldCard.ts";
import { displayName } from "../../../../convex/lib/names.ts";
import type { PerkRow } from "../../../../convex/perks.ts";
import { useBoardLevel } from "../../../shared/data/boardLevel.tsx";
import {
	type CliCard,
	type CliCards,
	cliModeOf,
	heldNameOf,
	valuesOf,
} from "../../../shared/entity/cardEntry.ts";
import { PerkReadOnlyRows } from "../PerkDetails.tsx";
import type { PerkField } from "../PerkEditor.tsx";

/** The empty values the perk create form starts from: a held create that
 *  does not pass one shows it empty. */
const EMPTY_PERK = {
	partner: "",
	title: "",
	terms: "",
};

/** The perk a held call shows: its values over the empty ones. The card has
 *  no row id (a held call names no saved perk), so the rows show no
 *  `resetKey`. One cast, the card's record shape. */
function heldPerkOf(record: PageCardRecord): Accessor<PerkRow> {
	// The server keys `values` by the record's schema names but types them as
	// `Value`, so the record's shape is asserted once here.
	const values = valuesOf<Doc<"perks">>(record);
	// A held perk has no `_id` or `_creationTime`: the rows never read them
	// (no `resetKey` in cli), so the partial perk is asserted to a PerkRow.
	return () => ({ ...EMPTY_PERK, ...values }) as PerkRow;
}

/** A held perk call: its text rows, only the fields the call names, and
 *  old → new for each changed field. Nothing commits from here. A contact
 *  shows its name from the board roster, else from the name the call holds. */
function PerkCliCard(props: Parameters<CliCard>[0]): JSX.Element {
	const boardLevel = useBoardLevel();
	function contactNameOf(contactId: Id<"people"> | null): string | undefined {
		if (contactId === null) return;
		const person = boardLevel
			.data()
			?.find((entry) => entry._id === contactId);
		return person
			? displayName(person)
			: heldNameOf(props.record.names, contactId);
	}
	return (
		<PerkReadOnlyRows
			perk={heldPerkOf(props.record)}
			mode={cliModeOf<PerkField>(props.record)}
			withTitle
			contactNameOf={contactNameOf}
		/>
	);
}

/** The perk commands a held call can make, each rendered by the perk card. */
export const PERK_CLI_CARDS: CliCards = {
	"perks.create": PerkCliCard,
	"perks.delete": PerkCliCard,
};
