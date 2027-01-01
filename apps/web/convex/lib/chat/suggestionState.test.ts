import { err, ok } from "neverthrow";
import { describe, expect, it } from "vitest";

import type { Doc } from "../../_generated/dataModel";

import {
	stateOf,
	storedAs,
	type SuggestionEvent,
	type SuggestionState,
	transition,
} from "./suggestionState.ts";

const UNTIL = 1_000;
const EVENTS = {
	update: { type: "update" },
	approve: { type: "approve" },
	approveOnTv: { type: "approve", tvUntil: UNTIL },
	reject: { type: "reject" },
	markDone: { type: "markDone" },
	delete: { type: "delete" },
	tickBefore: { type: "tick", now: UNTIL - 1 },
	tickAt: { type: "tick", now: UNTIL },
} as const satisfies Record<string, SuggestionEvent>;
type EventName = keyof typeof EVENTS;

const NEW_EVENT: SuggestionState = { kind: "pending", about: "newEvent" };
const EVENT_CHANGE: SuggestionState = { kind: "pending", about: "eventChange" };
const SLIDE: SuggestionState = { kind: "pending", about: "slide" };
const BECAME_EVENT: SuggestionState = { kind: "becameEvent" };
const APPROVED: SuggestionState = { kind: "approved" };
const ON_TV: SuggestionState = { kind: "onTv", until: UNTIL };
const OFF_TV: SuggestionState = { kind: "offTv", until: UNTIL };
const REJECTED: SuggestionState = { kind: "rejected" };
const DONE: SuggestionState = { kind: "done" };
const DELETED: SuggestionState = { kind: "deleted" };

const DECIDED = "SuggestionAlreadyDecided";
const WRONG = "SuggestionWrongKind";

/** What every event does to a decided suggestion, but for the listed ones. */
function decided(
	state: SuggestionState,
	other: Partial<Record<EventName, SuggestionState>> = {}
) {
	return {
		update: DECIDED,
		approve: DECIDED,
		approveOnTv: DECIDED,
		reject: DECIDED,
		markDone: DECIDED,
		delete: WRONG,
		tickBefore: state,
		tickAt: state,
		...other,
	} as const;
}

function pending(
	state: SuggestionState,
	other: {
		approve: SuggestionState;
		approveOnTv: SuggestionState;
		markDone: SuggestionState | typeof WRONG;
	}
) {
	return {
		update: state,
		reject: REJECTED,
		delete: WRONG,
		tickBefore: state,
		tickAt: state,
		...other,
	} as const;
}

const TABLE: [
	SuggestionState,
	Record<EventName, SuggestionState | typeof DECIDED | typeof WRONG>,
][] = [
	[
		NEW_EVENT,
		pending(NEW_EVENT, {
			approve: BECAME_EVENT,
			approveOnTv: BECAME_EVENT,
			markDone: WRONG,
		}),
	],
	[
		EVENT_CHANGE,
		pending(EVENT_CHANGE, {
			approve: BECAME_EVENT,
			approveOnTv: BECAME_EVENT,
			markDone: DONE,
		}),
	],
	[
		SLIDE,
		pending(SLIDE, {
			approve: APPROVED,
			approveOnTv: ON_TV,
			markDone: WRONG,
		}),
	],
	[BECAME_EVENT, decided(BECAME_EVENT)],
	[APPROVED, decided(APPROVED, { delete: DELETED })],
	[ON_TV, decided(ON_TV, { delete: DELETED, tickAt: OFF_TV })],
	[OFF_TV, decided(OFF_TV, { delete: DELETED })],
	[REJECTED, decided(REJECTED)],
	[DONE, decided(DONE)],
	[DELETED, decided(DELETED)],
];

describe("transition", () => {
	const cases = TABLE.flatMap(([state, row]) =>
		(Object.keys(EVENTS) as EventName[]).map(
			(name) => [JSON.stringify(state), name, state, row[name]] as const
		)
	);
	it.each(cases)("%s after %s", (_label, name, state, expected) => {
		const outcome = transition(state, EVENTS[name]);
		expect(outcome).toEqual(
			typeof expected === "string"
				? err({ type: expected })
				: ok(expected)
		);
	});
});

function row(
	status: Doc<"chatSuggestions">["status"],
	payload: "opinion" | "new" | "cancel",
	tvUntil?: number
) {
	return {
		status,
		payload:
			payload === "opinion"
				? { kind: "opinion", opinion: { title: "Meetings" } }
				: { kind: "event", event: { eventKind: payload } },
		...(tvUntil !== undefined && { tvUntil }),
	} as Parameters<typeof stateOf>[0];
}

describe("stateOf", () => {
	it.each([
		[row("pending", "opinion"), SLIDE],
		[row("pending", "new"), NEW_EVENT],
		[row("pending", "cancel"), EVENT_CHANGE],
		[row("approved", "new"), BECAME_EVENT],
		[row("approved", "opinion"), APPROVED],
		[row("approved", "opinion", UNTIL + 1), { ...ON_TV, until: UNTIL + 1 }],
		[row("approved", "opinion", UNTIL), OFF_TV],
		[row("rejected", "opinion"), REJECTED],
		[row("done", "cancel"), DONE],
	])("reads %j at the time a slide leaves", (stored, state) => {
		expect(stateOf(stored, UNTIL)).toEqual(state);
	});

	it("reads back the state that was stored", () => {
		for (const state of [SLIDE, APPROVED, ON_TV, REJECTED, DONE]) {
			const stored = { ...row("pending", "opinion"), ...storedAs(state) };
			expect(stateOf(stored, 0)).toEqual(state);
		}
	});
});

describe("changeKind transitions", () => {
	it.each([
		[NEW_EVENT, "slide" as const],
		[EVENT_CHANGE, "slide" as const],
		[SLIDE, "newEvent" as const],
	])("allows changeKind in pending state %j", (state, about) => {
		expect(
			transition(state, { type: "changeKind", about })._unsafeUnwrap()
		).toEqual({ kind: "pending", about });
	});

	it.each([BECAME_EVENT, APPROVED, ON_TV, OFF_TV, REJECTED, DONE])(
		"refuses changeKind in settled state %j with SuggestionAlreadyDecided",
		(state) => {
			expect(
				transition(state, {
					type: "changeKind",
					about: "slide",
				})._unsafeUnwrapErr()
			).toEqual({ type: "SuggestionAlreadyDecided" });
		}
	);
});
