// The held-card spec of each person command. Every state change is computed by the backend's own
// machine: `loadFacts` reads the facts, `reduce` (the same transition table the write uses) gives the
// next state and its effects, and `eventForDecision` maps a board decision to its event. Nothing here
// copies a rule. A refused event shows no change: the call would fail, so there is nothing to approve.
import type { Value } from "convex/values";

import type { Doc } from "../../_generated/dataModel";
import { eventForDecision } from "../../applications.ts";
import { normalizeEmail } from "../../lib/emailAddress.ts";
import type { InputError } from "../../lib/errors/input.ts";
import { reduce, stateOf } from "../../lib/lifecycle.ts";
import { windowLocalOf } from "../../lib/lifecycleEffects.ts";
import type {
	Effect,
	LifecycleEvent,
	Stage,
	Tier,
} from "../../lib/lifecycleTypes.ts";
import { normalizeText, requiredText } from "../../lib/validate.ts";
import { loadFacts } from "../../lifecycle.ts";
import type { CardChange, HeldCardSpecs, Reader } from "../heldCard.ts";

type Args = Record<string, Value>;

/** The record a change reads: the person the call names, read as the backend reads it. */
function personOf(record: Record<string, Value>): Doc<"people"> {
	return record as unknown as Doc<"people">;
}

/** The changes a lifecycle event makes to a person: the tier and stage the machine lands in, and the
 *  access window and host its effects set or clear. Empty when the machine refuses the event. */
async function transitionChanges(
	context: Reader,
	person: Doc<"people">,
	event: LifecycleEvent
): Promise<CardChange[]> {
	const facts = await loadFacts(context, person, event);
	const result = reduce(stateOf(person), event, facts);
	if (result.isErr()) return [];
	const { next, effects } = result.value;
	const [tier, stage] = next.split(".") as [Tier, Stage];
	const changes: CardChange[] = [];
	if (tier !== person.tier)
		changes.push({ field: "tier", before: person.tier, after: tier });
	if (stage !== person.stage)
		changes.push({ field: "stage", before: person.stage, after: stage });
	return [...changes, ...effectChanges(person, effects)];
}

/** The changes a window makes: its end, and the local day the sheet dates it by (the same value the effect
 *  stores, `windowLocalOf`). A cleared window (`until` undefined) reads null for both. A value the person
 *  already holds is no change. */
function windowChanges(
	person: Doc<"people">,
	until: number | undefined
): CardChange[] {
	const changes: CardChange[] = [
		{
			field: "accessUntil",
			before: person.accessUntil ?? null,
			after: until ?? null,
		},
		{
			field: "accessUntilLocal",
			before: person.accessUntilLocal ?? null,
			after: windowLocalOf(until) ?? null,
		},
	];
	return changes.filter(
		(change) =>
			JSON.stringify(change.before) !== JSON.stringify(change.after)
	);
}

/** The access window and host changes the machine's effects make. */
function effectChanges(person: Doc<"people">, effects: Effect[]): CardChange[] {
	return effects.flatMap((effect): CardChange[] => {
		if (effect.type === "SET_WINDOW")
			return windowChanges(person, effect.until);
		if (effect.type === "CLEAR_WINDOW")
			return windowChanges(person, undefined);
		if (effect.type === "SET_HOST")
			return [
				{
					field: "hostedById",
					before: person.hostedById ?? null,
					after: effect.hostedById,
					table: "people",
				},
			];
		return [];
	});
}

/** A transition's card, for the one event every by-id call of the command applies to each person. */
function eventChange(event: (args: Args) => LifecycleEvent) {
	return (context: Reader, record: Args, args: Args) =>
		transitionChanges(context, personOf(record), event(args));
}

/** Each venture field a flat `people.update` arg writes, by its arg name (the schema nests them). */
const VENTURE_KEY: Partial<Record<string, string>> = {
	ventureName: "name",
	description: "description",
	whyJoin: "whyJoin",
	pastBuilt: "pastBuilt",
	referral: "referral",
	teamSize: "teamSize",
	productStage: "productStage",
	fundingStage: "fundingStage",
};

/** Free text (and an enum, which trims to itself) as the handler stores it: trimmed, blank clears. */
function storeText(raw: Value): Value {
	return typeof raw === "string" || raw === null
		? (normalizeText(raw) ?? null)
		: raw;
}

