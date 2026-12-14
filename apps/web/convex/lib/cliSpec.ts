// The annotation an agent (the jfloor CLI) reads for each function it may call,
// and the pure decisions the builders make from it. No database or runtime
// imports here: the builders in functions.ts do the I/O and call these.
import { convexToJson, type Value } from "convex/values";

import { FIELD_PRESENTATION } from "./fieldPresentation.ts";

export type ApprovalCategory = "delete" | "notify" | "access";

/** What each approval category does, in the words the approve page and the CLI's help use. The manifest carries it. */
export const APPROVAL_TAG_MEANING: Readonly<Record<ApprovalCategory, string>> =
	{
		delete: "Permanently deletes data.",
		notify: "Emails or pushes to members.",
		access: "Changes who can get in.",
	};

/** The sentence a single approval shows for each category: what approving it does. */
const APPROVAL_TAG_SENTENCE: Readonly<Record<ApprovalCategory, string>> = {
	delete: "Approving it deletes data permanently.",
	notify: "Approving it notifies members.",
	access: "Approving it changes who can get in.",
};

/** The short label a batch section shows for each category. */
const APPROVAL_TAG_LABEL: Readonly<Record<ApprovalCategory, string>> = {
	delete: "Deletes permanently",
	notify: "Notifies members",
	access: "Changes access",
};

const EFFECT_SEPARATOR = " ";
const LABEL_SEPARATOR = " · ";

/** How one kind of wording reads: the generic word per category, what a `notify` call that declares
 *  its notified people reads instead, and the separator between categories. */
type Wording = {
	generic: Readonly<Record<ApprovalCategory, string>>;
	declared: (notified: string) => string;
	separator: string;
};

const SENTENCE: Wording = {
	generic: APPROVAL_TAG_SENTENCE,
	declared: (who) => `Approving it notifies ${who}.`,
	separator: EFFECT_SEPARATOR,
};

const LABEL: Wording = {
	generic: APPROVAL_TAG_LABEL,
	declared: (who) => `Notifies ${who}`,
	separator: LABEL_SEPARATOR,
};

/** The words of each category a call declares, joined. Empty for no approval. */
function wordsOf(spec: CliSpec, wording: Wording): string {
	return (spec.approval ?? [])
		.map((category) =>
			category === "notify" && spec.notified !== undefined
				? wording.declared(spec.notified)
				: wording.generic[category]
		)
		.join(wording.separator);
}

/** What approving one call does, as sentences, one per category it declares. Empty for no approval. */
export function effectSentenceOf(spec: CliSpec): string {
	return wordsOf(spec, SENTENCE);
}

/** What one call's section of a batch says it does, as short labels joined. Empty for no approval. */
export function effectLabelOf(spec: CliSpec): string {
	return wordsOf(spec, LABEL);
}

/** Why a declared `notified` cannot stand, or undefined when it can. It replaces the generic `notify`
 *  wording, so the call must hold a notify approval, and the value must name someone. */
export function notifiedProblem(spec: CliSpec): string | undefined {
	if (spec.notified === undefined) return undefined;
	if (spec.notified.trim() === "")
		return `${spec.command}: notified must name who is told, e.g. "the assignee"`;
	return (spec.approval ?? []).includes("notify")
		? undefined
		: `${spec.command}: notified "${spec.notified}" names who is told, but the call holds no notify approval`;
}

/** What one row of a list command shows: `label · fact · fact`, each value read through the
 *  field map. `label` and each fact name a field of the row. `items` names the array field when
 *  the list sits inside an object (`{ capped, requests: [...] }`). A person, id or hidden field
 *  never names a row part: its companion (a name the query returns beside it) does. */
export type RowSpec = {
	label: string;
	facts?: readonly string[];
	items?: string;
};

export type CliSpec = {
	/** Command id, `<module>.<verb>`, e.g. "perks.decide". */
	command: string;
	/** The noun a result names, e.g. "task", "event", "perk", "person". Result lines read
	 *  `task: Check the fire extinguishers`. */
	entity: string;
	/** The past-tense verb a result line reads with, e.g. "created" in `task created: Check the fire extinguishers`.
	 *  Every command declares one; a build-time check fails an empty one. */
	done: string;
	/** The imperative verb an approval's heading reads with, e.g. "create" in `Create task · Dialog check`.
	 *  Every command declares one; a build-time check fails an empty one. */
	action: string;
	/** The record the call touched: the name of an arg that holds its id (or list of ids), `"result"`
	 *  when the returned value names it, or `"none"` when no record is touched (reads, uploads). A
	 *  result line and the held lines name that record through this declaration. The build checks
	 *  that an arg name is one the function's validator declares. */
	target: string;
	/** What the command does, one sentence. */
	describe: string;
	/** A list command's rows. Every command that returns a list declares it. */
	row?: RowSpec;
	/** When an agent should use it, written like a skill description. */
	whenToUse: string;
	/** Writes only: why it needs a human approval; empty means none. */
	approval?: readonly ApprovalCategory[];
	/** Who a `notify` approval tells, when that is not members in general: the words after "notifies",
	 *  e.g. "the assignee". The approve page's banner reads "Approving it notifies the assignee.", and a
	 *  batch section reads "Notifies the assignee". Declare it only on a call that holds the notify approval. */
	notified?: string;
	/** The values the handler applies when the call omits them, by arg name. An approval shows
	 *  them as lines marked as defaults, so a board member sees what the write will set. Declare
	 *  one only where the handler applies it. */
	defaults?: Readonly<Record<string, unknown>>;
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

/** The `target` values that name no arg: the returned value, or no record at all. */
export const RESULT_TARGET = "result";
export const NONE_TARGET = "none";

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

const NOT_ROW_KINDS = ["person", "id", "hidden"] as const;

/** Why a row spec names a field it cannot show, or undefined when it names none. A person, id
 *  or hidden field would print a bare id, so the row must use the name beside it instead. */
export function rowProblem(spec: CliSpec): string | undefined {
	if (spec.row === undefined) return undefined;
	const named = [spec.row.label, ...(spec.row.facts ?? [])];
	const bad = named.find((name) => {
		const kind = Object.hasOwn(FIELD_PRESENTATION, name)
			? FIELD_PRESENTATION[name]
			: undefined;
		return (
			kind !== undefined &&
			(NOT_ROW_KINDS as readonly string[]).includes(kind)
		);
	});
	return bad === undefined
		? undefined
		: `${spec.command}: row names "${bad}", a ${FIELD_PRESENTATION[bad]} field; name the companion field instead`;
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
