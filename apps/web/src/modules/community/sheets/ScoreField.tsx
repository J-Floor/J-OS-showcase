import { Kbd, morphPart, NumberInput } from "@j-os/design-system";
import { useContext } from "solid-js";

import type { Doc } from "../../../../convex/_generated/dataModel";
import { InlineError } from "../../../shared/InlineError.tsx";
import { CurrentPersonContext } from "../columns/applicationColumns.tsx";
import { useScoreSave } from "../columns/useScoreSave.ts";
import { personFields } from "../fields.ts";

import styles from "./ScoreField.module.scss";

/**
 * Score editor for the Applications sheet footer — the board sets an applicant's
 * (shared) score without leaving the sheet, above the decision buttons. The
 * number box commits once per finished edit, and only when it changed, so
 * opening the sheet never refetches the roster. Board-only, the same gate as the
 * roster's score cell.
 */
export function ScoreField(props: { person: Doc<"people"> }) {
	const currentPerson = useContext(CurrentPersonContext);
	const { save, display, error } = useScoreSave({
		personId: () => props.person._id,
		currentScore: () => props.person.board?.score,
		canScore: () => Boolean(currentPerson()),
	});

	return (
		<div class={styles.field}>
			{/* The number box itself (not the field around it) is what the
			    roster's Score cell flies into: it stays mounted while the
			    sheet is open. */}
			<NumberInput
				{...morphPart(personFields.score)}
				label="Score"
				min={0}
				max={11}
				disabled={!currentPerson()}
				disabledReason="Only board members can score applications"
				allowClearing
				value={display()}
				resetKey={props.person._id}
				onCommit={save}
			/>
			{/* Peek hint mirroring the roster's score cell: 0–9 is the score's
			    value range. `inline` shows it only while peeking (Alt). */}
			<Kbd label="0–9" inline class={styles.kbd} />
			<InlineError message={error()} />
		</div>
	);
}
