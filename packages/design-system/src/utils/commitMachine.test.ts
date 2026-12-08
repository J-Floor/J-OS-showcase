import {
	type CommitContext,
	type CommitEffect,
	type CommitEvent,
	type CommitProblem,
	type CommitState,
	type Edit,
	NOT_A_VALUE,
	transition,
} from "./commitMachine.ts";

type TestState = CommitState<string, string, string>;
type TestEvent = CommitEvent<string, string, string>;
type TestEffect = CommitEffect<string, string>;
type TestContext = CommitContext<string, string>;
type TestEdit = Edit<string, string, string>;

/** Every state kind and event type, as a record: a new kind or event type
 *  fails to compile here until it is listed. */
const STATE_KINDS: Record<TestState["kind"], true> = {
	clean: true,
	editing: true,
	saving: true,
	refused: true,
};
const EVENT_TYPES: Record<TestEvent["type"], true> = {
	input: true,
	commitEdit: true,
	action: true,
	escape: true,
	remoteChange: true,
	keyChange: true,
	saveOk: true,
	saveErr: true,
	unmount: true,
};

type EventType = TestEvent["type"];

const EVENTS: Record<EventType, TestEvent> = {
	input: { type: "input", draft: "new", key: "A" },
	commitEdit: { type: "commitEdit", key: "A" },
	action: { type: "action", value: "c", key: "A" },
	escape: { type: "escape" },
	remoteChange: { type: "remoteChange" },
	keyChange: { type: "keyChange", key: "B" },
	saveOk: { type: "saveOk", attempt: 1 },
	saveErr: { type: "saveErr", attempt: 1 },
	unmount: { type: "unmount", key: "A" },
};

function draftOf(draft: string, baseline: string | null): TestEdit {
	return { draft, key: "A", baseline };
}

function clean(attempt: number): TestState {
	return { kind: "clean", attempt };
}

function editing(
	attempt: number,
	draft: string,
	baseline: string | null
): TestState {
	return { kind: "editing", attempt, edit: draftOf(draft, baseline) };
}

function saving(
	attempt: number,
	value: string | null,
	options: {
		edit?: TestEdit;
		problem?: CommitProblem;
		replaced?: boolean;
	} = {}
): TestState {
	return {
		kind: "saving",
		attempt,
		value,
		key: "A",
		edit: options.edit,
		problem: options.problem ?? null,
		replaced: options.replaced ?? false,
	};
}

function refused(attempt: number, problem: CommitProblem): TestState {
	return { kind: "refused", attempt, problem, key: "A" };
}

function commitAt(value: string | null, attempt: number): TestEffect {
	return { type: "write", value, key: "A", attempt };
}

/** The sample states. `saving` has no draft; `savingDraft` has a draft typed
 *  during the save, which is "b" (the in-flight value). `replacing` is a save
 *  that was sent while "b" was in flight, so its settle is the only release. */
const SAMPLES = {
	clean: clean(0),
	editing: editing(0, "typed", "a"),
	saving: saving(1, "b"),
	savingDraft: saving(1, "b", { edit: draftOf("typed", "b") }),
	replacing: saving(2, "b", { replaced: true }),
	refused: refused(0, "required"),
};

type SampleName = keyof typeof SAMPLES;

type Cell = { event: TestEvent; next: TestState; effects: TestEffect[] };

function cell(
	event: TestEvent,
	next: TestState,
	effects: TestEffect[] = []
): Cell {
	return { event, next, effects };
}

/** The pair table. Every sample has a row for every event type: a missing
 *  pair does not compile. */
