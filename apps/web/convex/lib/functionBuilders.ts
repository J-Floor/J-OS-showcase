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
