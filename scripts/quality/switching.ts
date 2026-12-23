/**
 * Puts many changes into one copy of a module, each behind a switch that is
 * off, so that one process can test them all: `a < b` becomes
 * `(__isOn("id") ? (a <= b) : (a < b))`. Which one is on is fixed for a whole
 * test file, so a switch also works in code that runs once, at import. With none
 * chosen, the switches note which of them the code asked: what a test reaches.
 */
import { parseSync } from "vite";

import type { Mutant } from "./mutants.ts";

type Node = { type: string; start: number; end: number };

/** Characters, where a mutant's own span counts bytes. */
export type Edit = { id: string; start: number; end: number; to: string };

/** A place in the source that can hold a switch. */
type Slot = { start: number; end: number; isBlock: boolean; edits: Edit[] };

export type Switched = {
	source: string;
	/** The changes that are in the source, each behind its switch. */
	inside: Mutant[];
	/** The changes no switch fits around; they need a copy of their own. */
	outside: Mutant[];
	/** The changes that are not valid code, so no test can judge them. */
	invalid: Mutant[];
};

/** Where a value is read, by parent type: only there can `(on ? x : y)` stand
 *  for the value. A callee or an assignment's left side is not among them. */
const VALUE_SLOTS: ReadonlyMap<string, readonly string[]> = new Map([
	["ArrayExpression", ["elements"]],
	["ArrowFunctionExpression", ["body"]],
	["AssignmentExpression", ["right"]],
	["AssignmentPattern", ["right"]],
	["AwaitExpression", ["argument"]],
	["BinaryExpression", ["left", "right"]],
	["CallExpression", ["arguments"]],
	["ConditionalExpression", ["test", "consequent", "alternate"]],
	["DoWhileStatement", ["test"]],
	["ExpressionStatement", ["expression"]],
	["ForOfStatement", ["right"]],
	["ForStatement", ["test", "update"]],
	["IfStatement", ["test"]],
	["JSXExpressionContainer", ["expression"]],
	["LogicalExpression", ["left", "right"]],
	["MemberExpression", ["object"]],
	["NewExpression", ["arguments"]],
	["ParenthesizedExpression", ["expression"]],
	["Property", ["value"]],
	["PropertyDefinition", ["value"]],
	["ReturnStatement", ["argument"]],
	["SpreadElement", ["argument"]],
	["SwitchCase", ["test"]],
	["SwitchStatement", ["discriminant"]],
	["TSAsExpression", ["expression"]],
	["TSNonNullExpression", ["expression"]],
	["TSSatisfiesExpression", ["expression"]],
	["TemplateLiteral", ["expressions"]],
	["ThrowStatement", ["argument"]],
	["UnaryExpression", ["argument"]],
	["VariableDeclarator", ["init"]],
	["WhileStatement", ["test"]],
]);
const VALUE_TYPE =
	/^(?:\w+Expression|Literal|Identifier|TemplateLiteral|JSXElement|JSXFragment)$/;
/** Types whose text a tool reads before the code runs, or that hold no value. */
const CLOSED_TYPE =
	/^(?:Import\w*|ExportAll\w*|TSType\w*|TSInterface\w*|\w*Pattern)$/;
/** Between a call and the object it is called on: the object must stay put. */
const LINK_TYPES = new Set([
	"MemberExpression",
	"CallExpression",
	"TSNonNullExpression",
	"ParenthesizedExpression",
]);
const LINK_KEYS = new Set(["object", "callee", "expression"]);
/** What fallow writes for a change to all of its span: `<call>`. */
const WHOLE_SPAN = /^(?:\?\? )?<\w+>$/;
const SWITCH_FUNCTION = `
function __isOn(id) {
	if (globalThis.__mutant === undefined) {
		globalThis.__isMutantLate = true;
		(globalThis.__reached ??= new Set()).add(id);
	}
	if (globalThis.__mutant !== id) return false;
	(globalThis.__hits ??= new Set()).add(id);
	return true;
}
`;

function isNode(value: unknown): value is Node {
	return (
		typeof value === "object" &&
		value !== null &&
		"type" in value &&
		typeof value.type === "string"
	);
}

