import { type CommitResult, useSaveTracker } from "@j-os/design-system";
import { useMutation } from "convex-solidjs";
import type { FunctionArgs } from "convex/server";
import { err, type Result } from "neverthrow";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { call, type ClientError } from "../../../lib/call.ts";
import { createActionError } from "../../../shared/createActionError.ts";
import { reportFirstSave } from "../../../shared/reportSave.ts";

const SCORE_FIELD = "score";

const SAVE_FAILED = "Could not save the score.";
const NOT_SCOREABLE = "Only board members can score applications";

/**
 * How a score reaches the server, shared by the roster's score cell and the
 * sheet's score field. The number box keeps the text being typed and commits
 * a finished edit through `save`, which answers with the save's Result: a
 * refusal makes the box revert to the server's score. Inside a sheet the save
 * reports to its save status.
 */
export function useScoreSave(options: {
	personId: () => Id<"people">;
	currentScore: () => number | undefined;
	canScore: () => boolean;
}) {
	const setScore = useMutation(api.applications.setScore);
	const tracked = useSaveTracker()?.track(SCORE_FIELD);
	const { error, trackResult } = createActionError(options.personId);

	function display(): string {
		const score = options.currentScore();
		return score === undefined ? "" : String(score);
	}

	/** Sends the write and reports it. The first attempt's Result is the
	 *  answer `save` returns; a Retry from the save status sends again.
	 *  `isShown` says the row is the one on screen: only its refusal may show
	 *  in this hook's error area. A refusal for a row the user has left goes
	 *  to the save status alone. */
	function send(
		args: FunctionArgs<typeof api.applications.setScore>,
		isShown: boolean
	): Promise<Result<unknown, ClientError>> {
		function attempt(): PromiseLike<Result<unknown, ClientError>> {
			const sent = call(setScore.mutateAsync(args), SAVE_FAILED).then<
				Result<unknown, ClientError>,
				never
			>((settled) => settled);
			return isShown ? trackResult(sent) : sent;
		}
		// The field shows its own refusal; a closed sheet needs no toast.
		return reportFirstSave(tracked, attempt, () => true);
	}

	/** Saves a finished edit to the row `key` names, the row the edit began on.
	 *  `null` clears the score. */
	function save(
		value: number | null,
		key: Id<"people"> | undefined
	): CommitResult {
		if (!options.canScore()) {
			return err({ message: NOT_SCOREABLE });
		}
		if (key === undefined) {
			return err({ message: SAVE_FAILED });
		}
		const isShown = key === options.personId();
		if (value === null) {
			// Clearing an unscored applicant is a no-op. The score shown belongs
			// to the current row only, so another row's clear is always sent.
			if (
				key === options.personId() &&
				options.currentScore() === undefined
			) {
				return undefined;
			}
			return send({ personId: key }, isShown);
		}
		return send({ personId: key, value }, isShown);
	}

	return { save, display, error };
}
