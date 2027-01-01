// Where a chat suggestion stands, as a pure state machine: no Convex, no
// clock. The row stores a status and when its slide leaves the TV
// (`stateOf` reads them, `storedAs` writes them); every place that acts on a
// suggestion asks this machine whether it may.
import { refusingMachine } from "@j-os/machine";
import { invariant } from "@j-os/result";
import { err, ok, type Result } from "neverthrow";

import type { Doc } from "../../_generated/dataModel";
import type { ChatError } from "../errors/chat.ts";

type Row = Pick<Doc<"chatSuggestions">, "status" | "payload" | "tvUntil">;

/** What a pending suggestion asks for: a new event, a change to one that is announced, or a slide. */
type About = "newEvent" | "eventChange" | "slide";

export type SuggestionState =
	/** The board has not decided; the bot may still update it. */
	| { kind: "pending"; about: About }
	/** Approved as an event, which lives on by itself. */
	| { kind: "becameEvent" }
	/** Approved without a slide. */
	| { kind: "approved" }
	| { kind: "onTv"; until: number }
	/** Its time on the TV is over. */
	| { kind: "offTv"; until: number }
	| { kind: "rejected" }
	/** The board handled a change to an announced event itself. */
	| { kind: "done" }
	| { kind: "deleted" };

export type SuggestionEvent =
	/** The bot sent it again. */
	| { type: "update" }
	/** Board reclassified a pending suggestion to another kind. */
	| { type: "changeKind"; about: About }
	/** `tvUntil`: when its slide leaves the TV; absent without a slide. */
	| { type: "approve"; tvUntil?: number }
	| { type: "reject" }
	| { type: "markDone" }
	| { type: "delete" }
	| { type: "tick"; now: number };

type Refusal = Extract<
	ChatError,
	{ type: "SuggestionAlreadyDecided" | "SuggestionWrongKind" }
>;
type Next = Result<SuggestionState, Refusal>;
type State<Kind extends SuggestionState["kind"]> = Extract<
	SuggestionState,
	{ kind: Kind }
>;
type Event<Type extends SuggestionEvent["type"]> = Extract<
	SuggestionEvent,
	{ type: Type }
>;

function stay(state: SuggestionState): Next {
	return ok(state);
}

function approvePending(
	state: State<"pending">,
	{ tvUntil }: Event<"approve">
): Next {
	if (state.about !== "slide") return ok({ kind: "becameEvent" });
	return ok(
		tvUntil === undefined
			? { kind: "approved" }
			: { kind: "onTv", until: tvUntil }
	);
}

/** Only a change to an announced event is done by hand: a new one is approved. */
function markPendingDone(state: State<"pending">): Next {
	return state.about === "eventChange"
		? ok({ kind: "done" })
		: err({ type: "SuggestionWrongKind" });
}

function leaveTvInTime(state: State<"onTv">, { now }: Event<"tick">): Next {
	return ok(
		now < state.until ? state : { kind: "offTv", until: state.until }
	);
}

/** Decided: only time passes. */
const settled = {
	update: "refuse",
	changeKind: "refuse",
	approve: "refuse",
	reject: "refuse",
	markDone: "refuse",
	delete: "refuse",
	tick: stay,
} as const;

/** A decided congrats or opinion, which has no other record: it can be deleted. */
const deletable = {
	...settled,
	delete: (): Next => ok({ kind: "deleted" }),
} as const;

const suggestion = refusingMachine<
	SuggestionState,
	SuggestionEvent,
	undefined,
	Next
>({
	name: "suggestion",
	refuse: (state, event): Next =>
		err({
			type:
				state.kind === "pending" || event.type === "delete"
					? "SuggestionWrongKind"
					: "SuggestionAlreadyDecided",
		}),
}).on({
	pending: {
		update: stay,
		changeKind: (_state, { about }) => ok({ kind: "pending", about }),
		approve: approvePending,
		reject: () => ok({ kind: "rejected" }),
		markDone: markPendingDone,
		delete: "refuse",
		tick: stay,
	},
	becameEvent: settled,
	approved: deletable,
	onTv: { ...deletable, tick: leaveTvInTime },
	offTv: deletable,
	rejected: settled,
	done: settled,
	deleted: settled,
});

/** The next state, or why the suggestion does not allow it. */
export function transition(
	state: SuggestionState,
	event: SuggestionEvent
): Next {
	return suggestion.transition(state, event, undefined);
}

export function aboutOf(payload: Row["payload"]): About {
	if (payload.kind !== "event") return "slide";
	return payload.event.eventKind === "new" ? "newEvent" : "eventChange";
}

/** The state a row was last written in. */
function writtenState(row: Row): SuggestionState {
	if (row.status === "pending")
		return { kind: "pending", about: aboutOf(row.payload) };
	if (row.status !== "approved") return { kind: row.status };
	if (row.payload.kind === "event") return { kind: "becameEvent" };
	return row.tvUntil === undefined
		? { kind: "approved" }
		: { kind: "onTv", until: row.tvUntil };
}

/** Where a stored suggestion stands at `now`. */
export function stateOf(row: Row, now: number): SuggestionState {
	const written = writtenState(row);
	return transition(written, { type: "tick", now }).unwrapOr(written);
}

/** Whether the row allows `event` at `now`. */
export function allows(row: Row, event: SuggestionEvent, now: number): boolean {
	return transition(stateOf(row, now), event).isOk();
}

/** The fields that store a state. A deleted suggestion has no row to store it in. */
export function storedAs(
	state: SuggestionState
): Pick<Row, "status" | "tvUntil"> {
	invariant(state.kind !== "deleted", "A deleted suggestion is not stored");
	switch (state.kind) {
		case "becameEvent":
		case "approved": {
			return { status: "approved" };
		}
		case "onTv":
		case "offTv": {
			return { status: "approved", tvUntil: state.until };
		}
		case "pending":
		case "rejected":
		case "done": {
			return { status: state.kind };
		}
	}
}
