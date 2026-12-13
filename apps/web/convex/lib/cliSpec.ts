// The annotation an agent (the jfloor CLI) reads for each function it may call,
// and the pure decisions the builders make from it. No database or runtime
// imports here: the builders in functions.ts do the I/O and call these.
import { convexToJson, type Value } from "convex/values";

export type ApprovalCategory = "delete" | "notify" | "access";

export type CliSpec = {
	/** Command id, `<module>.<verb>`, e.g. "perks.decide". */
	command: string;
	/** What the command does, one sentence. */
	describe: string;
	/** When an agent should use it, written like a skill description. */
	whenToUse: string;
	/** Writes only: why it needs a human approval; empty means none. */
	approval?: readonly ApprovalCategory[];
	/** Usual follow-up commands, by id. */
	next?: readonly string[];
	/** The CLI refuses a call that sets any of these to a truthy value. Each
	 *  entry is a dot path from the call's args: `"force"`, or
	 *  `"decision.blockDoor"` through a nested object. An array met on the way
	 *  is checked element by element, and a path that ends on an array checks
	 *  its elements too, so `[]` counts as unset and `[false]` does not refuse.
	 *  A path through a record is refused at build time: its keys are dynamic. */
	forbiddenArgs?: readonly string[];
	/** When set, approval applies only if one of these args is present in the call. */
	approvalWhenArgs?: readonly string[];
};

/** The one arg an approval adds to a function. It names a cliApprovals row,
 *  never a document, and the builder removes it before the handler runs. */
export const APPROVAL_ID_ARG = "approvalId";

export const CLI_USER_AGENT_PREFIX = "jfloor-cli/";

export const CLI_CLIENT = "cli";
export const WEB_CLIENT = "web";

export function isCliIdentity(identity: object | null): boolean {
	return (
		identity !== null &&
		"client" in identity &&
		identity.client === CLI_CLIENT
	);
}

const SESSION_CLAIM = "sessionId";

/** The CLI session a CLI identity carries, or null for any other identity. */
export function cliSessionOf(identity: object | null): string | null {
	if (!isCliIdentity(identity)) return null;
	const claim = (identity as Record<string, unknown>)[SESSION_CLAIM];
	return typeof claim === "string" ? claim : null;
}

export function needsApproval(spec: CliSpec): boolean {
	return (spec.approval?.length ?? 0) > 0;
}

/** A CLI caller reaches only a function annotated with `.viaCli()`. A web or
 *  signed-out caller is decided later by the tier gate, so it is allowed here. */
export function cliGateDecision(
	identity: object | null,
	spec: CliSpec | undefined
): "allow" | "notExposed" {
	if (!isCliIdentity(identity)) return "allow";
	return spec === undefined ? "notExposed" : "allow";
}

/** The values a dot path reaches: through nested objects, and through every
 *  element of an array met on the way, including when the path ends on an
 *  array (its elements are the values). A missing key reaches nothing. */
export function valuesAtPath(value: unknown, path: string): unknown[] {
	return reachedBy(value, path.split("."));
}

function reachedBy(value: unknown, segments: readonly string[]): unknown[] {
	if (Array.isArray(value))
		return value.flatMap((item) => reachedBy(item, segments));
	if (segments.length === 0) return [value];
	if (value === null || typeof value !== "object") return [];
	const head = segments.at(0);
	return head === undefined
		? []
		: reachedBy(
				(value as Record<string, unknown>)[head],
				segments.slice(1)
			);
}

/** Whether a dot path names a field the args validators declare, walking the
 *  same way `valuesAtPath` walks the values: object fields, every member of a
 *  union, an array's element. A record's value is refused: its keys are
 *  dynamic, so no path through one can name a field for certain. `args` maps
 *  each arg name to its validator. */
export function declaresPath(
	args: Readonly<Record<string, unknown>>,
	path: string
): boolean {
	const segments = path.split(".");
	const head = segments.at(0);
	return head !== undefined && head in args
		? validatorDeclares(args[head], segments.slice(1))
		: false;
}

type ValidatorShape = {
	kind?: unknown;
	fields?: Record<string, unknown>;
	members?: unknown[];
	element?: unknown;
};

function validatorDeclares(validator: unknown, segments: string[]): boolean {
	if (segments.length === 0) return true;
	if (validator === null || typeof validator !== "object") return false;
	const shape = validator as ValidatorShape;
	switch (shape.kind) {
		case "object":
			return objectDeclares(shape.fields, segments);
		case "union":
			return (shape.members ?? []).some((member) =>
				validatorDeclares(member, segments)
			);
		case "array":
			return validatorDeclares(shape.element, segments);
		default:
			return false;
	}
}

function objectDeclares(
	fields: Record<string, unknown> | undefined,
	segments: string[]
): boolean {
	const head = segments.at(0);
	return (
		head !== undefined &&
		fields !== undefined &&
		head in fields &&
		validatorDeclares(fields[head], segments.slice(1))
	);
}

/** A CLI call that sets any forbidden arg to a truthy value is refused. */
export function cliArgsDecision(
	spec: CliSpec,
	args: Record<string, unknown>
): "allow" | "forbidden" {
	const isForbidden = (spec.forbiddenArgs ?? []).some((path) =>
		valuesAtPath(args, path).some((value) => Boolean(value))
	);
	return isForbidden ? "forbidden" : "allow";
}

/** Whether the spec names any arg a call must not set. */
export function hasForbiddenArgs(spec: CliSpec): boolean {
	return (spec.forbiddenArgs?.length ?? 0) > 0;
}

/** Whether approval is required for this call. With `approvalWhenArgs` set,
 *  only a call that carries one of those args needs it. */
export function approvalApplies(
	spec: CliSpec,
	args: Record<string, unknown>
): boolean {
	if (!needsApproval(spec)) return false;
	const when = spec.approvalWhenArgs;
	if (when === undefined) return true;
	return when.some((name) => args[name] !== undefined);
}

/** The args as canonical JSON: keys sorted at every depth, so two calls with
 *  the same values give the same string. The top-level approval id is the
 *  call's own argument, not part of what was approved, so it is dropped. */
export function canonicalArgsJson(args: Record<string, unknown>): string {
	const approved = Object.entries(args).filter(
		([key]) => key !== APPROVAL_ID_ARG
	);
	const json = convexToJson(Object.fromEntries(approved) as Value);
	return JSON.stringify(sortedKeys(json));
}

function sortedKeys(value: unknown): unknown {
	if (Array.isArray(value)) return value.map((item) => sortedKeys(item));
	if (value !== null && typeof value === "object")
		return Object.fromEntries(
			Object.keys(value)
				.sort()
				.map((key) => [
					key,
					sortedKeys((value as Record<string, unknown>)[key]),
				])
		);
	return value;
}
