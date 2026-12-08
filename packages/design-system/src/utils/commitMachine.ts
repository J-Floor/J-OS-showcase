/**
 * The pure state machine behind `createCommitDraft`: its states, events and
 * effects, and one `transition` function. No Solid, no DOM, no timers and no
 * Promise: the Solid wrapper turns prop and DOM changes into events, runs the
 * effects, and renders from the state.
 */
import { invariant } from "@j-os/result";

/** Why the last commit was not sent: blank while required, or a draft that
 *  is not a value (a non-number, an incomplete date). `null` when there is no
 *  problem, including after a refused save, which shows the committed value. */
export type CommitProblem = "required" | "invalid" | null;

/** `fromDraft`'s answer for a draft that is not a value yet. */
export const NOT_A_VALUE: unique symbol = Symbol("not a value");

/** A draft typed for one row: the key it began on and the value it was
 *  compared with when typing began. */
export type Edit<Draft, Value, Key> = {
	draft: Draft;
	key: Key | undefined;
	baseline: Value | null;
};

/** The control's state. `attempt` numbers every send, so a settle for an
 *  older send is ignored; it is carried through every kind. */
export type CommitState<Draft, Value, Key = unknown> =
	| { kind: "clean"; attempt: number }
	| { kind: "editing"; attempt: number; edit: Edit<Draft, Value, Key> }
	| {
			kind: "saving";
			attempt: number;
			value: Value | null;
			key: Key | undefined;
			/** New typing made while the save is in flight. */
			edit: Edit<Draft, Value, Key> | undefined;
			/** A blank or invalid commit made while the save is in flight. The
			 *  in-flight value still shows until its settle. Set only without
			 *  an `edit`; typing clears it. */
			problem: CommitProblem;
			/** Sent while an earlier save was in flight. Only this save's own
			 *  settle releases it: an earlier save's prop update does not. */
			replaced: boolean;
	  }
	| {
			kind: "refused";
			attempt: number;
			problem: CommitProblem;
			key: Key | undefined;
	  };

/** Input to the machine. `key` is the row the control shows at the time of
 *  the event. */
export type CommitEvent<Draft, Value, Key = unknown> =
	/** A keystroke, a segment, a scrub tick: changes the draft only. */
	| { type: "input"; draft: Draft; key: Key | undefined }
	/** Blur or Enter: commits the draft, when there is one. */
	| { type: "commitEdit"; key: Key | undefined }
	/** A discrete action (pick, clear, step): commits this value now. */
	| { type: "action"; value: Value | null; key: Key | undefined }
	/** Escape: drops the draft. */
	| { type: "escape" }
	/** The committed value prop changed. */
	| { type: "remoteChange" }
	/** The `resetKey` changed to `key`. */
	| { type: "keyChange"; key: Key | undefined }
	/** A save settled with an Ok, or the attempt it answers. */
	| { type: "saveOk"; attempt: number }
	/** A save settled with an Err or a rejection. */
	| { type: "saveErr"; attempt: number }
	/** The control unmounted while showing `key`. */
	| { type: "unmount"; key: Key | undefined };

/** Work for the wrapper to run. `attempt` is passed back with the settle. */
export type CommitEffect<Value, Key = unknown> = {
	type: "write";
	value: Value | null;
	key: Key | undefined;
	attempt: number;
};

/** What the machine reads from the control, fresh at each event. */
export type CommitContext<Draft, Value> = {
	/** The committed value prop, as it is now. */
	committed: Value | null;
	fromDraft: (draft: Draft) => Value | null | typeof NOT_A_VALUE;
	isSame: (left: Value | null, right: Value | null) => boolean;
	required: boolean;
};

type CommitStep<Draft, Value, Key = unknown> = {
	state: CommitState<Draft, Value, Key>;
	effects: CommitEffect<Value, Key>[];
};

/** The events a state handles in its own function: a keystroke and a commit
 *  are the same in every state, so `transition` handles them. */
type StateEvent<Draft, Value, Key> = Exclude<
	CommitEvent<Draft, Value, Key>,
	{ type: "input" } | { type: "commitEdit" }
>;

/** A value to send, for `key`, unless it equals `against`. */
type Sending<Value, Key> = {
	value: Value | null;
	key: Key | undefined;
	against: Value | null;
};

type Saving<Draft, Value, Key> = Extract<
	CommitState<Draft, Value, Key>,
	{ kind: "saving" }
>;

function unreachable(value: never): never {
	invariant(false, `commit machine: unhandled ${JSON.stringify(value)}`);
}

function step<Draft, Value, Key>(
	state: CommitState<Draft, Value, Key>,
	effects: CommitEffect<Value, Key>[] = []
): CommitStep<Draft, Value, Key> {
	return { state, effects };
}

/** The state once the edit is dropped: a save in flight keeps its value and
 *  problem, a refused control keeps its problem. */