/** `import.meta.glob(…)` and the like: the build reads the arguments as text. */
function isReadByBuild(node: Node, source: string): boolean {
	return (
		node.type === "CallExpression" &&
		source.slice(node.start, node.end).startsWith("import.meta")
	);
}

/** The nodes directly under a node, each with the key it is under. */
function childrenOf(node: Node): [key: string, child: Node][] {
	return Object.entries(node).flatMap(([key, value]) => {
		const values: unknown[] = Array.isArray(value) ? value : [value];
		return values
			.filter((child) => isNode(child))
			.map((child): [string, Node] => [key, child]);
	});
}

/** Whether `(on ? x : y)` can stand for the child of `parent` under `key`. */
function isValueSlot(parent: Node, key: string, child: Node): boolean {
	const isDirective =
		"directive" in parent && typeof parent.directive === "string";
	const isDeleted = "operator" in parent && parent.operator === "delete";
	return (
		!isDirective &&
		!isDeleted &&
		VALUE_TYPE.test(child.type) &&
		(VALUE_SLOTS.get(parent.type)?.includes(key) ?? false)
	);
}

/** Whether the child under `key` is what a call or a chain continues from. */
function isLinkTo(node: Node, key: string): boolean {
	return LINK_TYPES.has(node.type) && LINK_KEYS.has(key);
}

/** Collects every slot of the module, outer ones before the ones they hold. */
function slotsOf(source: string, program: Node): Slot[] {
	const slots: Slot[] = [];
	/** `isLink`: the node is a link of a call or an optional chain. */
	function visit(node: Node, isLink: boolean) {
		if (CLOSED_TYPE.test(node.type) || isReadByBuild(node, source)) return;
		for (const [key, child] of childrenOf(node)) {
			const isHeld = isLink && isLinkTo(node, key);
			const isBlock = child.type === "BlockStatement";
			if (isBlock || (!isHeld && isValueSlot(node, key, child)))
				slots.push({
					start: child.start,
					end: child.end,
					isBlock,
					edits: [],
				});
			visit(
				child,
				isHeld || node.type === "ChainExpression" || key === "callee"
			);
		}
	}
	visit(program, false);
	return slots;
}

/** The text of a range with one edit made. */
function edited(
	source: string,
	start: number,
	end: number,
	edit: Edit
): string {
	return (
		source.slice(start, edit.start) + edit.to + source.slice(edit.end, end)
	);
}

/** Writes the source from `start` to `end`, the slots in it with switches. */
function render(
	source: string,
	start: number,
	end: number,
	slots: readonly Slot[]
): string {
	let text = "";
	let position = start;
	for (const [index, slot] of slots.entries()) {
		if (slot.start < position) continue;
		text += source.slice(position, slot.start);
		const inner = slots
			.slice(index + 1)
			.filter((other) => other.end <= slot.end);
		text += slot.isBlock
			? renderBlock(source, slot, inner)
			: renderValue(source, slot, inner);
		position = slot.end;
	}
	return text + source.slice(position, end);
}

function renderValue(
	source: string,
	slot: Slot,
	inner: readonly Slot[]
): string {
	const choices = slot.edits
		.map(
			(edit) =>
				`__isOn("${edit.id}") ? (${edited(source, slot.start, slot.end, edit)}) : `
		)
		.join("");
	return `(${choices}(${render(source, slot.start, slot.end, inner)}))`;
}

function renderBlock(
	source: string,
	slot: Slot,
	inner: readonly Slot[]
): string {
	const start = slot.start + 1;
	const end = slot.end - 1;
	const choices = slot.edits
		.map(
			(edit) =>
				`if (__isOn("${edit.id}")) {${edited(source, start, end, edit)}} else `
		)
		.join("");
	return `{${choices}{${render(source, start, end, inner)}}}`;
}

/** The `&&`, `||` or `??` expression that covers exactly this range. */
function logicalAt(node: Node, start: number, end: number): Node | undefined {
	const isIt = node.start === start && node.end === end;
	if (isIt && node.type === "LogicalExpression") return node;
	for (const [, child] of childrenOf(node)) {
		if (child.start > start || child.end < end) continue;
		const found = logicalAt(child, start, end);
		if (found !== undefined) return found;
	}
	return undefined;
}