const PAIRS: Record<SampleName, Record<EventType, Cell>> = {
	clean: {
		input: cell(EVENTS.input, editing(0, "new", "a")),
		commitEdit: cell(EVENTS.commitEdit, clean(0)),
		action: cell(EVENTS.action, saving(1, "c"), [commitAt("c", 1)]),
		escape: cell(EVENTS.escape, clean(0)),
		remoteChange: cell(EVENTS.remoteChange, clean(0)),
		keyChange: cell(EVENTS.keyChange, clean(1)),
		saveOk: cell(EVENTS.saveOk, clean(0)),
		saveErr: cell(EVENTS.saveErr, clean(0)),
		unmount: cell(EVENTS.unmount, clean(0)),
	},
	editing: {
		input: cell(EVENTS.input, editing(0, "new", "a")),
		commitEdit: cell(EVENTS.commitEdit, saving(1, "typed"), [
			commitAt("typed", 1),
		]),
		action: cell(EVENTS.action, saving(1, "c"), [commitAt("c", 1)]),
		escape: cell(EVENTS.escape, clean(0)),
		remoteChange: cell(EVENTS.remoteChange, editing(0, "typed", "a")),
		keyChange: cell(EVENTS.keyChange, clean(2), [commitAt("typed", 1)]),
		saveOk: cell(EVENTS.saveOk, editing(0, "typed", "a")),
		saveErr: cell(EVENTS.saveErr, editing(0, "typed", "a")),
		unmount: cell(EVENTS.unmount, saving(1, "typed"), [
			commitAt("typed", 1),
		]),
	},
	saving: {
		input: cell(
			EVENTS.input,
			saving(1, "b", { edit: draftOf("new", "b") })
		),
		commitEdit: cell(EVENTS.commitEdit, saving(1, "b")),
		action: cell(EVENTS.action, saving(2, "c", { replaced: true }), [
			commitAt("c", 2),
		]),
		escape: cell(EVENTS.escape, saving(1, "b")),
		remoteChange: cell(EVENTS.remoteChange, clean(1)),
		keyChange: cell(EVENTS.keyChange, clean(2)),
		saveOk: cell(EVENTS.saveOk, clean(1)),
		saveErr: cell(EVENTS.saveErr, refused(1, null)),
		unmount: cell(EVENTS.unmount, saving(1, "b")),
	},
	savingDraft: {
		input: cell(
			EVENTS.input,
			saving(1, "b", { edit: draftOf("new", "b") })
		),
		commitEdit: cell(
			EVENTS.commitEdit,
			saving(2, "typed", { replaced: true }),
			[commitAt("typed", 2)]
		),
		action: cell(EVENTS.action, saving(2, "c", { replaced: true }), [
			commitAt("c", 2),
		]),
		escape: cell(EVENTS.escape, saving(1, "b")),
		// The draft survives the prop change, rebased onto the committed "a".
		remoteChange: cell(EVENTS.remoteChange, editing(1, "typed", "a")),
		keyChange: cell(EVENTS.keyChange, clean(3), [commitAt("typed", 2)]),
		saveOk: cell(EVENTS.saveOk, editing(1, "typed", "a")),
		saveErr: cell(EVENTS.saveErr, editing(1, "typed", "a")),
		unmount: cell(EVENTS.unmount, saving(2, "typed", { replaced: true }), [
			commitAt("typed", 2),
		]),
	},
	replacing: {
		input: cell(
			EVENTS.input,
			saving(2, "b", { edit: draftOf("new", "b"), replaced: true })
		),
		commitEdit: cell(EVENTS.commitEdit, saving(2, "b", { replaced: true })),
		action: cell(EVENTS.action, saving(3, "c", { replaced: true }), [
			commitAt("c", 3),
		]),
		escape: cell(EVENTS.escape, saving(2, "b", { replaced: true })),
		// An earlier save's update does not release the save in flight.
		remoteChange: cell(
			EVENTS.remoteChange,
			saving(2, "b", { replaced: true })
		),
		keyChange: cell(EVENTS.keyChange, clean(3)),
		saveOk: cell(EVENTS.saveOk, saving(2, "b", { replaced: true })),
		saveErr: cell(EVENTS.saveErr, saving(2, "b", { replaced: true })),
		unmount: cell(EVENTS.unmount, saving(2, "b", { replaced: true })),
	},
	refused: {
		input: cell(EVENTS.input, editing(0, "new", "a")),
		commitEdit: cell(EVENTS.commitEdit, refused(0, "required")),
		action: cell(EVENTS.action, saving(1, "c"), [commitAt("c", 1)]),
		escape: cell(EVENTS.escape, refused(0, "required")),
		remoteChange: cell(EVENTS.remoteChange, refused(0, "required")),
		keyChange: cell(EVENTS.keyChange, clean(1)),
		saveOk: cell(EVENTS.saveOk, refused(0, "required")),
		saveErr: cell(EVENTS.saveErr, refused(0, "required")),
		unmount: cell(EVENTS.unmount, refused(0, "required")),
	},
};

