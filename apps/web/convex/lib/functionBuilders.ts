// The builder names J-OS wraps around Convex's own builders. The lint rules
// (apps/web/lint-typed.config.ts) and the security tests read them, so each name
// is spelled once, here.

/** `can(action).the(subject)`: the permission-table builder. */
export const PERMISSION_BUILDER = "can";

/** `gatedInHandler` and `publicEndpoint`: builders whose check is not a tier set. */
export const KIND_BUILDERS = ["gatedInHandler", "publicEndpoint"];

/** The method that ends a builder chain, by Convex function kind:
 *  `can("manage").the("Perks").asMutation(...)`. */
export const CHAIN_METHODS = {
	query: "asQuery",
	mutation: "asMutation",
	action: "asAction",
} as const;

/** Convex's own builders for the three kinds. */
const CONVEX_KINDS = ["query", "mutation", "action"];

/** The step that annotates a CLI-exposed function: `can(a).the(s).viaCli({...})`. */
export const CLI_METHOD = "viaCli";

/** Convex's internal builders: never callable by a client. */
const INTERNAL_BUILDERS = [
	"internalQuery",
	"internalMutation",
	"internalAction",
];

/** Convex's raw HTTP builder. */
const HTTP_ACTION = "httpAction";

/** Convex's raw builders: the three kinds plus `httpAction`. */
export const RAW_BUILDERS = [...CONVEX_KINDS, HTTP_ACTION];

/** Builders the gated-endpoints rule lets a backend file use. */
export const ALLOWED_BUILDERS = [
	PERMISSION_BUILDER,
	...KIND_BUILDERS,
	...INTERNAL_BUILDERS,
	HTTP_ACTION,
];

/** A quoted string literal: its parens do not count toward the call's parens. */
const STRING_LITERAL = [
	String.raw`"(?:[^"\\\n]|\\.)*"`,
	String.raw`'(?:[^'\\\n]|\\.)*'`,
	"`(?:[^`\\\\]|\\\\.)*`",
].join("|");

/** A balanced `( … )` group that may contain string literals and up to `depth`
 *  further nested groups. Regex cannot count without limit, so the depth is
 *  fixed; four levels is far more than an annotation nests. */
export function parenGroup(depth: number): string {
	const plain = String.raw`[^()"'\x60]`;
	const nested = depth === 0 ? "" : `|${parenGroup(depth - 1)}`;
	return String.raw`\((?:${plain}|${STRING_LITERAL}${nested})*\)`;
}

const CLI_ANNOTATION_DEPTH = 4;

/** An optional `.viaCli({...})` step between a builder and its chain method.
 *  The annotation is one object literal; parens inside its string literals
 *  (`describe: "Cancel (or delete) an event"`) do not unbalance it. */
export const CLI_STEP = String.raw`(?:\.${CLI_METHOD}${parenGroup(CLI_ANNOTATION_DEPTH)}\s*)?`;
