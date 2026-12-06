// thin-view/gated-endpoints: every endpoint a backend file exports comes from
// an allowed builder, a function that makes the endpoint state who may call
// it. An export built straight from the raw framework builder skips that.
//
// Options (all required):
// - `backendFiles`: globs of the backend files the rule checks.
// - `allowedBuilders`: names an exported endpoint's call chain may start
//   from (`gate("view").the("x").query({...})` starts from `gate`).
// - `ignoreCallees`: other names a call chain may start from, for exports
//   that are not endpoints (schema helpers, validators).
// The rule matches the names written in the source, not the bindings they
// refer to. A raw builder imported under an allowed name passes.
// Globs match the file's path relative to ESLint's working directory.
import { GLOB_LIST, NAME_LIST, lintsFileIn } from "./scope.js";

const OPTIONS_SCHEMA = [
	{
		type: "object",
		properties: {
			backendFiles: GLOB_LIST,
			allowedBuilders: NAME_LIST,
			ignoreCallees: NAME_LIST,
		},
		required: ["backendFiles", "allowedBuilders", "ignoreCallees"],
		additionalProperties: false,
	},
];

// Wrappers that do not change which call an expression makes. Each maps to
// the key holding the wrapped expression.
const WRAPPER_KEYS = {
	TSAsExpression: "expression",
	TSSatisfiesExpression: "expression",
	TSNonNullExpression: "expression",
	ChainExpression: "expression",
	AwaitExpression: "argument",
};

/** The expression under any wrappers: `(f() as X)!` is `f()`. */
function unwrap(node) {
	let current = node;
	while (current && Object.hasOwn(WRAPPER_KEYS, current.type)) {
		current = current[WRAPPER_KEYS[current.type]];
	}
	return current;
}

/** The identifier a call chain starts from: `a.b().c()` starts from `a`. */
function rootName(node) {
	const current = unwrap(node);
	if (current.type === "Identifier") return current.name;
	if (current.type === "CallExpression") return rootName(current.callee);
	if (current.type === "MemberExpression") return rootName(current.object);
}

/**
 * The exported values a node declares, each with the node to report and the
 * expression to check: the declarators of `export const|let|var`, or the
 * expression of `export default`.
 */
function exportedValues(node) {
	if (node.type === "ExportDefaultDeclaration") {
		return [{ report: node.declaration, value: node.declaration }];
	}
	const { declaration } = node;
	if (declaration?.type !== "VariableDeclaration") return [];
	return declaration.declarations.map((declarator) => ({
		report: declarator,
		value: declarator.init,
	}));
}

export const gatedEndpoints = {
	meta: {
		type: "problem",
		docs: {
			description:
				"Require every exported backend endpoint to come from an allowed builder.",
		},
		schema: OPTIONS_SCHEMA,
		messages: {
			useAllowedBuilder:
				"Export endpoints only from an allowed builder ({{builders}}), so every endpoint states who may call it.",
		},
	},
	create: (context) => {
		const {
			backendFiles = [],
			allowedBuilders = [],
			ignoreCallees = [],
		} = context.options[0] ?? {};
		if (!lintsFileIn(context, backendFiles)) return {};
		const accepted = new Set([...allowedBuilders, ...ignoreCallees]);
		const builders = allowedBuilders.join(", ");
		function checkExports(node) {
			for (const { report, value } of exportedValues(node)) {
				const call = unwrap(value);
				if (call?.type !== "CallExpression") continue;
				const root = rootName(call.callee);
				if (root === undefined || !accepted.has(root)) {
					context.report({
						node: report,
						messageId: "useAllowedBuilder",
						data: { builders },
					});
				}
			}
		}
		return {
			ExportNamedDeclaration: checkExports,
			ExportDefaultDeclaration: checkExports,
		};
	},
};