type Case = {
	name: string;
	state: TestState;
	event: TestEvent;
	ctx?: Partial<TestContext>;
	next: TestState;
	effects: TestEffect[];
};

/** Blank text is null: the commit that clears a field. */
function trimmed(draft: string): string | null {
	const text = draft.trim();
	return text === "" ? null : text;
}

const CTX: TestContext = {
	committed: "a",
	fromDraft: (draft) => (draft === "bad" ? NOT_A_VALUE : trimmed(draft)),
	isSame: (left, right) => left === right,
	required: false,
};

const REQUIRED = { required: true };

function cellsOf(name: SampleName, cells: Record<EventType, Cell>): Case[] {
	return Object.values(cells).map((entry) => ({
		name: `pair ${name}/${entry.event.type}`,
		state: SAMPLES[name],
		event: entry.event,
		next: entry.next,
		effects: entry.effects,
	}));
}

/** Rules from spec sections 9 and 10 and the review findings. */
const RULES: Case[] = [
	// Commits and validation
	{
		name: "rule: a blank required draft is refused as required and sends nothing",
		state: editing(0, "   ", "a"),
		event: EVENTS.commitEdit,
		ctx: REQUIRED,
		next: refused(0, "required"),
		effects: [],
	},
	{
		name: "rule: a blank action on a required field is refused as required",
		state: clean(0),
		event: { type: "action", value: null, key: "A" },
		ctx: REQUIRED,
		next: refused(0, "required"),
		effects: [],
	},
	{
		name: "rule: a blank optional draft commits null",
		state: editing(0, "   ", "a"),
		event: EVENTS.commitEdit,
		next: saving(1, null),
		effects: [commitAt(null, 1)],
	},
	{
		name: "rule: a draft that is not a value is refused as invalid",
		state: editing(0, "bad", "a"),
		event: EVENTS.commitEdit,
		next: refused(0, "invalid"),
		effects: [],
	},
	{
		name: "rule: a draft equal to the committed value commits nothing",
		state: editing(0, "a", "a"),
		event: EVENTS.commitEdit,
		next: clean(0),
		effects: [],
	},
	{
		name: "rule: Enter then blur sends once: the second commit has no draft",
		state: saving(1, "typed"),
		event: EVENTS.commitEdit,
		next: saving(1, "typed"),
		effects: [],
	},
	{
		name: "rule: a draft equal to the in-flight value commits nothing",
		state: saving(1, "b", { edit: draftOf("b", "b") }),
		event: EVENTS.commitEdit,
		next: saving(1, "b"),
		effects: [],
	},
	{
		name: "rule: re-committing the old value during a save is not swallowed",
		state: saving(1, "b", { edit: draftOf("a", "b") }),
		event: EVENTS.commitEdit,
		next: saving(2, "a", { replaced: true }),
		effects: [commitAt("a", 2)],
	},
	{
		name: "rule: an action equal to the committed value commits nothing and drops the draft",
		state: editing(0, "typed", "a"),
		event: { type: "action", value: "a", key: "A" },
		next: clean(0),
		effects: [],
	},

	// A problem during a save keeps the in-flight value (review Important 1)
	{
		name: "rule: a blank required commit during a save keeps the in-flight value",
		state: saving(1, "b", { edit: draftOf("   ", "b") }),
		event: EVENTS.commitEdit,
		ctx: REQUIRED,
		next: saving(1, "b", { problem: "required" }),
		effects: [],
	},
	{
		name: "rule: an invalid commit during a save keeps the in-flight value",
		state: saving(1, "b", { edit: draftOf("bad", "b") }),
		event: EVENTS.commitEdit,
		next: saving(1, "b", { problem: "invalid" }),
		effects: [],
	},
	{
		name: "rule: a blank action on a required field during a save keeps the in-flight value",
		state: saving(1, "b"),
		event: { type: "action", value: null, key: "A" },
		ctx: REQUIRED,
		next: saving(1, "b", { problem: "required" }),
		effects: [],
	},
	{
		name: "rule: a problem during a save shows as refused once its save is Ok",
		state: saving(1, "b", { problem: "required" }),
		event: EVENTS.saveOk,
		next: refused(1, "required"),
		effects: [],
	},
	{
		name: "rule: a problem during a save shows as refused once its save is refused",
		state: saving(1, "b", { problem: "required" }),
		event: EVENTS.saveErr,
		next: refused(1, "required"),
		effects: [],
	},
	{
		name: "rule: a problem during a save survives a remote change",
		state: saving(1, "b", { problem: "invalid" }),
		event: EVENTS.remoteChange,
		next: refused(1, "invalid"),
		effects: [],
	},
	{
		name: "rule: typing after a problem during a save clears the problem",
		state: saving(1, "b", { problem: "required" }),
		event: { type: "input", draft: "x", key: "A" },
		next: saving(1, "b", { edit: draftOf("x", "b") }),
		effects: [],
	},
	{
		name: "rule: a row switch clears a problem during a save",
		state: saving(1, "b", { problem: "invalid" }),
		event: EVENTS.keyChange,
		next: clean(2),
		effects: [],
	},

	// A draft kept through a settle or a prop change is rebased (review Important 2)
	{
		name: "rule: a draft kept through a refused save is rebased to the committed value",
		state: saving(1, "b", { edit: draftOf("b", "b") }),
		event: EVENTS.saveErr,
		next: editing(1, "b", "a"),
		effects: [],
	},
	{
		name: "rule: a draft equal to the old in-flight value still commits after a refused save",
		state: editing(1, "b", "a"),
		event: EVENTS.keyChange,
		ctx: { committed: "a" },
		next: clean(3),
		effects: [commitAt("b", 2)],
	},
	{
		name: "rule: a draft kept through a remote change is rebased to the new value",
		state: saving(1, "b", { edit: draftOf("bx", "b") }),
		event: EVENTS.remoteChange,
		ctx: { committed: "z" },
		next: editing(1, "bx", "z"),
		effects: [],
	},
	{
		name: "rule: a draft kept through an Ok is rebased to the committed value",
		state: saving(1, "b", { edit: draftOf("typed", "b") }),
		event: EVENTS.saveOk,
		ctx: { committed: "z" },
		next: editing(1, "typed", "z"),
		effects: [],
	},

	// Row identity (spec section 9, review findings I2 and M3)
	{
		name: "rule: a keyChange commits the draft with the recorded key and baseline",
		state: editing(0, "7", "5"),
		event: EVENTS.keyChange,
		ctx: { committed: "7" },
		next: clean(2),
		effects: [commitAt("7", 1)],
	},
	{
		name: "rule: a keyChange compares the draft with the recorded baseline, not the new row's value",
		state: editing(0, "b", "a"),
		event: EVENTS.keyChange,
		ctx: { committed: "b" },
		next: clean(2),
		effects: [commitAt("b", 1)],
	},
	{
		name: "rule: a keyChange on a draft equal to the recorded baseline commits nothing",
		state: editing(0, "a", "a"),
		event: EVENTS.keyChange,
		next: clean(1),
		effects: [],
	},
	{
		name: "rule: an unmount with the row changed commits under the edit's key",
		state: editing(0, "typed", "a"),
		event: { type: "unmount", key: "B" },
		next: saving(1, "typed"),
		effects: [commitAt("typed", 1)],
	},
	{
		name: "rule: an unmount on a changed row compares an equal draft with the recorded baseline and commits nothing",
		state: editing(0, "5", "5"),
		event: { type: "unmount", key: "B" },
		ctx: { committed: "7" },
		next: clean(0),
		effects: [],
	},

	// Remote changes and the equal re-notify (review finding C1)
	{
		name: "rule: an equal remoteChange while editing keeps the draft",
		state: editing(0, "typed", "a"),
		event: EVENTS.remoteChange,
		ctx: { committed: "a" },
		next: editing(0, "typed", "a"),
		effects: [],
	},
	{
		name: "rule: a remoteChange while a save is in flight, with no draft, releases the save",
		state: saving(1, "b"),
		event: EVENTS.remoteChange,
		ctx: { committed: "b" },
		next: clean(1),
		effects: [],
	},

	// A replacing save is released only by its own settle (Important 1)
	{
		name: "rule: a replacing save is released by its own saveOk",
		state: saving(2, "b", { replaced: true }),
		event: { type: "saveOk", attempt: 2 },
		ctx: { committed: "b" },
		next: clean(2),
		effects: [],
	},
	{
		name: "rule: a replacing save is refused by its own saveErr",
		state: saving(2, "b", { replaced: true }),
		event: { type: "saveErr", attempt: 2 },
		next: refused(2, null),
		effects: [],
	},
	{
		name: "rule: an earlier save's settle does not release a replacing save",
		state: saving(2, "b", { replaced: true }),
		event: { type: "saveOk", attempt: 1 },
		next: saving(2, "b", { replaced: true }),
		effects: [],
	},

	// Settles (review finding I1 and stale settles)
	{
		name: "rule: a settle for an older attempt is ignored",
		state: saving(2, "c"),
		event: { type: "saveOk", attempt: 1 },
		next: saving(2, "c"),
		effects: [],
	},
	{
		name: "rule: a refused settle for an older attempt is ignored",
		state: saving(2, "c"),
		event: { type: "saveErr", attempt: 1 },
		next: saving(2, "c"),
		effects: [],
	},
	{
		name: "rule: a rejected save (saveErr) reverts the field to the committed value",
		state: saving(1, "b"),
		event: EVENTS.saveErr,
		next: refused(1, null),
		effects: [],
	},
	{
		name: "rule: a saveOk with a draft typed during the save keeps the draft",
		state: saving(1, "b", { edit: draftOf("typed", "b") }),
		event: EVENTS.saveOk,
		ctx: { committed: "b" },
		next: editing(1, "typed", "b"),
		effects: [],
	},

	// Row switch and unmount on a plain edit
	{
		name: "rule: a keyChange in editing commits with the recorded baseline when the value differs",
		state: editing(0, "b", "a"),
		event: EVENTS.keyChange,
		ctx: { committed: "a" },
		next: clean(2),
		effects: [commitAt("b", 1)],
	},
];

