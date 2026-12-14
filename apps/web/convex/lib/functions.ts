/* oxlint-disable eslint/no-restricted-imports -- the one module that builds functions from the raw generated builders; every other module imports the trigger-wrapped ones from here */
import { invariant } from "@j-os/result";
import {
	customAction,
	customCtx,
	customCtxAndArgs,
	customMutation,
	customQuery,
} from "convex-helpers/server/customFunctions";
import { Triggers } from "convex-helpers/server/triggers";
import type { Auth } from "convex/server";
import { makeFunctionReference } from "convex/server";
import { v } from "convex/values";

import type { DataModel, Id } from "../_generated/dataModel";
import {
	action,
	httpAction,
	internalAction,
	internalMutation as rawInternalMutation,
	internalQuery,
	mutation as rawMutation,
	query,
	type ActionCtx,
	type MutationCtx,
	type QueryCtx,
} from "../_generated/server";

import { consumeApproval } from "./approvalConsume.ts";
import { requireCaller } from "./authGuard.ts";
import { registerCascadeTriggers } from "./cascadeTriggers.ts";
import {
	APPROVAL_ID_ARG,
	type CliSpec,
	approvalApplies,
	canonicalArgsJson,
	cliArgsDecision,
	cliGateDecision,
	cliSessionOf,
	declaresPath,
	isCliIdentity,
	hasForbiddenArgs,
	needsApproval,
	NONE_TARGET,
	RESULT_TARGET,
	notifiedProblem,
	rowProblem,
} from "./cliSpec.ts";
import { personForLogin } from "./currentPerson.ts";
import type { AuthError } from "./errors/auth.ts";
import type { Tier } from "./lifecycleTypes.ts";
import { registerLinkTriggers } from "./linkTriggers.ts";
import { tiersFor, type Action, type SubjectOf } from "./permissions.ts";
import { refuse, unwrap } from "./result.ts";

/** Runs on every write made through the builders below. Register a table's
 *  triggers in its own lib module and call it from here, so every builder
 *  sees them before the first write. */
export const triggers = new Triggers<DataModel>();
registerLinkTriggers(triggers);
registerCascadeTriggers(triggers);

const mutation = customMutation(rawMutation, customCtx(triggers.wrapDB));
// tsgolint-disable-next-line gated-endpoints -- this module defines the builders; internalMutation is the trigger-wrapped one the allowed list names
export const internalMutation = customMutation(
	rawInternalMutation,
	customCtx(triggers.wrapDB)
);
export { httpAction, internalAction, internalQuery };

/**
 * The builders for a function the permission table gates:
 * `can("manage").the("Guests").asMutation({...})`. The tiers come from
 * `PERMISSIONS`, which also builds the app's ability.
 */
export function can<ActionName extends Action>(action: ActionName) {
	return {
		the: (subject: SubjectOf<ActionName> & string) => {
			const tiers = tiersFor(action, subject);
			return {
				...forTiers(tiers),
				viaCli: (spec: CliSpec) => forTiers(tiers, spec),
			};
		},
	};
}

/** The CLI gate, run before each builder's own check. A CLI caller reaches only
 *  a function annotated with `.viaCli()`, and never one of its forbidden args. */
export async function gateCliCall(
	context: { auth: Auth },
	spec: CliSpec | undefined,
	args: Record<string, unknown>
): Promise<void> {
	const identity = await context.auth.getUserIdentity();
	if (cliGateDecision(identity, spec) === "notExposed")
		refuse({ type: "CliNotExposed" });
	if (
		isCliIdentity(identity) &&
		spec !== undefined &&
		cliArgsDecision(spec, args) === "forbidden"
	)
		refuse({ type: "CliNotExposed" });
}

/** The CLI gate as a customization: the identity check. A customization's
 *  `input` gets only the args it declares, and this one declares none, so the
 *  forbidden-arg check is in `withCliArgsGate`, inside the handler. */
function cliGate(spec: CliSpec | undefined) {
	return customCtxAndArgs({
		args: {},
		input: async (context: { auth: Auth }) => {
			await gateCliCall(context, spec, {});
			return { ctx: {}, args: {} };
		},
	});
}

