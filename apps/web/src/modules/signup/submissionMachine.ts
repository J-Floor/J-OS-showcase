import { machine } from "@j-os/machine";

/** Where the sheet of paper is on screen, in viewport pixels. */
export type SheetBox = {
	left: number;
	top: number;
	width: number;
	height: number;
};

export type SubmissionState =
	| { kind: "writing"; showsErrors: boolean; problem: string | null }
	| { kind: "submitting" }
	/** Accepted by the server; the sheet folds from `sheet` into the envelope. */
	| { kind: "folding"; sheet: SheetBox }
	| { kind: "sent" };

export type SubmissionEvent =
	| { type: "submit"; isValid: boolean }
	| { type: "refused"; problem: string }
	/** `sheet` is absent when nothing should move. */
	| { type: "accepted"; sheet: SheetBox | undefined }
	| { type: "folded" };

export const initialSubmission: SubmissionState = {
	kind: "writing",
	showsErrors: false,
	problem: null,
};

const submissionMachine = machine<SubmissionState, SubmissionEvent>({
	name: "application submission",
}).on({
	writing: {
		submit: (_state, event) =>
			event.isValid
				? { kind: "submitting" }
				: { kind: "writing", showsErrors: true, problem: null },
		refused: "impossible",
		accepted: "impossible",
		folded: "impossible",
	},
	submitting: {
		submit: "ignore",
		refused: (_state, event) => ({
			kind: "writing",
			showsErrors: true,
			problem: event.problem,
		}),
		accepted: (_state, event) =>
			event.sheet === undefined
				? { kind: "sent" }
				: { kind: "folding", sheet: event.sheet },
		folded: "impossible",
	},
	folding: {
		submit: "ignore",
		refused: "impossible",
		accepted: "impossible",
		folded: () => ({ kind: "sent" }),
	},
	sent: {
		submit: "ignore",
		refused: "impossible",
		accepted: "impossible",
		folded: "ignore",
	},
});

export const submissionTransition = submissionMachine.transition;
