import { err, ok, Result } from "neverthrow";
/**
 * Honours the oxlint disable comments in a file for the typed rules
 * (tsrs-lint's diagnostics), read the way ESLint reads its own:
 * `oxlint-disable-next-line <rule>`, `oxlint-disable-line <rule>`, and the
 * block pair `oxlint-disable` / `oxlint-enable`. oxlint reads the same comments
 * for its own rules, so a directive is read here only when every rule it names
 * is typed. Rule names are bare rule names. `eslint-` comments are not
 * directives here.
 *
 * A directive that names no typed rule is oxlint's and is ignored here. A
 * directive that names no rule, or mixes typed and oxlint rules, is a finding.
 *
 * Comments come from oxc-parser, so text inside a string, a template or a regex
 * literal is never a comment. A line comment counts only as the same-line and
 * next-line forms; an `oxlint-disable` written as a line comment is a finding,
 * not a silent no-op. A bare `oxlint-enable` line comment has no rules, so it
 * is oxlint's and is ignored. A block comment counts as every form, and may
 * span lines.
 *
 * A disable that suppresses no diagnostic is reported as unused, as ESLint
 * reports unused disable directives.
 */
import { parseSync } from "oxc-parser";

import { UNUSED_RULE } from "./constants.ts";
import { toError } from "./errors.ts";
import { ownerOf, rulesOf } from "./ownership.ts";
import { lineColumnAt, type LineColumn } from "./position.ts";

/** The directive name `oxlint-`, then the action and an optional scope.
 *  Group 1 is the action, group 2 the scope, group 3 the rest of the comment. */
const DIRECTIVE =
	/^\s*oxlint-(disable|enable)(-next-line|-line)?(?=\s|$)([\s\S]*)$/u;
const PREFIX = "oxlint-";
const DISABLE = "disable";
const ENABLE = "enable";
const NEXT_LINE_SCOPE = "-next-line";
const FORM_RULE = "invalid-disable-directive";
const NO_RULE_MESSAGE = "name the rules this disables";
const MIXED_RULES_MESSAGE =
	"name typed rules and oxlint rules in separate comments";

/** A comment's text (without its markers) and the UTF-16 indexes it spans. */
type Comment = { block: boolean; inner: string; start: number; end: number };

/** A line comment or a next-line comment, taking effect on one line. `at` is
 *  where the comment starts, for the unused report. */
type Scoped = {
	kind: "scoped";
	line: number;
	rules: string[];
	at: LineColumn;
	keyword: string;
};

/** A block disable or enable, taking effect from its start position on. */
type Block = {
	kind: "disable" | "enable";
	at: LineColumn;
	rules: string[];
	keyword: string;
};

type Directive = Scoped | Block;

/** A finding about a directive: an unused disable, or a directive in the wrong form. */
type DirectiveProblem = {
	line: number;
	column: number;
	rule: string;
	message: string;
};

/** The lookup a file's directives answer with. `isDisabled` records which
 *  directives it used; `problems` lists the ones it did not, and the wrong forms. */
export type DisableIndex = {
	isDisabled: (line: number, column: number, rule: string) => boolean;
	problems: () => DirectiveProblem[];
};

/** Whether a directive's rule list covers `rule`. Only a bare `oxlint-enable`
 *  has an empty list, and it ends every block disable. */
function covers(rules: string[], rule: string): boolean {
	return rules.length === 0 || rules.includes(rule);
}

/** A scoped directive for a line-scoped or next-line comment, or undefined
 *  when ESLint would reject it. */
function scopedOf(
	comment: Comment,
	keyword: string,
	rules: string[],
	locate: (index: number) => LineColumn
): Scoped | undefined {
	const end = locate(comment.end);
	const start = locate(comment.start);
	if (keyword.endsWith(NEXT_LINE_SCOPE))
		return {
			kind: "scoped",
			line: end.line + 1,
			rules,
			at: start,
			keyword,
		};
	// ESLint rejects a block disable-line that spans lines: it applies nothing.
	const isSpanningLines = comment.block && start.line !== end.line;
	return isSpanningLines
		? undefined
		: { kind: "scoped", line: start.line, rules, at: start, keyword };
}

/** A directive, a wrong-form problem, or neither (an ordinary comment). */
type Read = { directive?: Directive; problem?: DirectiveProblem };

/** A wrong-form problem at `at`. */
function problemAt(at: LineColumn, message: string): Read {
	return {
		problem: {
			line: at.line,
			column: at.column,
			rule: FORM_RULE,
			message,
		},
	};
}

/** The directive a comment with rules in its own form makes: a scoped one, or
 *  a block one, or a wrong-form problem for a line comment. */
function directiveIn(
	comment: Comment,
	locate: (index: number) => LineColumn,
	head: { action: string; scope: string },
	rules: string[]
): Read {
	const { action, scope } = head;
	const keyword = `oxlint-${action}${scope}`;
	if (scope !== "") {
		const directive = scopedOf(comment, keyword, rules, locate);
		return directive === undefined ? {} : { directive };
	}
	const at = locate(comment.start);
	if (!comment.block)
		return problemAt(
			at,
			`${keyword} must be a block comment: write /* ${keyword} <rules> */`
		);
	return {
		directive: {
			kind: action === DISABLE ? "disable" : "enable",
			at,
			rules,
			keyword,
		},
	};
}

