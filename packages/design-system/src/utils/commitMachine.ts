/**
 * The pure state machine behind `createCommitDraft`: its states, events and
 * effects, and one `transition` function. No Solid, no DOM, no timers and no
 * Promise: the Solid wrapper turns prop and DOM changes into events, runs the
 * effects, and renders from the state.
 */
import { effectMachine, type Step } from "@j-os/machine";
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

type CommitStep<Draft, Value, Key = unknown> = Step<
	CommitState<Draft, Value, Key>,
	CommitEffect<Value, Key>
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

/** A save settles with an Ok. Only the attempt in flight counts: an older
 *  settle is ignored. An Ok releases the value. */
function settleOk<Draft, Value, Key>(
	state: Saving<Draft, Value, Key>,
	event: { attempt: number },
	context: CommitContext<Draft, Value>
): CommitStep<Draft, Value, Key> {
	if (event.attempt !== state.attempt) return step(state);
	return step(released(state, context));
}

/** A save settles with an Err. Only the attempt in flight counts. An Err with
 *  no draft refuses the control; with a draft, the draft is kept and rebased,
 *  and the value is released. */
function settleErr<Draft, Value, Key>(
	state: Saving<Draft, Value, Key>,
	event: { attempt: number },
	context: CommitContext<Draft, Value>
): CommitStep<Draft, Value, Key> {
	if (event.attempt !== state.attempt) return step(state);
	if (state.edit !== undefined) return step(released(state, context));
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

function onInput<Draft, Value, Key>(
	state: CommitState<Draft, Value, Key>,
	event: Extract<CommitEvent<Draft, Value, Key>, { type: "input" }>,
	context: CommitContext<Draft, Value>
): CommitStep<Draft, Value, Key> {
	return step(typed(state, event.draft, event.key, context));
}

/** Blur, Enter or unmount: commits the draft, if there is one. */
function onCommit<Draft, Value, Key>(
	state: CommitState<Draft, Value, Key>,
	event: { key: Key | undefined },
	context: CommitContext<Draft, Value>
): CommitStep<Draft, Value, Key> {
	return commitDraft(state, event.key, context);
}

function onKeyChange<Draft, Value, Key>(
	state: CommitState<Draft, Value, Key>,
	event: { key: Key | undefined },
	context: CommitContext<Draft, Value>
): CommitStep<Draft, Value, Key> {
	return keyChange(state, event.key, context);
}

/** A discrete action commits its value. It is compared with the baseline
 *  of the state it is taken from: `rest` drops an edit first, which
 *  `clean` and `refused` do not have. */
function onAction<Draft, Value, Key>(
	state: CommitState<Draft, Value, Key>,
	event: Extract<CommitEvent<Draft, Value, Key>, { type: "action" }>,
	context: CommitContext<Draft, Value>
): CommitStep<Draft, Value, Key> {
	return send(
		rest(state),
		{
			value: event.value,
			key: event.key,
			against: baselineOf(state, context),
		},
		context
	);
}

/** The commit machine: each state's answer to each event. `input`, `action`,
 *  `keyChange` and the draft commit are the same rule in every state that
 *  takes them. `clean` and `refused` have no draft, so a commit there changes
 *  nothing: `commitDraft` returns the same state for them. */
function commitMachine<Draft, Value, Key = unknown>() {
	type State = CommitState<Draft, Value, Key>;
	type Context = CommitContext<Draft, Value>;

	return effectMachine<
		State,
		CommitEvent<Draft, Value, Key>,
		Context,
		CommitEffect<Value, Key>
	>({ name: "commit" })
		.groups({
			idle: ["clean", "refused"],
			dirtyable: ["editing", "saving"],
		})
		.on({
			idle: {
				input: onInput,
				commitEdit: onCommit,
				action: onAction,
				escape: "ignore",
				remoteChange: "ignore",
				keyChange: onKeyChange,
				saveOk: "ignore",
				saveErr: "ignore",
				unmount: onCommit,
			},
			dirtyable: {
				input: onInput,
				commitEdit: onCommit,
				action: onAction,
				escape: (state) => step(rest(state)),
				remoteChange: "ignore",
				keyChange: onKeyChange,
				saveOk: "ignore",
				saveErr: "ignore",
				unmount: onCommit,
			},
			saving: {
				remoteChange: (state, _event, context) =>
					step(remoteChangeWhileSaving(state, context)),
				saveOk: settleOk,
				saveErr: settleErr,
			},
		});
}

/** The next state and the effects to run, for one event. Pure. */
export function transition<Draft, Value, Key = unknown>(
	state: CommitState<Draft, Value, Key>,
	event: CommitEvent<Draft, Value, Key>,
	context: CommitContext<Draft, Value>
): CommitStep<Draft, Value, Key> {
	return commitMachine<Draft, Value, Key>().transition(state, event, context);
}
