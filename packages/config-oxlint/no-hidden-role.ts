/**
 * The `no-hidden-role` rule, described in jos-plugin.ts.
 *
 * `role` is the ARIA role a screen reader announces, so it must be visible in
 * the code. The rule reports a `role` on a plain element, or on one of our
 * design-system or Ark components, whose value is not fixed text: a variable, a
 * call, a template with expressions. A condition is fixed when every result is
 * fixed text (`failed ? "alert" : "status"`; for `a && b` only `b` counts). A
 * fixed role that a component owns (`roles` in the rule's options, one entry per
 * group of roles with the message to show) is reported too, so `<Card
 * role="dialog">` names the design-system component to use.
 *
 * It also reports a spread on a plain element that can carry an unseen `role` or
 * `title`: `{...name}` or `{...a.b}` whose root is not an import. Allowed: a
 * written-out object (its `role` key is checked as above, and a `title` key is
 * reported), a call
 * (`{...morphPart(field)}`), an imported name (`{...morphTitle}`), and a
 * condition whose results are all allowed.
 *
 * Accepted limits, so the rule stays silent: what a called function returns is
 * not seen; an imported component is checked by its import's source only
 * (`@j-os/design-system` and `@ark-ui/solid` and their subpaths), so a role on
 * a component from another package is not checked, nor is a component passed in
 * as a prop; a spread on a component is not checked; `<Dynamic
 * component="input">` and Ark's factory (`ark.button`) are not seen as plain
 * elements; a local variable with an import's name counts as the import.
 */
import type { AstNode, RuleContext } from "./jos-plugin.ts";

/** A group of roles that a design-system component replaces, with its message. */
type RoleGroup = { values: string[]; message: string };

/** A node read by its `type` and its fields. */
type Node = AstNode & { type: string; [field: string]: unknown };

const NOT_FIXED_ID = "notFixed";
const SPREAD_ID = "spread";
const LISTED_ID = "listed";
const TITLE_ID = "title";

const NOT_FIXED_MESSAGE =
	'Give `role` fixed text, such as `role="status"`. A variable or a call can hide a role, and the other rules cannot see it.';
const SPREAD_MESSAGE =
	"Write the props out, or pass them to a design system component: a spread can hide a role or a title from the other rules.";

const TITLE_MESSAGE =
	"Use the design system's `Tooltip.Anchor`: the browser's own tooltip does not show on touch or keyboard focus.";

/** Sources of the components whose `role` the rule checks. */
const COMPONENT_SOURCE = /^(?:@j-os\/design-system|@ark-ui\/solid)(?:\/.*)?$/;

function asNode(value: unknown): Node | undefined {
	if (value === null || typeof value !== "object") return undefined;
	return value as Node;
}

/** The value inside `x as T`, `x satisfies T` and `x!`. */
function withoutType(expression: Node): Node {
	const isTyped =
		expression.type === "TSAsExpression" ||
		expression.type === "TSSatisfiesExpression" ||
		expression.type === "TSNonNullExpression";
	const inner = isTyped ? asNode(expression.expression) : undefined;
	return inner === undefined ? expression : withoutType(inner);
}

/** The text a fixed-text expression can produce, or null when a result is not fixed text. */
function fixedResults(typed: Node): string[] | null {
	const expression = withoutType(typed);
	if (
		expression.type === "ConditionalExpression" ||
		expression.type === "LogicalExpression"
	)
		return combinedResults(expression);
	return atomResults(expression);
}

/** The text of a literal, template or `undefined`; null for anything else. */
function atomResults(expression: Node): string[] | null {
	switch (expression.type) {
		case "Literal": {
			const { value } = expression;
			if (typeof value === "string") return [value];
			return value === null ? [] : null;
		}
		case "TemplateLiteral": {
			const expressions = expression.expressions as unknown[];
			if (expressions.length > 0) return null;
			const quasis = expression.quasis as { value: { cooked: string } }[];
			return [quasis[0]?.value.cooked ?? ""];
		}
		case "Identifier":
			return expression.name === "undefined" ? [] : null;
		default:
			return null;
	}
}