/** The stored value of each arg the handler treats specially; the rest are stored as text or as passed. */
const STORERS: Partial<Record<string, (raw: Value) => Value>> = {
	firstName: (raw) => storedNameOf("firstName", raw),
	lastName: (raw) => storedNameOf("lastName", raw),
	email: (raw) => normalizeEmail(raw as string),
};

/** The value `people.update` stores for one arg, through the handler's own helpers: a name is required
 *  (a blank one is refused, so the card shows the blank as the call sent it), an email is normalized, text
 *  is trimmed (blank clears), and any other arg is stored as passed. */
function storedArgument(name: string, raw: Value): Value {
	return (STORERS[name] ?? storeText)(raw);
}

/** A required name as the handler stores it: trimmed, or the blank as sent when refused. */
function storedNameOf(name: string, raw: Value): string {
	const stored = requiredText<InputError>(raw as string, {
		type: name === "firstName" ? "FirstNameRequired" : "LastNameRequired",
	});
	return stored.isOk() ? stored.value : (raw as string);
}

/** A value the person holds, as the handler stores an arg of its name, so the held and the new value compare
 *  on the same footing (a legacy row can hold an address or text the handler would store trimmed). */
function storedHeldValue(name: string, held: Value | undefined): Value {
	return held === undefined || held === null
		? null
		: storedArgument(name, held);
}

/** The changed fields of a `people.update`: each passed arg whose stored value differs from what the
 *  person holds, both read as the handler stores them. A venture arg reads `venture[<key>]`, the nested
 *  schema path. */
function updateChanges(person: Doc<"people">, args: Args): CardChange[] {
	const changes: CardChange[] = [];
	for (const [name, raw] of Object.entries(args)) {
		if (name === "id") continue;
		const venture = VENTURE_KEY[name];
		const held =
			venture === undefined
				? (person as unknown as Record<string, Value | undefined>)[name]
				: (
						person.venture as
							| Record<string, Value | undefined>
							| undefined
					)?.[venture];
		const before = storedHeldValue(name, held);
		const after = storedArgument(name, raw);
		if (JSON.stringify(before) === JSON.stringify(after)) continue;
		changes.push({ field: name, before, after });
	}
	return changes;
}

/** A `guests.set-host`: the host the call sets (null clears it), when it differs from the one held. */
function hostChanges(person: Doc<"people">, args: Args): CardChange[] {
	const before = person.hostedById ?? null;
	const after = args.hostedById ?? null;
	if (JSON.stringify(before) === JSON.stringify(after)) return [];
	return [{ field: "hostedById", before, after, table: "people" }];
}

/** The board-only step a `people.complete-board-step` ticks: the card shows the step's id (the card names
 *  it from BOARD_STEPS), not yet ticked before and ticked after. Already ticked: no change. */
function boardStepChanges(person: Doc<"people">, args: Args): CardChange[] {
	const stepId = args.stepId as string;
	const isDone = person.onboarding?.boardSteps?.[stepId] !== undefined;
	return isDone ? [] : [{ field: "boardStep", before: null, after: stepId }];
}

export const PEOPLE_CARD_SPECS: HeldCardSpecs = {
	"people.update": {
		change: (_context, record, args) =>
			Promise.resolve(updateChanges(personOf(record), args)),
	},
	"people.transition": {
		change: eventChange((args) => args.event as LifecycleEvent),
	},
	"people.transition-many": {
		change: eventChange((args) => args.event as LifecycleEvent),
	},
	"people.kick-out": {
		change: eventChange(() => ({ type: "KICK_OUT" })),
	},
	"people.complete-board-step": {
		change: (_context, record, args) =>
			Promise.resolve(boardStepChanges(personOf(record), args)),
	},
	"applications.decide": {
		change: eventChange((args) =>
			eventForDecision(
				args.decision as Parameters<typeof eventForDecision>[0]
			)
		),
	},
	"applications.decide-many": {
		change: eventChange((args) =>
			eventForDecision(
				args.decision as Parameters<typeof eventForDecision>[0]
			)
		),
	},
	"guests.set-access": {
		change: eventChange((args) => ({
			type: "EXTEND_WINDOW",
			until: args.expiresAt as number,
		})),
	},
	"guests.set-host": {
		change: (_context, record, args) =>
			Promise.resolve(hostChanges(personOf(record), args)),
	},
	"guests.upgrade-to-member": {
		change: eventChange(() => ({ type: "PROMOTE_TO_MEMBER" })),
	},
};