/** The problem a rule list makes, or `{}` when oxlint owns it, or undefined
 *  when the directive's rules are typed and it is read on. */
function gateRules(
	action: string,
	rules: string[],
	typed: ReadonlySet<string>,
	at: LineColumn
): Read | undefined {
	if (action === DISABLE && rules.length === 0)
		return problemAt(at, NO_RULE_MESSAGE);
	const owner = ownerOf(rules, typed);
	if (owner === "oxlint") return {};
	if (owner === "mixed") return problemAt(at, MIXED_RULES_MESSAGE);
	return undefined;
}

/** A bare `oxlint-enable` written as a line comment: no rules, so oxlint's. */
function isBareLineEnable(
	comment: Comment,
	action: string,
	rules: string[]
): boolean {
	return !comment.block && action === ENABLE && rules.length === 0;
}

function readComment(
	comment: Comment,
	locate: (index: number) => LineColumn,
	typed: ReadonlySet<string>
): Read {
	const match = DIRECTIVE.exec(comment.inner);
	if (match === null) return {};
	const [, action = "", scope = "", body = ""] = match;
	if (scope !== "" && action !== DISABLE) return {};
	const rules = rulesOf(body);
	if (isBareLineEnable(comment, action, rules)) return {};
	const gated = gateRules(action, rules, typed, locate(comment.start));
	if (gated !== undefined) return gated;
	return directiveIn(comment, locate, { action, scope }, rules);
}

/** The oxlint directives and wrong-form problems in `text`, from its comments. */
function readDirectives(
	text: string,
	filename: string,
	typed: ReadonlySet<string>
): Result<{ directives: Directive[]; problems: DirectiveProblem[] }, Error> {
	const parsed = Result.fromThrowable(
		() => parseSync(filename, text),
		toError
	)();
	if (parsed.isErr()) return err(parsed.error);
	const locate = lineColumnAt(text);
	const directives: Directive[] = [];
	const problems: DirectiveProblem[] = [];
	for (const comment of parsed.value.comments) {
		const read = readComment(
			{
				block: comment.type === "Block",
				inner: comment.value,
				start: comment.start,
				end: comment.end,
			},
			locate,
			typed
		);
		if (read.directive !== undefined) directives.push(read.directive);
		if (read.problem !== undefined) problems.push(read.problem);
	}
	return ok({ directives, problems });
}

/** Whether a block directive's start is at or before (line, column). */
function startsAtOrBefore(
	at: LineColumn,
	line: number,
	column: number
): boolean {
	return at.line < line || (at.line === line && at.column <= column);
}

/**
 * A lookup for one file's text: whether `rule` is disabled at a 1-based `line`
 * and `column`. Parses the comments once, so call it for every diagnostic in
 * the file. A file without the `oxlint-` prefix is not parsed at all. Call
 * `problems` after every diagnostic in the file has been asked about. `typed`
 * is the set of rule names lint:typed runs.
 */
export function createDisableIndex(
	text: string,
	filename: string,
	typed: ReadonlySet<string>
): Result<DisableIndex, Error> {
	if (!text.includes(PREFIX)) {
		return ok({ isDisabled: () => false, problems: () => [] });
	}
	return readDirectives(text, filename, typed).map(
		({ directives, problems }) => indexOf(directives, problems)
	);
}

function indexOf(
	directives: Directive[],
	formProblems: DirectiveProblem[]
): DisableIndex {
	const scoped = directives.filter(
		(directive): directive is Scoped => directive.kind === "scoped"
	);
	const blocks = directives.filter(
		(directive): directive is Block => directive.kind !== "scoped"
	);
	const used = new Set<Directive>();
	function isDisabled(line: number, column: number, rule: string): boolean {
		let isScopedHit = false;
		for (const directive of scoped) {
			if (directive.line === line && covers(directive.rules, rule)) {
				used.add(directive);
				isScopedHit = true;
			}
		}
		if (isScopedHit) return true;
		let isDisabledHere = false;
		let deciding: Block | undefined;
		for (const block of blocks) {
			if (!startsAtOrBefore(block.at, line, column)) break;
			if (!covers(block.rules, rule)) continue;
			isDisabledHere = block.kind === "disable";
			deciding = block;
		}
		if (isDisabledHere && deciding !== undefined) used.add(deciding);
		return isDisabledHere;
	}
	function problems(): DirectiveProblem[] {
		const unused = directives
			.filter(
				(directive) =>
					!used.has(directive) &&
					(directive.kind === "scoped" ||
						directive.kind === "disable")
			)
			.map((directive): DirectiveProblem => ({
				line: directive.at.line,
				column: directive.at.column,
				rule: UNUSED_RULE,
				message: `${directive.keyword} ${directive.rules.join(", ")} suppresses nothing; remove it`,
			}));
		return [...formProblems, ...unused];
	}
	return { isDisabled, problems };
}
