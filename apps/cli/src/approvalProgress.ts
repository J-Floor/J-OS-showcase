// How the calls of an approved request are shown: a live list in a TTY, plain lines otherwise.
import { Listr } from "listr2";

import { DONE_MESSAGE, type ItemOutcome } from "./approvalMachine.ts";

const SUCCESS_MARK = "✔";
const FAILURE_MARK = "✖";

/** Runs the calls one after another. `runOne` never throws: a failed call returns an outcome. */
export type ItemRunner = (
	labels: readonly string[],
	runOne: (index: number) => Promise<ItemOutcome>
) => Promise<void>;

/** One line for a call: ✔ with its label, or ✖ with its label and why. A note such as "already ran" is shown. */
export function outcomeLine(outcome: ItemOutcome): string {
	if (!outcome.ok)
		return `${FAILURE_MARK} ${outcome.label}: ${outcome.message}`;
	return outcome.message === DONE_MESSAGE
		? `${SUCCESS_MARK} ${outcome.label}`
		: `${SUCCESS_MARK} ${outcome.label}: ${outcome.message}`;
}

/** One plain line per call, as each finishes. */
export function plainRunner(progress: (line: string) => void): ItemRunner {
	return async (labels, runOne) => {
		for (const index of labels.keys())
			progress(outcomeLine(await runOne(index)));
	};
}

/** A live list with one row per call. A failed row shows its message and the rest still run. */
export async function listrRunner(
	labels: readonly string[],
	runOne: (index: number) => Promise<ItemOutcome>
): Promise<void> {
	const tasks = new Listr(
		labels.map((label, index) => ({
			title: label,
			task: async (_context: unknown, task: { title: string }) => {
				const outcome = await runOne(index);
				if (outcome.ok) {
					if (outcome.message !== DONE_MESSAGE)
						task.title = `${label}: ${outcome.message}`;
					return;
				}
				// tsgolint-disable-next-line no-throw -- listr marks a row failed only when its task throws; the outcome is already recorded
				throw new Error(outcome.message);
			},
		})),
		{ concurrent: false, exitOnError: false }
	);
	await tasks.run();
}
