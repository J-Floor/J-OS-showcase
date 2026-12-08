import { DatePicker } from "@j-os/design-system";
import { err, type Result } from "neverthrow";
import { type JSX, createSignal } from "solid-js";

import type { Doc } from "../../../../convex/_generated/dataModel";
import { legalEvents } from "../../../../convex/lib/lifecycle.ts";
import {
	composeExpiry,
	guestChosenIso,
	minExpiryIso,
	SITE_TIMEZONE,
} from "../../../../convex/lib/time.ts";
import { useConfirm } from "../../../shared/confirm.tsx";
import { createActionError } from "../../../shared/createActionError.ts";
import { InlineError } from "../../../shared/InlineError.tsx";
import { useTriage } from "../actions/triage.ts";

import styles from "./AccessUntilControl.module.scss";

/** The confirm the control asks through. */
type ConfirmFunction = ReturnType<typeof useConfirm>;

/** The row an edit began on, recorded at its first input. */
type EditStart = {
	personId: Doc<"people">["_id"];
	name: string;
	value: number;
};

/** A refusal that shows nothing of its own: the field reverts to the window
 * the person has. */
const SILENT_REVERT = { message: "" };

/** Can this person's window be moved from where they stand? */
export function canExtendWindow(person: Doc<"people">): boolean {
	// No assertion: `tier` and `stage` are the schema's own unions, so the
	// template literal is already `StateId`.
	return legalEvents(`${person.tier}.${person.stage}`).includes(
		"EXTEND_WINDOW"
	);
}

/** The row a commit writes to, with its name and window. A commit for the
 * row on screen takes the shown row; one for another row (the sheet switched
 * without a blur) takes the row its edit began on, or nothing when that row
 * was not recorded: a refused commit then names no one. */
function editTarget(
	shown: EditStart,
	started: EditStart | undefined,
	key: Doc<"people">["_id"] | undefined
): EditStart | undefined {
	if (key === undefined || key === shown.personId) return shown;
	return started?.personId === key ? started : undefined;
}

/** The confirm for a move of the window: shortening puts the key out of
 * service on a date the person did not expect, so it is worded and toned so. */
function askToMove(
	confirm: ConfirmFunction,
	target: EditStart,
	iso: string,
	until: number
): Promise<boolean> {
	const isShorter = until < target.value;
	return confirm({
		title: `Move ${target.name}'s access to ${iso}?`,
		message: isShorter
			? "Their key stops working on the new date, which is earlier than the one they have now."
			: "Their key keeps working until the new date. If their access had already run out, this puts them back in.",
		confirmLabel: isShorter ? "Shorten access" : "Extend access",
		tone: isShorter ? "danger" : "default",
	});
}

/**
 * A guest's access end date, editable.
 *
 * Dispatched as the machine's `EXTEND_WINDOW`, never as a field write. The date
 * is not just data: moving it reschedules the expiry job, and moving it forward
 * on an expired guest puts them back into `guest.active` (or back into
 * onboarding, if they never finished it). Patching `accessUntil` directly would
 * change the number and none of that — which is exactly the bypass the machine
 * exists to close.
 *
 * Confirmed like the door override, and for the same reason: this is who can
 * physically get into the building, and shortening a window locks someone out
 * on a date they were not expecting.
 */
export function AccessUntilControl(props: {
	personId: Doc<"people">["_id"];
	/** Current end of their window, epoch ms. */
	value: number;
	/** The live person doc's `accessUntilLocal`, if present. */
	accessUntilLocal?: string | undefined;
	name: string;
}): JSX.Element {
	const { extendWindow } = useTriage();
	const confirm = useConfirm();
	const [saving, setSaving] = createSignal(false);
	const { error, trackResult } = createActionError(() => props.personId);
	/** The person, name and window at the first input of the open edit. */
	let editStart: EditStart | undefined;

	/** Records the row the edit begins on. A row that is already recorded keeps
	 * its record, so a later input cannot overwrite the first one. */
	function recordEditStart(): void {
		if (editStart?.personId === props.personId) return;
		editStart = {
			personId: props.personId,
			name: props.name,
			value: props.value,
		};
	}

	/** A full date from the picker's group, committed on blur. An edit that
	 * began on another row (the sheet switched without a blur) is confirmed
	 * and written for the row it began on, never for the row on screen. */
	async function change(
		iso: string,
		key: Doc<"people">["_id"] | undefined
	): Promise<Result<unknown, { message: string }>> {
		const started = editStart;
		editStart = undefined;
		const target = editTarget(
			{ personId: props.personId, name: props.name, value: props.value },
			started,
			key
		);
		if (target === undefined) return err(SILENT_REVERT);
		// Clearing is not an extend. The machine has no "open-ended guest", and
		// ending access early is `KICK_OUT` / `MARK_LEFT` — both of which live
		// in the role dialog, where they say what they do.
		const until = composeExpiry(iso, SITE_TIMEZONE)?.utc ?? null;
		if (until === null || until === target.value || saving()) {
			return err(SILENT_REVERT);
		}
		setSaving(true);
		const isConfirmed = await askToMove(confirm, target, iso, until);
		if (!isConfirmed) {
			setSaving(false);
			return err(SILENT_REVERT);
		}
		const result = await trackResult(extendWindow(target.personId, until));
		setSaving(false);
		return result;
	}

	return (
		<>
			<DatePicker
				label="Access until"
				labelHidden
				required
				// Controlled by the server value: if the board cancels the dialog
				// or the mutation fails, the field snaps back to the window they
				// actually have rather than showing a date nobody agreed to.
				value={guestChosenIso(
					props.accessUntilLocal,
					props.value,
					SITE_TIMEZONE
				)}
				minIso={minExpiryIso(SITE_TIMEZONE)}
				resetKey={props.personId}
				onValueChange={recordEditStart}
				onCommit={change}
				class={styles.picker}
			/>
			<InlineError message={error()} />
		</>
	);
}