type Definition = {
	args?: Record<string, unknown>;
	handler: (context: never, args: never) => unknown;
};

type CliKind = "query" | "mutation" | "action";

/** What spending one approval takes: the row, and the call it covers. */
export type SpendInput = {
	approvalId: Id<"cliApprovals">;
	sessionId: string;
	subject: string;
	command: string;
	argsJson: string;
};

const SPEND_APPROVAL = makeFunctionReference<"mutation", SpendInput, null>(
	"cli/approvals:consume"
);

/** Spends the approval for one CLI call, in the transaction that runs the
 *  call. The requester is the person signed in as `subject`. A refusal throws,
 *  which rolls the spend back. */
export async function spendCliApproval(
	context_: MutationCtx,
	input: SpendInput
): Promise<void> {
	const person = await personForLogin(context_, input.subject);
	if (person === null) refuse({ type: "CliApprovalRequired" });
	unwrap(
		await consumeApproval(context_, {
			approvalId: input.approvalId,
			sessionId: input.sessionId,
			personId: person._id,
			command: input.command,
			argsJson: input.argsJson,
		})
	);
}

/** The approval check for one CLI call, after the CLI gate. A web caller sends
 *  no approval id. A CLI call that needs an approval must send one, and it is
 *  spent here: in the mutation itself, or in an internal mutation an action runs
 *  first. */
async function checkApproval(
	context: { auth: Auth },
	call: {
		spec: CliSpec;
		kind: CliKind;
		args: Record<string, unknown>;
		approvalId: unknown;
	}
): Promise<void> {
	const { spec, kind, args, approvalId } = call;
	const identity = await context.auth.getUserIdentity();
	if (identity === null || !isCliIdentity(identity)) {
		if (approvalId !== undefined) refuse({ type: "CliNotExposed" });
		return;
	}
	if (!approvalApplies(spec, args)) return;
	if (approvalId === undefined) refuse({ type: "CliApprovalRequired" });
	const sessionId = cliSessionOf(identity);
	if (sessionId === null) refuse({ type: "CliNotExposed" });
	const input: SpendInput = {
		approvalId: approvalId as Id<"cliApprovals">,
		sessionId,
		subject: identity.subject,
		command: spec.command,
		argsJson: canonicalArgsJson(args),
	};
	if (kind === "action") {
		await (context as ActionCtx).runMutation(SPEND_APPROVAL, input);
		return;
	}
	await spendCliApproval(context as MutationCtx, input);
}

/** Build-time check: `approvalWhenArgs` is unset, or a non-empty list of args
 *  the function declares. A wrong list would silently skip or always require
 *  the approval, so it fails the build instead. */
function checkApprovalWhenArgs(spec: CliSpec, declared: readonly string[]) {
	const when = spec.approvalWhenArgs;
	invariant(
		when === undefined ||
			(when.length > 0 && when.every((name) => declared.includes(name))),
		`${spec.command}: approvalWhenArgs must be unset, or a non-empty list of the function's own args`
	);
}

/** Build-time check: every forbidden arg is a dot path the function's args
 *  validator declares. A path it does not declare would never match a call,
 *  so the refusal would silently not happen. */
function checkForbiddenArgs(spec: CliSpec, declared: Record<string, unknown>) {
	const paths = spec.forbiddenArgs ?? [];
	for (const path of paths)
		invariant(
			declaresPath(declared, path),
			`${spec.command}: forbiddenArgs "${path}" must name an arg the function's validator declares`
		);
}

/** True when `args` is a map of validators, the shape the arg checks read.
 *  A whole validator (`v.object(...)`) is not: its own keys are not args. */
function isArgsMap(args: unknown): boolean {
	if (args === undefined) return true;
	if (typeof args !== "object" || args === null) return false;
	return (args as { isConvexValidator?: unknown }).isConvexValidator !== true;
}

/** Build-time check: the words a result line reads with are set: the entity noun, the past-tense
 *  verb, the imperative action an approval reads with, and the record the call touches (an arg name, `result` or `none`). */