describe("transition table", () => {
	test.each([
		...cellsOf("clean", PAIRS.clean),
		...cellsOf("editing", PAIRS.editing),
		...cellsOf("saving", PAIRS.saving),
		...cellsOf("savingDraft", PAIRS.savingDraft),
		...cellsOf("replacing", PAIRS.replacing),
		...cellsOf("refused", PAIRS.refused),
		...RULES,
	])("$name", ({ state, event, ctx, next, effects }) => {
		const result = transition(state, event, { ...CTX, ...ctx });
		expect(result.state).toEqual(next);
		expect(result.effects).toEqual(effects);
	});
});

describe("exhaustiveness", () => {
	test("every state kind has a sample", () => {
		const kinds = new Set(
			Object.values(SAMPLES).map((sample) => sample.kind)
		);
		expect([...kinds].sort()).toEqual(Object.keys(STATE_KINDS).sort());
	});

	test("every event type has a sample", () => {
		const types = new Set(Object.values(EVENTS).map((event) => event.type));
		expect([...types].sort()).toEqual(Object.keys(EVENT_TYPES).sort());
	});

	test("every (sample, event type) pair has a row in the pair table", () => {
		const pairRows = [
			...cellsOf("clean", PAIRS.clean),
			...cellsOf("editing", PAIRS.editing),
			...cellsOf("saving", PAIRS.saving),
			...cellsOf("savingDraft", PAIRS.savingDraft),
			...cellsOf("replacing", PAIRS.replacing),
			...cellsOf("refused", PAIRS.refused),
		];
		expect(pairRows).toHaveLength(
			Object.keys(SAMPLES).length * Object.keys(EVENTS).length
		);
	});
});