/** The results of a condition: both branches, or for `a && b` only `b`. */
function combinedResults(expression: Node): string[] | null {
	const first = asNode(expression.consequent ?? expression.left);
	const second = asNode(expression.alternate ?? expression.right);
	if (first === undefined || second === undefined) return null;
	if (expression.operator === "&&") return fixedResults(second);
	return joined(fixedResults(first), fixedResults(second));
}

function joined(
	first: string[] | null,
	second: string[] | null
): string[] | null {
	if (first === null || second === null) return null;
	return [...first, ...second];
}

/** The message of the first group that owns a result, or null when the value is allowed. */
function roleProblem(
	expression: Node,
	groups: RoleGroup[]
): { messageId: string; message?: string } | null {
	const results = fixedResults(expression);
	if (results === null) return { messageId: NOT_FIXED_ID };
	for (const result of results) {
		const group = groups.find((entry) => entry.values.includes(result));
		if (group !== undefined)
			return { messageId: LISTED_ID, message: group.message };
	}
	return null;
}

/** The root identifier of `a.b.c`, or undefined for anything else. */
function rootName(expression: Node): string | undefined {
	let current: Node | undefined = expression;
	while (
		current?.type === "MemberExpression" ||
		current?.type === "JSXMemberExpression"
	) {
		current = asNode(current.object);
	}
	if (current?.type === "Identifier" || current?.type === "JSXIdentifier")
		return current.name as string;
	return undefined;
}

function isNamed(key: unknown, name: string): boolean {
	const node = asNode(key);
	if (node?.type === "Identifier") return node.name === name;
	if (node?.type === "Literal") return node.value === name;
	return false;
}

/** Each problem in a spread expression, reported at the node that hides the role. */
function spreadProblems(
	typed: Node,
	imported: Set<string>,
	groups: RoleGroup[],
	report: (
		node: Node,
		problem: { messageId: string; message?: string }
	) => void
): void {
	const expression = withoutType(typed);
	if (expression.type === "ObjectExpression") {
		objectProblems(expression, imported, groups, report);
		return;
	}
	if (
		expression.type === "ConditionalExpression" ||
		expression.type === "LogicalExpression"
	) {
		branchProblems(expression, imported, groups, report);
		return;
	}
	if (expression.type === "CallExpression" || expression.type === "Literal")
		return;
	const root = rootName(expression);
	if (root === undefined || !imported.has(root))
		report(expression, { messageId: SPREAD_ID });
}

/** The results of a condition, for `a && b` only `b`: a spread of any may hide a role. */
function branchProblems(
	expression: Node,
	imported: Set<string>,
	groups: RoleGroup[],
	report: (
		node: Node,
		problem: { messageId: string; message?: string }
	) => void
): void {
	const last = expression.alternate ?? expression.right;
	const sides =
		expression.operator === "&&"
			? [last]
			: [expression.consequent ?? expression.left, last];
	for (const side of sides) {
		const node = asNode(side);
		if (node !== undefined) spreadProblems(node, imported, groups, report);
	}
}

/** A written-out object: its nested spreads, and its `role` key checked like a role attribute. */
function objectProblems(
	expression: Node,
	imported: Set<string>,
	groups: RoleGroup[],
	report: (
		node: Node,
		problem: { messageId: string; message?: string }
	) => void
): void {
	for (const property of expression.properties as Node[]) {
		if (property.type === "SpreadElement") {
			const argument = asNode(property.argument);
			if (argument !== undefined)
				spreadProblems(argument, imported, groups, report);
		} else if (isNamed(property.key, "role")) {
			checkRoleProperty(property, groups, report);
		} else if (isNamed(property.key, "title")) {
			report(property, { messageId: TITLE_ID });
		}
	}
}

/** A `role` key in a spread object, checked like a role attribute. */
function checkRoleProperty(
	property: Node,
	groups: RoleGroup[],
	report: (
		node: Node,
		problem: { messageId: string; message?: string }
	) => void
): void {
	const value = asNode(property.value);
	if (value === undefined) return;
	const problem = roleProblem(value, groups);
	if (problem !== null) report(property, problem);
}

