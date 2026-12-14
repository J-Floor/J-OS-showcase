import { Show } from "solid-js";

import type { PageCardRecord } from "../../../../../convex/cli/heldCard.ts";
import type { PerkRequestStatus } from "../../../../../convex/lib/perks.ts";
import {
	type CliCards,
	cliModeOf,
	heldNameOf,
	valuesOf,
} from "../../../../shared/entity/cardEntry.ts";
import { isShown } from "../../../../shared/entity/cardMode.tsx";
import {
	type PerkRequestCardField,
	PerkRequestNoteRow,
	PerkRequestPerkRow,
	PerkRequestStatusRow,
} from "../RequestDetails.tsx";

/** A perk request's held call: the rows for the fields the call holds, read-only. The perk's name is
 *  the server's name for `perkId`, shown as the sheet's perk row shows it. */
function PerkRequestCard(props: { record: PageCardRecord }) {
	function mode() {
		return cliModeOf<PerkRequestCardField>(props.record);
	}
	function values(): {
		perkId?: string;
		note?: string;
		status?: PerkRequestStatus;
	} {
		return valuesOf(props.record);
	}
	/** A field's value when the mode shows it and the call holds it (a value, or a before value). */
	function heldValue<Value>(
		name: PerkRequestCardField,
		value: Value | undefined
	): Value | undefined {
		return isShown(mode(), name) ? value : undefined;
	}
	function perkName() {
		return heldValue(
			"perkId",
			heldNameOf(props.record.names, values().perkId)
		);
	}
	return (
		<>
			<Show when={perkName()}>
				{(name) => (
					<PerkRequestPerkRow content={<span>{name()}</span>} />
				)}
			</Show>
			<Show when={heldValue("note", values().note)}>
				{(note) => <PerkRequestNoteRow note={note()} />}
			</Show>
			<Show when={heldValue("status", values().status)}>
				{(status) => (
					<PerkRequestStatusRow mode={mode()} status={status()} />
				)}
			</Show>
		</>
	);
}

export const PERK_REQUEST_CLI_CARDS: CliCards = {
	"perks.request": PerkRequestCard,
	"perks.decide": PerkRequestCard,
};
