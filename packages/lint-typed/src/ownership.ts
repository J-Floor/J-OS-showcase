/**
 * Which rules lint:typed runs. An `oxlint-` directive naming one of them is
 * read here; any other rule name in an `oxlint-` directive is oxlint's own.
 */
import type { RuleGroup } from "./types.ts";

/** Whether a directive's rules are all typed, all oxlint's, or a mix. */
type Owner = "typed" | "oxlint" | "mixed";

/** The reason separator, as oxlint reads it: two or more dashes with whitespace
 *  before, and whitespace or the end after. */
const REASON_SEPARATOR = /\s-{2,}(?:\s|$)/u;
/** oxlint splits a directive's rule list on commas. */
const RULE_SEPARATOR = ",";

/** Every rule key that any group sets, across all groups. */
export function typedRuleNames(groups: RuleGroup[]): ReadonlySet<string> {
	return new Set(groups.flatMap((group) => Object.keys(group.rules)));
}

/** The rule names in a directive's body (the text after the directive keyword).
 *  The reason after the separator is not read as rules. */
export function rulesOf(body: string): string[] {
	const list = body.split(REASON_SEPARATOR, 1)[0] ?? "";
	return list
		.split(RULE_SEPARATOR)
		.map((name) => name.trim())
		.filter((name) => name !== "");
}

/** Who owns a directive's rules. An empty list counts as typed (a bare
 *  `oxlint-enable`); callers that need a named rule check the length first. */
export function ownerOf(rules: string[], typed: ReadonlySet<string>): Owner {
	const typedCount = rules.filter((rule) => typed.has(rule)).length;
	if (typedCount === rules.length) return "typed";
	return typedCount === 0 ? "oxlint" : "mixed";
}
