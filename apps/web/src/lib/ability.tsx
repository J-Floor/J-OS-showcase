import {
	AbilityBuilder,
	createMongoAbility,
	type MongoAbility,
} from "@casl/ability";
import { invariant } from "@j-os/result";
import {
	createContext,
	createMemo,
	useContext,
	Show,
	type Accessor,
	type JSX,
} from "solid-js";

import {
	PERMISSION_ENTRIES,
	type Action,
	type Subject,
} from "../../convex/lib/permissions.ts";
import type { ACCESS_TIERS } from "../../convex/lib/roles.ts";

/**
 * App authorization, built on CASL (`@casl/ability` is framework-agnostic; this
 * file is the thin Solid binding — there is no `@casl/solid`). The grants come
 * from `PERMISSIONS` (`convex/lib/permissions.ts`), the same table the Convex
 * gates use, so a button and the function behind it cannot disagree. This is
 * for gating UI affordances only; the server gate is the source of truth.
 */
export type { Action, Subject };
/** One thing a role may do: what a gated item or page asks the ability. */
export type Permission = { action: Action; subject: Subject };
export type AppAbility = MongoAbility<[Action, Subject]>;
export type Role = (typeof ACCESS_TIERS)[number] | "none";

export function defineAbilityFor(role: Role): AppAbility {
	const { can, build } = new AbilityBuilder<AppAbility>(createMongoAbility);
	for (const { action, subject, tiers } of PERMISSION_ENTRIES)
		if ((tiers as readonly string[]).includes(role)) can(action, subject);
	return build();
}

const AbilityContext = createContext<Accessor<AppAbility>>();

export function AbilityProvider(props: {
	role: Role;
	children: JSX.Element;
}): JSX.Element {
	// Reactive: rebuilds if the role resolves/changes (props are tracked getters).
	const ability = createMemo(() => defineAbilityFor(props.role));
	return (
		<AbilityContext.Provider value={ability}>
			{props.children}
		</AbilityContext.Provider>
	);
}

/**
 * The current ability accessor. Use `useCan()` for checks with a literal
 * action; keep this accessor where a function needs the ability object itself
 * (for example `visibleNotes`).
 */
export function useAbility(): Accessor<AppAbility> {
	const context = useContext(AbilityContext);
	invariant(context, "useAbility must be used within an <AbilityProvider>");
	return context;
}

/** A permission check that reads as a question: `can.I("manage").the("Space")`,
 *  or `can.I.open(desc)` for an entity kind that names its own permission. */
export type CanSentence = {
	I: ((action: Action) => {
		a(subject: Subject): boolean;
		an(subject: Subject): boolean;
		the(subject: Subject): boolean;
	}) & {
		open(desc: { ability: Permission }): boolean;
	};
};

/**
 * Builds the `can.I(action).the(subject)` sentence over an ability accessor.
 * The accessor is read on each answer, so a call inside a memo, effect or JSX
 * stays reactive to role changes. `a` / `an` / `the` are equivalent, as on
 * `<Can>`. `I.open` exists for a descriptor that carries its own permission.
 */
export function sentenceFor(
	ability: Accessor<Pick<AppAbility, "can">>
): CanSentence {
	function ask(action: Action) {
		function canDo(subject: Subject): boolean {
			return ability().can(action, subject);
		}
		return { a: canDo, an: canDo, the: canDo };
	}
	return {
		I: Object.assign(ask, {
			open: (desc: { ability: Permission }) =>
				ability().can(desc.ability.action, desc.ability.subject),
		}),
	};
}

/** The current viewer's `can.I(action).the(subject)`. */
export function useCan(): CanSentence {
	return sentenceFor(useAbility());
}

/** Someone in this role, for tests: `someoneIn("board").can("view").the("Log")`,
 *  `someoneIn("board").can.open(desc)`. */
export function someoneIn(role: Role): { can: CanSentence["I"] } {
	return { can: sentenceFor(() => defineAbilityFor(role)).I };
}

/**
 * Renders `children` only when the current ability permits action `I` on a
 * subject. The subject is passed via whichever grammatical alias reads best —
 * `a` / `an` / `the` (mirroring CASL's React `Can` aliases); they are
 * equivalent. Pass exactly one.
 */
export function Can(props: {
	I: Action;
	a?: Subject;
	an?: Subject;
	the?: Subject;
	children: JSX.Element;
	fallback?: JSX.Element;
}): JSX.Element {
	const can = useCan();
	function allowed(): boolean {
		const subject = props.a ?? props.an ?? props.the;
		return subject !== undefined && can.I(props.I).the(subject);
	}
	return (
		<Show when={allowed()} fallback={props.fallback}>
			{props.children}
		</Show>
	);
}
