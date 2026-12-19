// One way to write a state machine: a machine declares its states, events and
// rules, and this supplies the rest. Pure: no clock, no I/O. Effects are data
// that the caller runs.
import { invariant } from "@j-os/result";

type AnyEvent = { type: string };
type Tagged<Tag extends string> = Readonly<Record<Tag, string>>;

/** The members of a union whose `Tag` can be `Name`, narrowed to it. */
type Narrow<Union, Tag extends PropertyKey, Name> = Union extends unknown
	? Tag extends keyof Union
		? Name extends Union[Tag]
			? Union & Readonly<Record<Tag, Name>>
			: never
		: never
	: never;

type Rule<State, Event, Context, Out> = (
	state: State,
	event: Event,
	context: Context
) => Out;

/** What one state does with each event: a rule, or a policy. */
type Row<State, Event extends AnyEvent, Context, Out, Policy> = {
	readonly [Type in Event["type"]]:
		| Policy
		| Rule<State, Narrow<Event, "type", Type>, Context, Out>;
};

type Groups<Name extends string> = Readonly<Record<string, readonly Name[]>>;
// oxlint-disable-next-line no-generated-empty-object-type -- the empty group map is `{}` on purpose: a machine with no groups has no group members
type NoGroups = Readonly<Record<never, never>>;
type MemberOf<Group extends Groups<string>> = Group[keyof Group][number];

/** A state outside every group handles every event, or has one policy for
 *  all. A group handles every event, and its members may override some. */
type Table<
	State extends Tagged<Tag>,
	Event extends AnyEvent,
	Context,
	Out,
	Policy,
	Tag extends string,
	Group extends Groups<State[Tag]>,
> = {
	readonly [Name in Exclude<State[Tag], MemberOf<Group>>]:
		| Policy
		| Row<Narrow<State, Tag, Name>, Event, Context, Out, Policy>;
} & {
	readonly [Name in MemberOf<Group>]?: Partial<
		Row<Narrow<State, Tag, Name>, Event, Context, Out, Policy>
	>;
} & {
	readonly [Name in keyof Group & string]: Row<
		Narrow<State, Tag, Group[Name][number]>,
		Event,
		Context,
		Out,
		Policy
	>;
};

declare const noContext: unique symbol;

/** The context of a machine that needs none. Named only to reach the type
 *  parameters after it. */
export type NoContext = typeof noContext;

/** Machines without a context take two arguments. */
type ContextArgument<Context> = [Context] extends [NoContext]
	? []
	: [context: Context];

type Machine<
	State,
	Event extends AnyEvent,
	Context,
	Out,
	Tag extends string,
	Group extends Groups<string>,
> = {
	/** The next state for `state` after `event`. */
	transition: (
		state: State,
		event: Event,
		...context: ContextArgument<Context>
	) => Out;
	/** Whether `state` is in the group `group` declared by `groups`. Narrows the
	 *  state inside the branch. */
	isIn: <Name extends keyof Group & string>(
		state: State,
		group: Name
	) => state is State & Narrow<State, Tag, Group[Name][number]>;
};

type MachinePolicy = "ignore" | "impossible" | "refuse";

/** A table is refused when the tag or an event type is plain `string`: every
 *  name would then be allowed, and a missing or misspelled one would pass. */
type Checked<
	Table,
	State extends Tagged<Tag>,
	Event extends AnyEvent,
	Tag extends string,
> = string extends State[Tag]
	? never
	: string extends Event["type"]
		? never
		: Table;

type Builder<
	State extends Tagged<Tag>,
	Event extends AnyEvent,
	Context,
	Out,
	Policy,
	Tag extends string,
	Group extends Groups<State[Tag]>,
> = {
	on: (
		table: Checked<
			Table<State, Event, Context, Out, Policy, Tag, Group>,
			State,
			Event,
			Tag
		>
	) => Machine<State, Event, Context, Out, Tag, Group>;
};

type Declaration<
	State extends Tagged<Tag>,
	Event extends AnyEvent,
	Context,
	Out,
	Policy,
	Tag extends string,
> = Builder<State, Event, Context, Out, Policy, Tag, NoGroups> & {
	/** Names sets of states that share rules. A separate step: inferring the
	 *  groups and the rules together widens what the rules return. Write the
	 *  groups inline: from a widened variable, a state can go unhandled
	 *  unnoticed. A group may not be named after a state. */
	groups: <const Group extends Groups<State[Tag]>>(
		groups: Group & {
			[Name in keyof Group]: Name extends State[Tag] ? never : unknown;
		}
	) => Builder<State, Event, Context, Out, Policy, Tag, Group>;
};

/** The field that tells the states apart: `kind`, or the one `tag` names. */
type TagOption<Tag extends string> = Tag extends "kind"
	? { tag?: "kind" }
	: { tag: Tag };

type LooseRule = MachinePolicy | Rule<unknown, unknown, unknown, unknown>;
type LooseRow = Readonly<Partial<Record<string, LooseRule>>>;
type LooseTable = Readonly<Partial<Record<string, LooseRow | MachinePolicy>>>;