function rest<Draft, Value, Key>(
	state: CommitState<Draft, Value, Key>
): CommitState<Draft, Value, Key> {
	switch (state.kind) {
		case "clean":
			return state;
		case "editing":
			return { kind: "clean", attempt: state.attempt };
		case "saving":
			return { ...state, edit: undefined };
		case "refused":
			return state;
		default:
			return unreachable(state);
	}
}

/** The edit in progress, if any. */
export function editOf<Draft, Value, Key>(
	state: CommitState<Draft, Value, Key>
): Edit<Draft, Value, Key> | undefined {
	switch (state.kind) {
		case "clean":
		case "refused":
			return undefined;
		case "editing":
			return state.edit;
		case "saving":
			return state.edit;
		default:
			return unreachable(state);
	}
}

/** The commit problem the control shows, if any. */
export function problemOf<Draft, Value, Key>(
	state: CommitState<Draft, Value, Key>
): CommitProblem {
	switch (state.kind) {
		case "clean":
		case "editing":
			return null;
		case "saving":
			return state.problem;
		case "refused":
			return state.problem;
		default:
			return unreachable(state);
	}
}

/** The value a draft is compared with: the in-flight value while a save is
 *  pending, else the committed prop. */
function baselineOf<Draft, Value, Key>(
	state: CommitState<Draft, Value, Key>,
	context: CommitContext<Draft, Value>
): Value | null {
	return state.kind === "saving" ? state.value : context.committed;
}

/** A blank or invalid commit. During a save the in-flight value keeps
 *  showing until its settle; otherwise the control is refused. */
function refuse<Draft, Value, Key>(
	state: CommitState<Draft, Value, Key>,
	problem: CommitProblem,
	key: Key | undefined
): CommitStep<Draft, Value, Key> {
	if (state.kind === "saving") {
		return step({ ...state, edit: undefined, problem });
	}
	return step({ kind: "refused", attempt: state.attempt, problem, key });
}

/** The state once the prop changes or a save settles with an Ok. A problem
 *  stays until the next edit. A kept draft is rebased onto the committed
 *  value now: the value it was typed against is no longer on the server. */
function released<Draft, Value, Key>(
	state: Saving<Draft, Value, Key>,
	context: CommitContext<Draft, Value>
): CommitState<Draft, Value, Key> {
	if (state.problem !== null) {
		return {
			kind: "refused",
			attempt: state.attempt,
			problem: state.problem,
			key: state.key,
		};
	}
	if (state.edit === undefined)
		return { kind: "clean", attempt: state.attempt };
	return {
		kind: "editing",
		attempt: state.attempt,
		edit: { ...state.edit, baseline: context.committed },
	};
}

/** A prop change while a save is in flight. A replacing save keeps its value:
 *  the prop update is an earlier save's echo. Any other save is released. */
function remoteChangeWhileSaving<Draft, Value, Key>(
	state: Saving<Draft, Value, Key>,
	context: CommitContext<Draft, Value>
): CommitState<Draft, Value, Key> {
	return state.replaced ? state : released(state, context);
}

/** Sends a value, unless it equals `against`. */
function send<Draft, Value, Key>(
	state: CommitState<Draft, Value, Key>,
	sending: Sending<Value, Key>,
	context: CommitContext<Draft, Value>
): CommitStep<Draft, Value, Key> {
	const { value, key, against } = sending;
	if (value === null && context.required) {
		return refuse(state, "required", key);
	}
	if (context.isSame(value, against)) return step(rest(state));
	const attempt = state.attempt + 1;
	return step(
		{
			kind: "saving",
			attempt,
			value,
			key,
			edit: undefined,
			problem: null,
			replaced: state.kind === "saving",
		},
		[{ type: "write", value, key, attempt }]
	);
}

/** Commits an edit: the draft goes to the row it began on. It is compared
 *  with the committed value when the row is still the one shown, else with
 *  the value the edit began on. */
function commitEdit<Draft, Value, Key>(
	state: CommitState<Draft, Value, Key>,
	edit: Edit<Draft, Value, Key>,
	key: Key | undefined,
	context: CommitContext<Draft, Value>
): CommitStep<Draft, Value, Key> {
	const value = context.fromDraft(edit.draft);
	if (value === NOT_A_VALUE) return refuse(state, "invalid", edit.key);
	const against =
		edit.key === key ? baselineOf(state, context) : edit.baseline;
	return send(state, { value, key: edit.key, against }, context);
}

/** Blur, Enter or unmount: commits the edit if there is one. */
function commitDraft<Draft, Value, Key>(
	state: CommitState<Draft, Value, Key>,
	key: Key | undefined,
	context: CommitContext<Draft, Value>
): CommitStep<Draft, Value, Key> {
	const edit = editOf(state);
	return edit === undefined
		? step(state)
		: commitEdit(state, edit, key, context);
}

/** A row switch: a dirty draft goes to the row it began on, then the
 *  control is clean and shows the new row. */
