// thin-view/no-client-transactions: a view that fires several writes at once
// (Promise.all over mutation calls) runs a transaction in the client. When one
// write fails, the others have already happened. One batch mutation on the
// server can check every item first, then write them all or none.
//
// Options (both required):
// - `viewFiles`: globs of the view files the rule checks.
// - `mutationCallees`: names of the calls that write (`mutateAsync`,
//   `mutation`, ...). A call counts when its callee is that identifier, or a
//   property access with that name.
// Globs match the file's path relative to ESLint's working directory.
import { GLOB_LIST, NAME_LIST, lintsFileIn } from "./scope.js";

const OPTIONS_SCHEMA = [
	{
		type: "object",
		properties: {
			viewFiles: { ...GLOB_LIST, minItems: 1 },
			mutationCallees: { ...NAME_LIST, minItems: 1 },
		},
		required: ["viewFiles", "mutationCallees"],
		additionalProperties: false,
	},
];

const BATCH_METHODS = new Set(["all", "allSettled"]);

function isNode(value) {
	return (
		value !== null &&
		typeof value === "object" &&
		typeof value.type === "string"
	);
}

/** The nodes directly under this one, without the link back to its parent. */
function childNodes(node) {
	return Object.entries(node)
		.filter(([key]) => key !== "parent")
		.flatMap(([, value]) => (Array.isArray(value) ? value : [value]))
		.filter((value) => isNode(value));
}

function calleeName(callee) {
	if (callee.type === "Identifier") return callee.name;
	if (
		callee.type === "MemberExpression" &&
		!callee.computed &&
		callee.property.type === "Identifier"
	) {
		return callee.property.name;
	}
}

/** @returns {boolean} */
function isWriteCall(node, writes) {
	if (node.type !== "CallExpression") return false;
	const name = calleeName(node.callee);
	return name !== undefined && writes.has(name);
}

function containsWrite(node, writes) {
	return (
		isWriteCall(node, writes) ||
		childNodes(node).some((child) => containsWrite(child, writes))
	);
}

/** `Promise.all(...)` or `Promise.allSettled(...)`. */
function isPromiseBatch(node) {
	const { callee } = node;
	return (
		callee.type === "MemberExpression" &&
		!callee.computed &&
		callee.object.type === "Identifier" &&
		callee.object.name === "Promise" &&
		callee.property.type === "Identifier" &&
		BATCH_METHODS.has(callee.property.name)
	);
}

function isMapCall(node) {
	return (
		node.type === "CallExpression" &&
		node.callee.type === "MemberExpression" &&
		["map", "flatMap"].includes(calleeName(node.callee))
	);
}

/** Whether the batch's argument starts writes: an array literal holding a
 *  write, or a `.map` whose callback makes one. */
function startsWrites(argument, writes) {
	if (argument?.type === "ArrayExpression") {
		return argument.elements.some(
			(element) => element !== null && containsWrite(element, writes)
		);
	}
	if (argument !== undefined && isMapCall(argument)) {
		const [callback] = argument.arguments;
		return callback !== undefined && containsWrite(callback, writes);
	}
	return false;
}

export const noClientTransactions = {
	meta: {
		type: "problem",
		docs: {
			description:
				"Disallow firing several writes together from a view; use one batch mutation.",
		},
		schema: OPTIONS_SCHEMA,
		messages: {
			addBatchMutation:
				"Several writes fired together can half-succeed. Add one batch mutation that validates every item, then writes them all.",
		},
	},
	create: (context) => {
		const { viewFiles = [], mutationCallees = [] } =
			context.options[0] ?? {};
		if (!lintsFileIn(context, viewFiles)) return {};
		const writes = new Set(mutationCallees);
		return {
			CallExpression: (node) => {
				if (
					isPromiseBatch(node) &&
					startsWrites(node.arguments[0], writes)
				)
					context.report({ node, messageId: "addBatchMutation" });
			},
		};
	},
};