function own<Value>(
	record: Readonly<Partial<Record<string, Value>>> | undefined,
	key: string
): Value | undefined {
	return record !== undefined && Object.hasOwn(record, key)
		? record[key]
		: undefined;
}

function fromRow(
	row: LooseRow | MachinePolicy | undefined,
	event: string
): LooseRule | undefined {
	return typeof row === "string" ? row : own(row, event);
}

/** Each grouped state's group. */
function groupByState(
	name: string,
	groups: Groups<string>
): ReadonlyMap<string, string> {
	const groupOf = new Map<string, string>();
	for (const [group, states] of Object.entries(groups))
		for (const state of states) {
			invariant(
				!groupOf.has(state),
				`${name}: ${state} is in two groups`
			);
			groupOf.set(state, group);
		}
	return groupOf;
}

function declare(options: {
	name: string;
	tag: string;
	ignore: (state: unknown) => unknown;
	refuse: (state: unknown, event: unknown) => unknown;
	/** The policy for a pair no row names: it comes from data the types do not
	 *  cover. */
	unknown: MachinePolicy;
}) {
	const { name, tag } = options;
	function build(groups: Groups<string>, table: LooseTable) {
		const groupOf = groupByState(name, groups);
		/** The state's own rule, else its group's. A group name is not a state,
		 *  so it has no row of its own. A row that is one policy answers every
		 *  event with it. A state or an event that nothing names comes from data
		 *  the types do not cover: `options.unknown` answers it. */
		function ruleFor(state: string, event: string): LooseRule {
			const group = groupOf.get(state);
			const ownRow = Object.hasOwn(groups, state)
				? undefined
				: own(table, state);
			return (
				fromRow(ownRow, event) ??
				(group === undefined
					? undefined
					: fromRow(own(table, group), event)) ??
				options.unknown
			);
		}
		return {
			transition(
				state: Tagged<string>,
				event: AnyEvent,
				context?: unknown
			): unknown {
				const rule = ruleFor(state[tag] ?? "", event.type);
				if (typeof rule === "function")
					return rule(state, event, context);
				if (rule === "ignore") return options.ignore(state);
				invariant(
					rule === "refuse",
					`Illegal ${name} transition ${state[tag]} -[${event.type}]->`
				);
				return options.refuse(state, event);
			},
			isIn: (state: Tagged<string>, group: string) =>
				groupOf.get(state[tag] ?? "") === group,
		};
	}
	return {
		on: (table: LooseTable) => build({}, table),
		groups: (groups: Groups<string>) => ({
			on: (table: LooseTable) => build(groups, table),
		}),
	};
}

function unsupportedPolicy(): never {
	invariant(false, "This machine does not have that policy.");
}

/** A machine whose rules return the next state. `"ignore"` keeps the same
 *  state object; `"impossible"` is a bug and throws. */
export function machine<
	State extends Tagged<Tag>,
	Event extends AnyEvent,
	Context = NoContext,
	Tag extends string = "kind",
>(
	options: { name: string } & TagOption<Tag>
): Declaration<State, Event, Context, State, "ignore" | "impossible", Tag> {
	return declare({
		name: options.name,
		tag: options.tag ?? "kind",
		ignore: (state) => state,
		refuse: unsupportedPolicy,
		unknown: "impossible",
	}) as never;
}

/** The next state, and the work it asks the caller to do. */
export type Step<State, Effect> = { state: State; effects: Effect[] };

/** A machine whose rules return a `Step`. `"ignore"` keeps the state and asks
 *  for nothing. */
export function effectMachine<
	State extends Tagged<Tag>,
	Event extends AnyEvent,
	Context,
	Effect,
	Tag extends string = "kind",
>(
	options: { name: string } & TagOption<Tag>
): Declaration<
	State,
	Event,
	Context,
	Step<State, Effect>,
	"ignore" | "impossible",
	Tag
> {
	return declare({
		name: options.name,
		tag: options.tag ?? "kind",
		ignore: (state) => ({ state, effects: [] }),
		refuse: unsupportedPolicy,
		unknown: "impossible",
	}) as never;
}

/** A machine that answers with `Out`, and has an answer for an event a state
 *  does not allow: `"refuse"`. It refuses a state or an event it does not
 *  know too, so it can take input the types do not vouch for. */
export function refusingMachine<
	State extends Tagged<Tag>,
	Event extends AnyEvent,
	Context,
	Out,
	Tag extends string = "kind",
>(
	options: {
		name: string;
		refuse: (state: State, event: Event) => Out;
	} & TagOption<Tag>
): Declaration<State, Event, Context, Out, "refuse" | "impossible", Tag> {
	return declare({
		name: options.name,
		tag: options.tag ?? "kind",
		ignore: unsupportedPolicy,
		refuse: options.refuse as (state: unknown, event: unknown) => Out,
		unknown: "refuse",
	}) as never;
}