function checkWords(spec: CliSpec) {
	invariant(
		spec.entity.trim() !== "",
		`${spec.command}: entity must name the noun a result is about`
	);
	invariant(
		spec.done.trim() !== "",
		`${spec.command}: done must name the past-tense verb a result reads with`
	);
	invariant(
		spec.action.trim() !== "",
		`${spec.command}: action must name the imperative verb an approval's heading reads with`
	);
	invariant(
		spec.target.trim() !== "",
		`${spec.command}: target must name the arg that holds the touched record, "result" or "none"`
	);
}

/** Build-time check: a target that names an arg must name one the function's validator declares,
 *  so a result line never names a record through an arg that is not there. */
function checkTarget(spec: CliSpec, declared: Record<string, unknown>) {
	const isNamed =
		spec.target !== RESULT_TARGET && spec.target !== NONE_TARGET;
	invariant(
		!isNamed || Object.hasOwn(declared, spec.target),
		`${spec.command}: target "${spec.target}" must name an arg the function's validator declares, or be "result" or "none"`
	);
}

/** Build-time check: a row names only fields a row can show. */
function checkRow(spec: CliSpec) {
	const problem = rowProblem(spec);
	invariant(problem === undefined, problem ?? "");
}

/** Build-time check: a declared `notified` has a notify approval to replace its wording. */
function checkNotified(spec: CliSpec) {
	const problem = notifiedProblem(spec);
	invariant(problem === undefined, problem ?? "");
}

/** Build-time checks on a definition's args: the spec's arg rules need an
 *  args map, and every arg they name is one the map declares. */
function checkArgumentRules(definition: Definition, spec: CliSpec) {
	const hasArgumentChecks =
		needsApproval(spec) ||
		hasForbiddenArgs(spec) ||
		(spec.approvalWhenArgs?.length ?? 0) > 0;
	invariant(
		!hasArgumentChecks || isArgsMap(definition.args),
		`${spec.command}: forbiddenArgs, approvalWhenArgs and approval need args written as an object of validators`
	);
	checkApprovalWhenArgs(spec, Object.keys(definition.args ?? {}));
	checkForbiddenArgs(spec, definition.args ?? {});
	checkTarget(spec, definition.args ?? {});
}

/** The CLI checks on a handler's real args: the forbidden args, then the
 *  approval a call needs. It wraps the handler, not the customization, so the
 *  function keeps its own args validator. The approval id is declared on the
 *  definition, not in a customization: `approvalWhenArgs` needs the call's
 *  other args, and a customization's `input` gets only the args it declares.
 *  The approval id is removed here, so the handler never sees it. The
 *  customization's identity and tier checks run first. */
function withCliArgsGate<Registered extends Definition>(
	definition: Registered,
	spec: CliSpec | undefined,
	kind: CliKind
): Registered {
	if (spec === undefined) return definition;
	checkArgumentRules(definition, spec);
	checkWords(spec);
	checkRow(spec);
	checkNotified(spec);
	const requiresApproval = needsApproval(spec);
	if (!requiresApproval && !hasForbiddenArgs(spec)) return definition;
	// A held call is a mutation: its approval is spent in the same transaction as the write. An
	// action's spend would not roll back when the action fails after it, so an action cannot be held.
	invariant(
		!(requiresApproval && kind !== "mutation"),
		`${spec.command}: only a mutation can be held, and this is a ${kind}`
	);
	const handler = definition.handler as (
		context: unknown,
		args: Record<string, unknown>
	) => unknown;
	return {
		...definition,
		args: requiresApproval
			? {
					...definition.args,
					[APPROVAL_ID_ARG]: v.optional(v.id("cliApprovals")),
				}
			: definition.args,
		handler: async (
			context: { auth: Auth },
			allArgs: Record<string, unknown>
		) => {
			const { [APPROVAL_ID_ARG]: approvalId, ...args } = allArgs;
			await gateCliCall(context, spec, args);
			await checkApproval(context, { spec, kind, args, approvalId });
			return handler(context, args);
		},
	};
}

/** Marks a function built through `.viaCli()` with its spec, for the manifest
 *  script. Non-enumerable, so the function's own keys do not change. */
function withCliSpec<Registered extends object>(
	registered: Registered,
	spec: CliSpec | undefined
): Registered {
	if (spec !== undefined)
		Object.defineProperty(registered, "cliSpec", {
			value: spec,
			enumerable: false,
		});
	return registered;
}