/** Root names of the imports from the design system and Ark, and every imported name. */
function importNames(program: Node): {
	imported: Set<string>;
	components: Set<string>;
} {
	const imported = new Set<string>();
	const components = new Set<string>();
	const statements = program.body as Node[];
	for (const statement of statements) {
		if (statement.type !== "ImportDeclaration") continue;
		const source = asNode(statement.source)?.value;
		const isFromComponents =
			typeof source === "string" && COMPONENT_SOURCE.test(source);
		const specifiers = statement.specifiers as Node[];
		for (const specifier of specifiers) {
			const local = asNode(specifier.local)?.name;
			if (typeof local !== "string") continue;
			imported.add(local);
			if (isFromComponents) components.add(local);
		}
	}
	return { imported, components };
}

/** An attribute's name, with Solid's namespace when it has one (`attr:role`). */
function attributeName(attribute: Node): string | undefined {
	const name = asNode(attribute.name);
	if (name?.type !== "JSXNamespacedName")
		return name?.name as string | undefined;
	return `${String(asNode(name.namespace)?.name)}:${String(asNode(name.name)?.name)}`;
}

/** Whether an element's name is a plain HTML tag (lowercase first letter). */
function isPlainTag(name: string): boolean {
	return /^[a-z]/.test(name);
}

/** Whether an element is a plain tag, one of our components, or neither. */
function elementKind(
	element: Node,
	components: Set<string>
): "plain" | "ours" | undefined {
	const name = asNode(element.name);
	if (name?.type === "JSXIdentifier") {
		const tag = name.name as string;
		if (isPlainTag(tag)) return "plain";
		return components.has(tag) ? "ours" : undefined;
	}
	if (name?.type === "JSXMemberExpression") {
		return components.has(rootName(name) ?? "") ? "ours" : undefined;
	}
	return undefined;
}

/** The `no-hidden-role` rule. Its option is `{ roles: RoleGroup[] }`. */
export const noHiddenRole = {
	meta: {
		type: "problem",
		schema: [
			{
				type: "object",
				properties: {
					roles: {
						type: "array",
						items: {
							type: "object",
							properties: {
								values: {
									type: "array",
									items: { type: "string" },
								},
								message: { type: "string" },
							},
							required: ["values", "message"],
							additionalProperties: false,
						},
					},
				},
				additionalProperties: false,
			},
		],
		messages: {
			[NOT_FIXED_ID]: NOT_FIXED_MESSAGE,
			[SPREAD_ID]: SPREAD_MESSAGE,
			[LISTED_ID]: "{{ message }}",
			[TITLE_ID]: TITLE_MESSAGE,
		},
	},
	create(context: RuleContext) {
		const option = (context.options?.[0] ?? {}) as { roles?: RoleGroup[] };
		const groups = option.roles ?? [];
		let imported = new Set<string>();
		let components = new Set<string>();

		function report(
			node: Node,
			problem: { messageId: string; message?: string }
		): void {
			context.report({
				node,
				messageId: problem.messageId,
				data: { message: problem.message ?? "" },
			});
		}

		function spreadAttributeProblems(attribute: Node): void {
			const argument = asNode(attribute.argument);
			if (argument !== undefined)
				spreadProblems(argument, imported, groups, report);
		}

		function roleAttributeProblem(attribute: Node): void {
			if (attribute.type !== "JSXAttribute") return;
			const name = attributeName(attribute);
			if (name === "attr:title")
				report(attribute, { messageId: TITLE_ID });
			if (name !== "role" && name !== "attr:role") return;
			const value = asNode(attribute.value);
			if (value === undefined) return;
			const expression =
				value.type === "JSXExpressionContainer"
					? asNode(value.expression)
					: value;
			if (expression === undefined) {
				report(attribute, { messageId: NOT_FIXED_ID });
				return;
			}
			const problem = roleProblem(expression, groups);
			if (problem !== null) report(attribute, problem);
		}

		return {
			Program(node: Node) {
				({ imported, components } = importNames(node));
			},
			JSXOpeningElement(node: AstNode) {
				const element = node as Node;
				const kind = elementKind(element, components);
				if (kind === undefined) return;
				for (const attribute of element.attributes as Node[]) {
					if (attribute.type === "JSXSpreadAttribute") {
						if (kind === "plain")
							spreadAttributeProblems(attribute);
					} else {
						roleAttributeProblem(attribute);
					}
				}
			},
		};
	},
};
