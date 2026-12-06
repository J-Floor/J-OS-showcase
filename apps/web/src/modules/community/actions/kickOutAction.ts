import type { PersonRow } from "../../../../convex/people.ts";
import type {
	ActionDescriptor,
	ActionOutcome,
} from "../../../shared/actions/shortcuts.ts";
import { useConfirm } from "../../../shared/confirm.tsx";
import { ICONS } from "../../../shared/icons.ts";

import { decidedBy } from "./decidedBy.ts";
import { kickOutPrompt, type KickOutKind } from "./kickOutPrompt.ts";
import { settleRosterAction } from "./RosterActionError.tsx";
import { useTriage } from "./triage.ts";
import { useTriageBatch } from "./triageBatch.ts";

/**
 * The "Kick out" row action (`K`), shared by the Members and Guests tabs: one
 * confirm wording, one letter, and the backend's decision for each row. Over
 * checked rows it asks once, worded for the count.
 */
export function useKickOutAction(
	kind: KickOutKind
): ActionDescriptor<PersonRow> {
	const triage = useTriage();
	const confirm = useConfirm();
	const scope = kind === "guest" ? "guests" : "members";
	const batch = useTriageBatch(scope);

	async function kickOut(person: PersonRow): Promise<ActionOutcome> {
		if (await confirm(kickOutPrompt(kind, person)))
			return settleRosterAction(
				scope,
				person._id,
				triage.kickOut(person._id)
			);
	}

	return {
		id: "kick",
		label: "Kick out",
		icon: ICONS.kickOut,
		hotkey: "K",
		...decidedBy("kickOut"),
		run: (person) => kickOut(person),
		runBatch: (people) =>
			batch(
				people,
				(ids) => triage.moveMany(ids, { type: "KICK_OUT" }),
				kickOutPrompt(kind, people.length)
			),
	};
}