/** The expression with another operator between its sides. */
function withOperator(
	source: string,
	node: Node | undefined,
	operator: string
): string | undefined {
	if (node === undefined || !("left" in node && "right" in node))
		return undefined;
	return [node.left as Node, node.right as Node]
		.map((side) => `(${source.slice(side.start, side.end)})`)
		.join(` ${operator} `);
}

/** Where `part` stands in the text, or -1 when that is not clear. An
 *  operator in front (`!`) is the first one. */
function placeOf(part: string, text: string, operator: string): number {
	const first = text.indexOf(part);
	const isClear =
		text.lastIndexOf(part) === first ||
		(operator === "unary-operator" && first === 0);
	return isClear ? first : -1;
}

/**
 * The text to replace, and with what. fallow marks some changes by the whole
 * expression and names only the part that changes (`from: "&&"`): there the
 * part is found, and nothing is returned when more than one could be meant.
 */
function editIn(
	program: Node,
	source: string,
	bytes: Buffer,
	mutant: Mutant
): Edit | undefined {
	const [start, end] = mutant.span.map(
		(offset) => bytes.subarray(0, offset).toString().length
	) as [number, number];
	const { mutant_id: id, operator, change } = mutant;
	const text = source.slice(start, end);
	if (WHOLE_SPAN.test(change.from) || text === change.from)
		return { id, start, end, to: change.to };
	if (operator === "logical-operator") {
		const node = logicalAt(program, start, end);
		const to = withOperator(source, node, change.to);
		return to === undefined ? undefined : { id, start, end, to };
	}
	const place = placeOf(change.from, text, operator);
	if (place === -1) return undefined;
	const at = start + place;
	return { id, start: at, end: at + change.from.length, to: change.to };
}

/** The edit of one change to a module, or none when it is unclear. */
export function editOf(
	file: string,
	bytes: Buffer,
	mutant: Mutant
): Edit | undefined {
	const source = bytes.toString();
	return editIn(parseSync(file, source).program, source, bytes, mutant);
}

/** The whole source with one edit made. */
export function withEdit(source: string, edit: Edit): string {
	return edited(source, 0, source.length, edit);
}

/** Whether the slot can hold the edit: a block's braces are not in its reach. */
function fits(slot: Slot, edit: Edit): boolean {
	const margin = slot.isBlock ? 1 : 0;
	return slot.start + margin <= edit.start && edit.end <= slot.end - margin;
}

/** Whether the slot still parses with the edit made, whatever is around it. */
function isValid(
	file: string,
	source: string,
	slot: Slot,
	edit: Edit
): boolean {
	const text = edited(source, slot.start, slot.end, edit);
	const body = slot.isBlock ? text : `(${text});`;
	return (
		parseSync(file, `async function* f() { ${body} }`).errors.length === 0
	);
}

/** Puts the changes to one module into its source, each switched off. */
export function switched(
	file: string,
	bytes: Buffer,
	mutants: readonly Mutant[]
): Switched {
	const source = bytes.toString();
	const { program, errors } = parseSync(file, source);
	if (errors.length > 0)
		return { source, inside: [], outside: [...mutants], invalid: [] };
	const slots = slotsOf(source, program);
	const inside: Mutant[] = [];
	const outside: Mutant[] = [];
	const invalid: Mutant[] = [];
	for (const mutant of mutants) {
		const edit = editIn(program, source, bytes, mutant);
		if (edit === undefined) {
			invalid.push(mutant);
			continue;
		}
		const slot = slots.findLast((candidate) => fits(candidate, edit));
		if (slot === undefined) {
			outside.push(mutant);
			continue;
		}
		if (!isValid(file, source, slot, edit)) {
			invalid.push(mutant);
			continue;
		}
		slot.edits.push(edit);
		inside.push(mutant);
	}
	const used = slots.filter((slot) => slot.edits.length > 0);
	return {
		source: render(source, 0, source.length, used) + SWITCH_FUNCTION,
		inside,
		outside,
		invalid,
	};
}
