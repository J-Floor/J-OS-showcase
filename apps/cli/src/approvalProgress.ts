// How the calls of an approved request are shown: a live list in a TTY, plain lines otherwise.
import { Listr } from "listr2";

import { DONE_MESSAGE, type ItemOutcome } from "./approvalMachine.ts";
import { FAILURE_MARK, printable, SUCCESS_MARK } from "./present.ts";
import { touchedLine } from "./touched.ts";

/** Runs the calls one after another. `runOne` never throws: a failed call returns an outcome. */
export type ItemRunner = (
	labels: readonly string[],
	runOne: (index: number) => Promise<ItemOutcome>
) => Promise<void>;

/**
 * One line for a call: ✔ with its label, or ✖ with its label and why. A note such as "already ran" is shown.
 * The label and the message name app records, so both are printable: no line break, no tag.
 */
export function outcomeLine(outcome: ItemOutcome): string {
	const label = printable(outcome.label);
	if (!outcome.ok)
		return `${FAILURE_MARK} ${label}: ${printable(outcome.message)}`;
	// A call that changed a record reads as that record's line; one that named none keeps its call label.
	if (outcome.touched !== undefined) return touchedLine(outcome.touched);
	return outcome.message === DONE_MESSAGE
		? `${SUCCESS_MARK} ${label}`
		: `${SUCCESS_MARK} ${label}: ${printable(outcome.message)}`;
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
			title: printable(label),
			task: async (_context: unknown, task: { title: string }) => {
				const outcome = await runOne(index);
				if (outcome.ok) {
					if (outcome.message !== DONE_MESSAGE)
						task.title = `${printable(label)}: ${printable(outcome.message)}`;
					return;
				}
				// tsgolint-disable-next-line no-throw -- listr marks a row failed only when its task throws; the outcome is already recorded
				throw new Error(printable(outcome.message));
			},
		})),
		{ concurrent: false, exitOnError: false }
	);
	await tasks.run();
}