/** Wraps one builder (`query`, `mutation` or `action`) so each definition it
 *  receives goes through `withCliArgsGate` and the function carries `spec`.
 *  The cast keeps the builder's own generic type for the caller. */
function gated<Build extends (definition: never) => object>(
	build: Build,
	spec: CliSpec | undefined,
	kind: CliKind
): Build {
	// Convex also takes the bare handler: it is the definition `{ handler }`.
	function gatedBuild(definition: Definition | Definition["handler"]) {
		const whole =
			typeof definition === "function"
				? { handler: definition }
				: definition;
		return withCliSpec(
			build(withCliArgsGate(whole, spec, kind) as never),
			spec
		);
	}
	return gatedBuild as unknown as Build;
}

/** The query, mutation and action builders with the CLI gate. `spec` is set
 *  only through `.viaCli()`; without it a CLI caller is refused. */
function cliGatedBuilders(spec?: CliSpec) {
	return {
		asQuery: gated(customQuery(query, cliGate(spec)), spec, "query"),
		asMutation: gated(
			customMutation(mutation, cliGate(spec)),
			spec,
			"mutation"
		),
		asAction: gated(customAction(action, cliGate(spec)), spec, "action"),
	};
}

/**
 * The builders for a function whose check is more than a tier set: door
 * presence, the caller's own row or onboarding. Its handler must call
 * `requireCaller(...).toBeAmong`, `personForCurrentUser` or a helper or
 * internal query that does; `security.invariants.test.ts` fails a handler that
 * reaches none.
 */
export const gatedInHandler = {
	...cliGatedBuilders(),
	viaCli: (spec: CliSpec) => cliGatedBuilders(spec),
};

/**
 * The builders for a function public by design: sign-in, public forms,
 * emailed confirm links, the public event page. Each one is listed with its
 * reason in `PUBLIC_ON_PURPOSE` (`security.invariants.test.ts`), which also
 * fails a `publicEndpoint` function that is not listed there.
 */
export const publicEndpoint = {
	...cliGatedBuilders(),
	viaCli: (spec: CliSpec) => cliGatedBuilders(spec),
};

/** For an action's gate (an action has no database): the refusal
 *  `requireCaller(...).toBeAmong` gives the caller for these tiers, or null. */
export const callerRefusal = internalQuery({
	args: { tiers: v.array(v.string()) },
	handler: async (context, { tiers }): Promise<AuthError | null> => {
		const person = await requireCaller(context).toBeAmong(tiers as Tier[]);
		return person.isErr() ? person.error : null;
	},
});

const CALLER_REFUSAL = makeFunctionReference<
	"query",
	{ tiers: string[] },
	AuthError | null
>("lib/functions:callerRefusal");

/** A query, a mutation and an action open to these tiers only. A query or
 *  mutation handler finds the caller's person row on `context.viewer`; an
 *  action has none. */
function forTiers(tiers: readonly Tier[], spec?: CliSpec) {
	async function viewer(context: QueryCtx) {
		await gateCliCall(context, spec, {});
		return {
			viewer: unwrap(await requireCaller(context).toBeAmong(tiers)),
		};
	}
	return {
		asQuery: gated(
			customQuery(
				query,
				customCtxAndArgs({
					args: {},
					input: async (context: QueryCtx) => ({
						ctx: await viewer(context),
						args: {},
					}),
				})
			),
			spec,
			"query"
		),
		asMutation: gated(
			customMutation(
				rawMutation,
				customCtxAndArgs({
					args: {},
					input: async (context: MutationCtx) => ({
						ctx: {
							...triggers.wrapDB(context),
							...(await viewer(context)),
						},
						args: {},
					}),
				})
			),
			spec,
			"mutation"
		),
		asAction: gated(
			customAction(
				action,
				customCtxAndArgs({
					args: {},
					input: async (context: ActionCtx) => {
						await gateCliCall(context, spec, {});
						const refusal = await context.runQuery(CALLER_REFUSAL, {
							tiers: [...tiers],
						});
						if (refusal !== null) refuse(refusal);
						return { ctx: {}, args: {} };
					},
				})
			),
			spec,
			"action"
		),
	};
}
