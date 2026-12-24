import { expect, test } from "vitest";

import {
	initialSubmission,
	submissionTransition,
	type SubmissionEvent,
	type SubmissionState,
} from "./submissionMachine.ts";

const sheet = { left: 10, top: -400, width: 860, height: 1340 };

const states = {
	writing: initialSubmission,
	writingAfterRefusal: {
		kind: "writing",
		showsErrors: true,
		problem: "No luck.",
	},
	submitting: { kind: "submitting" },
	folding: { kind: "folding", sheet },
	sent: { kind: "sent" },
} satisfies Record<string, SubmissionState>;

const events = {
	submitValid: { type: "submit", isValid: true },
	submitInvalid: { type: "submit", isValid: false },
	refused: { type: "refused", problem: "No luck." },
	acceptedMoving: { type: "accepted", sheet },
	acceptedStill: { type: "accepted", sheet: undefined },
	folded: { type: "folded" },
} satisfies Record<string, SubmissionEvent>;

type StateName = keyof typeof states;
type EventName = keyof typeof events;

const IMPOSSIBLE = "impossible";
type Expected = SubmissionState | typeof IMPOSSIBLE;
const withErrors = {
	kind: "writing",
	showsErrors: true,
	problem: null,
} as const;

// Every state name and every event name needs a row, so a new one is a
// compile error until its result is written here.
const expected: Record<StateName, Record<EventName, Expected>> = {
	writing: {
		submitValid: states.submitting,
		submitInvalid: withErrors,
		refused: IMPOSSIBLE,
		acceptedMoving: IMPOSSIBLE,
		acceptedStill: IMPOSSIBLE,
		folded: IMPOSSIBLE,
	},
	writingAfterRefusal: {
		submitValid: states.submitting,
		submitInvalid: withErrors,
		refused: IMPOSSIBLE,
		acceptedMoving: IMPOSSIBLE,
		acceptedStill: IMPOSSIBLE,
		folded: IMPOSSIBLE,
	},
	submitting: {
		submitValid: states.submitting,
		submitInvalid: states.submitting,
		refused: { ...withErrors, problem: "No luck." },
		acceptedMoving: states.folding,
		acceptedStill: states.sent,
		folded: IMPOSSIBLE,
	},
	folding: {
		submitValid: states.folding,
		submitInvalid: states.folding,
		refused: IMPOSSIBLE,
		acceptedMoving: IMPOSSIBLE,
		acceptedStill: IMPOSSIBLE,
		folded: states.sent,
	},
	sent: {
		submitValid: states.sent,
		submitInvalid: states.sent,
		refused: IMPOSSIBLE,
		acceptedMoving: IMPOSSIBLE,
		acceptedStill: IMPOSSIBLE,
		folded: states.sent,
	},
};

const rows = (Object.keys(expected) as StateName[]).flatMap((state) =>
	(Object.keys(expected[state]) as EventName[]).map(
		(event) =>
			[state, event, expected[state][event]] as [
				StateName,
				EventName,
				Expected,
			]
	)
);

test.each(rows)("%s, on %s", (state, event, want) => {
	if (want === IMPOSSIBLE) {
		expect(() =>
			submissionTransition(states[state], events[event])
		).toThrow(/Illegal/);
		return;
	}
	expect(submissionTransition(states[state], events[event])).toEqual(want);
});

test("an invalid resubmit after a refusal clears the refusal", () => {
	expect(
		submissionTransition(states.writingAfterRefusal, events.submitInvalid)
	).toEqual({ kind: "writing", showsErrors: true, problem: null });
});