function keyChange<Draft, Value, Key>(
	state: CommitState<Draft, Value, Key>,
	key: Key | undefined,
	context: CommitContext<Draft, Value>
): CommitStep<Draft, Value, Key> {
	const committed = commitDraft(state, key, context);
	return step(
		{ kind: "clean", attempt: committed.state.attempt + 1 },
		committed.effects
	);
}

/** A save settles. Only the attempt in flight counts: an older settle is
 *  ignored. An Err with no draft refuses the control; with a draft, the
 *  draft is kept and rebased, and the value is released. */
function settle<Draft, Value, Key>(
	state: Saving<Draft, Value, Key>,
	event: { type: "saveOk" | "saveErr"; attempt: number },
	context: CommitContext<Draft, Value>
): CommitStep<Draft, Value, Key> {
	if (event.attempt !== state.attempt) return step(state);
	if (event.type === "saveOk" || state.edit !== undefined) {
		return step(released(state, context));
	}
	return step({
		kind: "refused",
		attempt: state.attempt,
		problem: state.problem,
		key: state.key,
	});
}

/** A keystroke on a field with no draft yet begins an edit; one with a
 *  draft keeps its key and baseline. Typing clears a problem. */
function typed<Draft, Value, Key>(
	state: CommitState<Draft, Value, Key>,
	draft: Draft,
	key: Key | undefined,
	context: CommitContext<Draft, Value>
): CommitState<Draft, Value, Key> {
	switch (state.kind) {
		case "clean":
		case "refused":
			return {
				kind: "editing",
				attempt: state.attempt,
				edit: { draft, key, baseline: context.committed },
			};
		case "editing":
			return { ...state, edit: { ...state.edit, draft } };
		case "saving":
			return {
				...state,
				problem: null,
				edit:
					state.edit === undefined
						? { draft, key, baseline: state.value }
						: { ...state.edit, draft },
			};
		default:
			return unreachable(state);
	}
}

/** A control with no edit and no save in flight: clean, or refused. Both
 *  have the same rules: a commit has nothing to send, an action sends its
 *  value, and a row switch leaves the control clean. */
function fromIdle<Draft, Value, Key>(
	state:
		| Extract<CommitState<Draft, Value, Key>, { kind: "clean" }>
		| Extract<CommitState<Draft, Value, Key>, { kind: "refused" }>,
	event: StateEvent<Draft, Value, Key>,
	context: CommitContext<Draft, Value>
): CommitStep<Draft, Value, Key> {
	switch (event.type) {
		case "action":
			return send(
				state,
				{
					value: event.value,
					key: event.key,
					against: context.committed,
				},
				context
			);
		case "escape":
		case "remoteChange":
		case "saveOk":
		case "saveErr":
		case "unmount":
			return step(state);
		case "keyChange":
			return keyChange(state, event.key, context);
		default:
			return unreachable(event);
	}
}

function fromEditing<Draft, Value, Key>(
	state: Extract<CommitState<Draft, Value, Key>, { kind: "editing" }>,
	event: StateEvent<Draft, Value, Key>,
	context: CommitContext<Draft, Value>
): CommitStep<Draft, Value, Key> {
	switch (event.type) {
		case "action":
			return send(
				rest(state),
				{
					value: event.value,
					key: event.key,
					against: context.committed,
				},
				context
			);
		case "escape":
			return step(rest(state));
		case "remoteChange":
		case "saveOk":
		case "saveErr":
			return step(state);
		case "keyChange":
			return keyChange(state, event.key, context);
		case "unmount":
			return commitDraft(state, event.key, context);
		default:
			return unreachable(event);
	}
}

function fromSaving<Draft, Value, Key>(
	state: Saving<Draft, Value, Key>,
	event: StateEvent<Draft, Value, Key>,
	context: CommitContext<Draft, Value>
): CommitStep<Draft, Value, Key> {
	switch (event.type) {
		case "action":
			return send(
				rest(state),
				{ value: event.value, key: event.key, against: state.value },
				context
			);
		case "escape":
			return step(rest(state));
		case "remoteChange":
			return step(remoteChangeWhileSaving(state, context));
		case "keyChange":
			return keyChange(state, event.key, context);
		case "saveOk":
		case "saveErr":
			return settle(state, event, context);
		case "unmount":
			return commitDraft(state, event.key, context);
		default:
			return unreachable(event);
	}
}

/** The next state and the effects to run, for one event. Pure. */
export function transition<Draft, Value, Key = unknown>(
	state: CommitState<Draft, Value, Key>,
	event: CommitEvent<Draft, Value, Key>,
	context: CommitContext<Draft, Value>
): CommitStep<Draft, Value, Key> {
	if (event.type === "input") {
		return step(typed(state, event.draft, event.key, context));
	}
	if (event.type === "commitEdit") {
		return commitDraft(state, event.key, context);
	}
	switch (state.kind) {
		case "clean":
		case "refused":
			return fromIdle(state, event, context);
		case "editing":
			return fromEditing(state, event, context);
		case "saving":
			return fromSaving(state, event, context);
		default:
			return unreachable(state);
	}
}
