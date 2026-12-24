/**
 * The `jos` oxlint JS plugin.
 *
 * `test-names-our-code` reports a test file that imports none of our code and
 * reads no files: it can only test a library or the browser.
 *
 * `no-hidden-role` reports a `role` that is not fixed text, or one a design
 * system component replaces, and a spread on a plain element that can hide a
 * `role`. See no-hidden-role.ts.
 *
 * `responsive-media` reports a raw `<img>`, also inside a `<picture>`, and a
 * raw `<video>`: it sends every screen the same file, or files nobody checked.
 * The `Photo` and `LoopingVideo` components are the places that draw them, from
 * the files the build made. An image whose `src` is written as an `.svg` path
 * is ignored.
 *
 * `no-hand-rolled-machine` reports
 * a state machine's event that code branches on by hand: a `switch` on the
 * event's `type`, an `===` or `!==` comparison of it, or `TABLE[event.type]`.
 * Declare the machine with @j-os/machine instead.
 *
 * An event is a parameter typed `XEvent`, or through `Extract`, `Exclude`,
 * `Readonly` or `NonNullable`, or a union with `undefined` or `null`, or with a
 * default value. `XEvent` must be an interface or type alias in the file, an
 * import from a project path (`.`, `@j-os/`, `~`, `#`), or a namespace import
 * from one (`door.XEvent`). Names resolve through oxlint's scope manager, so a
 * shadowing `event` in a callback or block is not the parameter.
 *
 * A branch is on the event's type when it reads `event.type` (or
 * `event?.type`), or a variable that holds that type: a destructured `{ type }`
 * or `{ type: kind }` of an event, or `const kind = event.type`.
 *
 * Accepted limits, so the rule stays silent: an arrow typed by its variable
 * (`const f: Handler = (event) => …`), an inline union type
 * (`event: { type: "a" } | …`), an event type imported under another name,
 * `includes(event.type)`, and `event["type"]`.
 */

import { noHiddenRole } from "./no-hidden-role.ts";
import { responsiveMedia } from "./responsive-media.ts";

/** The ESTree node fields the rule reads. Oxlint passes the full AST. */
export type AstNode = { type: string; parent?: AstNode };

type IdentifierNode = AstNode & { type: "Identifier"; name: string };

type TypeAnnotationNode = AstNode & { typeAnnotation: AstNode };

type AnnotatedNode = AstNode & { typeAnnotation?: TypeAnnotationNode };

type TypeReferenceNode = AstNode & {
	type: "TSTypeReference";
	typeName: AstNode & {
		name?: string;
		left?: AstNode;
		right?: AstNode;
	};
	typeArguments?: { params: AstNode[] };
	typeParameters?: { params: AstNode[] };
};

type UnionTypeNode = AstNode & { types: AstNode[] };

type ChainNode = AstNode & { expression: AstNode };

type MemberNode = AstNode & {
	object: AstNode;
	property: AstNode;
	computed: boolean;
};

type PropertyNode = AstNode & { key: AstNode; computed: boolean };

type AssignmentPatternNode = AstNode & { left: AstNode };

type DeclaratorNode = AstNode & { id: AstNode; init: AstNode | null };

type SwitchNode = AstNode & { discriminant: AstNode };

type BinaryNode = AstNode & {
	operator: string;
	left: AstNode;
	right: AstNode;
};

type ImportNode = AstNode & {
	source: { value: string };
	specifiers: { type: string; local: IdentifierNode }[];
};

type NamedDeclarationNode = AstNode & { id: IdentifierNode };

/** One declaration of a variable, as the scope manager records it. */
type Definition = { type: string; name: AstNode; node: AstNode };

type Variable = { defs: Definition[] };

type Scope = { set: Map<string, Variable>; upper: Scope | null };

/** The parts of oxlint's rule context the rule uses. */
export type RuleContext = {
	sourceCode: { getScope(node: AstNode): Scope };
	/** The rule's options from the config, as oxlint passes them. */
	options?: unknown[];
	report(diagnostic: {
		node: AstNode;
		messageId: string;
		data: Record<string, string>;
	}): void;
};

/** An event type: `name`, or `namespace.name` for a namespace import. */
type EventReference = { name: string; namespace?: string };

/** Finds the variable an identifier refers to, through the scope chain. */
type Lookup = (identifier: AstNode) => Variable | undefined;

/** A branch on an event's type, reported at Program exit if declared. */
type Branch = { node: AstNode; event: EventReference };

const MESSAGE_ID = "hand";
const PROJECT_IMPORT = /^(\.|@j-os\/|~|#)/;
const EVENT_SUFFIX = "Event";
const WRAPPER_TYPES = new Set([
	"Extract",
	"Exclude",
	"Readonly",
	"NonNullable",
]);
const FUNCTION_TYPES = new Set([
	"FunctionDeclaration",
	"FunctionExpression",
	"ArrowFunctionExpression",
]);

/** The name of an identifier node, or undefined for any other node. */
function nameOf(node: AstNode | null | undefined): string | undefined {
	return node?.type === "Identifier"
		? (node as IdentifierNode).name
		: undefined;
}

/** A type reference to `XEvent` or `ns.XEvent`, or to a wrapper of one. */
function eventOfReference(
	reference: TypeReferenceNode
): EventReference | undefined {
	const { typeName } = reference;
	if (typeName.type === "TSQualifiedName") {
		const name = nameOf(typeName.right);
		const namespace = nameOf(typeName.left);
		if (name === undefined || namespace === undefined) return undefined;
		return name.endsWith(EVENT_SUFFIX) ? { name, namespace } : undefined;
	}
	const name = typeName.name;
	if (name === undefined) return undefined;
	if (WRAPPER_TYPES.has(name)) {
		const args = reference.typeArguments ?? reference.typeParameters;
		return eventOfType(args?.params[0]);
	}
	return name.endsWith(EVENT_SUFFIX) ? { name } : undefined;
}

/** The first event among a union's members, if any. */
function eventOfUnion(union: UnionTypeNode): EventReference | undefined {
	for (const member of union.types) {
		const event = eventOfType(member);
		if (event !== undefined) return event;
	}
	return undefined;
}

/** The event a type node names, or undefined when it names none. */
function eventOfType(
	typeNode: AstNode | null | undefined
): EventReference | undefined {
	if (typeNode?.type === "TSUnionType") {
		return eventOfUnion(typeNode as UnionTypeNode);
	}
	if (typeNode?.type !== "TSTypeReference") return undefined;
	return eventOfReference(typeNode as TypeReferenceNode);
}

/**
 * The type annotation of a binding, read from the pattern itself or, for
 * `event: DemoEvent = …`, from the identifier on the left of the default.
 */
function annotationOf(binding: AstNode): AstNode | undefined {
	return (unwrapDefault(binding) as AnnotatedNode).typeAnnotation
		?.typeAnnotation;
}

/** The target of a `= default`, or the node itself. */
function unwrapDefault(node: AstNode): AstNode {
	return node.type === "AssignmentPattern"
		? (node as AssignmentPatternNode).left
		: node;
}

/** The read-through of `event?.type`: the member inside the chain. */
function unwrapChain(node: AstNode | null | undefined): AstNode | undefined {
	return node?.type === "ChainExpression"
		? (node as ChainNode).expression
		: (node ?? undefined);
}

/** The function parameter that contains `binding`, if it is one. */
function parameterOf(binding: AstNode): AstNode | undefined {
	let node = binding;
	while (node.parent !== undefined && !FUNCTION_TYPES.has(node.parent.type)) {
		node = node.parent;
	}
	return node.parent === undefined ? undefined : node;
}

/** True when `binding` is the value of a `type` key written in `pattern`. */
function isTypeProperty(binding: AstNode, pattern: AstNode): boolean {
	const property = binding.parent as PropertyNode | undefined;
	return (
		property?.type === "Property" &&
		property.parent === pattern &&
		!property.computed &&
		nameOf(property.key) === "type"
	);
}

/** The event named by a parameter, when it is the parameter itself. */
function eventOfParameter(binding: AstNode): EventReference | undefined {
	const parameter = parameterOf(binding);
	if (parameter === undefined || unwrapDefault(parameter) !== binding) {
		return undefined;
	}
	return eventOfType(annotationOf(parameter));
}

/** The event type of a destructured `{ type }` in an event parameter. */
function discriminantOfParameter(binding: AstNode): EventReference | undefined {
	const parameter = parameterOf(binding);
	if (parameter === undefined) return undefined;
	const pattern = unwrapDefault(parameter);
	if (pattern.type !== "ObjectPattern" || !isTypeProperty(binding, pattern)) {
		return undefined;
	}
	return eventOfType(annotationOf(parameter));
}

/** The event an expression holds, for `event` or an alias of it. */
function eventOfExpression(
	lookup: Lookup,
	expression: AstNode | null | undefined,
	visited: Set<Variable>
): EventReference | undefined {
	const node = unwrapChain(expression);
	if (node?.type !== "Identifier") return undefined;
	const variable = lookup(node);
	return variable === undefined
		? undefined
		: eventOfVariable(lookup, variable, visited);
}

/** The event whose type an expression reads, for `event.type`. */
function discriminantOfExpression(
	lookup: Lookup,
	expression: AstNode | null | undefined,
	visited: Set<Variable>
): EventReference | undefined {
	const node = unwrapChain(expression);
	if (node?.type === "MemberExpression") {
		const member = node as MemberNode;
		if (member.computed || nameOf(member.property) !== "type") {
			return undefined;
		}
		return eventOfExpression(lookup, member.object, visited);
	}
	if (node?.type !== "Identifier") return undefined;
	const variable = lookup(node);
	return variable === undefined
		? undefined
		: discriminantOfVariable(lookup, variable, visited);
}

/** The first definition of `variable` that answers: a parameter is asked
 *  through `fromParameter`, any other definition through `fromDeclarator`. */
function firstAnswer(
	variable: Variable,
	visited: Set<Variable>,
	fromParameter: (binding: AstNode) => EventReference | undefined,
	fromDeclarator: (definition: Definition) => EventReference | undefined
): EventReference | undefined {
	if (visited.has(variable)) return undefined;
	visited.add(variable);
	for (const definition of variable.defs) {
		const event =
			definition.type === "Parameter"
				? fromParameter(definition.name)
				: fromDeclarator(definition);
		if (event !== undefined) return event;
	}
	return undefined;
}

function eventOfVariable(
	lookup: Lookup,
	variable: Variable,
	visited: Set<Variable>
): EventReference | undefined {
	return firstAnswer(variable, visited, eventOfParameter, (definition) =>
		eventOfAlias(lookup, definition, visited)
	);
}

/** `const alias = event`: the alias holds the event. */
function eventOfAlias(
	lookup: Lookup,
	definition: Definition,
	visited: Set<Variable>
): EventReference | undefined {
	if (definition.type !== "Variable") return undefined;
	const declarator = definition.node as DeclaratorNode;
	return declarator.id === definition.name
		? eventOfExpression(lookup, declarator.init, visited)
		: undefined;
}

function discriminantOfVariable(
	lookup: Lookup,
	variable: Variable,
	visited: Set<Variable>
): EventReference | undefined {
	return firstAnswer(
		variable,
		visited,
		discriminantOfParameter,
		(definition) => discriminantOfDeclarator(lookup, definition, visited)
	);
}

/** `const kind = event.type` or `const { type: kind } = event`. */
function discriminantOfDeclarator(
	lookup: Lookup,
	definition: Definition,
	visited: Set<Variable>
): EventReference | undefined {
	if (definition.type !== "Variable") return undefined;
	const declarator = definition.node as DeclaratorNode;
	if (declarator.id === definition.name) {
		return discriminantOfExpression(lookup, declarator.init, visited);
	}
	if (
		declarator.id.type !== "ObjectPattern" ||
		!isTypeProperty(definition.name, declarator.id)
	) {
		return undefined;
	}
	return eventOfExpression(lookup, declarator.init, visited);
}

const rule = {
	meta: {
		type: "problem",
		messages: {
			[MESSAGE_ID]:
				"`{{event}}` is branched on by hand. Declare the machine with @j-os/machine.",
		},
	},
	create(context: RuleContext) {
		const projectNames = new Set<string>();
		const projectNamespaces = new Set<string>();
		const branches: Branch[] = [];

		/** The variable `identifier` refers to, through the scope chain. */
		function lookup(identifier: AstNode): Variable | undefined {
			const name = (identifier as IdentifierNode).name;
			let scope: Scope | null = context.sourceCode.getScope(identifier);
			while (scope !== null) {
				const variable = scope.set.get(name);
				if (variable !== undefined) return variable;
				scope = scope.upper;
			}
			return undefined;
		}

		/** Records `node` when `expression` reads an event's type. */
		function noteBranch(
			node: AstNode,
			expression: AstNode | null | undefined
		): void {
			const event = discriminantOfExpression(
				lookup,
				expression,
				new Set()
			);
			if (event !== undefined) branches.push({ node, event });
		}

		/** Whether the event's type is declared in this file or imported. */
		function isDeclared(event: EventReference): boolean {
			return event.namespace === undefined
				? projectNames.has(event.name)
				: projectNamespaces.has(event.namespace);
		}

		return {
			ImportDeclaration(node: AstNode) {
				const declaration = node as ImportNode;
				if (!PROJECT_IMPORT.test(declaration.source.value)) return;
				for (const specifier of declaration.specifiers) {
					const target =
						specifier.type === "ImportNamespaceSpecifier"
							? projectNamespaces
							: projectNames;
					target.add(specifier.local.name);
				}
			},
			TSTypeAliasDeclaration(node: AstNode) {
				projectNames.add((node as NamedDeclarationNode).id.name);
			},
			TSInterfaceDeclaration(node: AstNode) {
				projectNames.add((node as NamedDeclarationNode).id.name);
			},
			SwitchStatement(node: AstNode) {
				noteBranch(node, (node as SwitchNode).discriminant);
			},
			BinaryExpression(node: AstNode) {
				const binary = node as BinaryNode;
				if (binary.operator !== "===" && binary.operator !== "!==") {
					return;
				}
				noteBranch(node, binary.left);
				noteBranch(node, binary.right);
			},
			MemberExpression(node: AstNode) {
				const member = node as MemberNode;
				if (member.computed) noteBranch(node, member.property);
			},
			"Program:exit"() {
				for (const { node, event } of branches) {
					if (!isDeclared(event)) continue;
					context.report({
						node,
						messageId: MESSAGE_ID,
						data: {
							event:
								event.namespace === undefined
									? event.name
									: `${event.namespace}.${event.name}`,
						},
					});
				}
			},
		};
	},
};

const NO_CODE_ID = "none";
/** Helpers for tests: importing one is not importing the code under test. */
const TEST_HELPER = /(?:^|\/)(?:test|test-stubs)\//;
/** Modules through which a test reads our files or runs our commands. */
const FILE_ACCESS = /^(?:node:)?(?:fs|child_process)(?:\/promises)?$/;

/** Whether an import of `source` can bring in the code under test. */
function bringsOurCode(source: string): boolean {
	if (FILE_ACCESS.test(source)) return true;
	return PROJECT_IMPORT.test(source) && !TEST_HELPER.test(source);
}

const testNamesOurCode = {
	meta: {
		type: "problem",
		messages: {
			[NO_CODE_ID]:
				"This test file imports none of our code and reads no files, so it cannot test the app.",
		},
	},
	create(context: RuleContext) {
		let hasOurCode = false;
		function note(source: AstNode): void {
			const { value } = source as AstNode & { value?: unknown };
			if (typeof value === "string" && bringsOurCode(value))
				hasOurCode = true;
		}
		return {
			ImportDeclaration(node: AstNode) {
				note((node as AstNode & { source: AstNode }).source);
			},
			ImportExpression(node: AstNode) {
				note((node as AstNode & { source: AstNode }).source);
			},
			/** `import.meta.glob` loads or reads our files by pattern. */
			MemberExpression(node: AstNode) {
				const { object, property } = node as MemberNode;
				if (
					object.type === "MetaProperty" &&
					nameOf(property) === "glob"
				)
					hasOurCode = true;
			},
			"Program:exit"(node: AstNode) {
				if (hasOurCode) return;
				context.report({ node, messageId: NO_CODE_ID, data: {} });
			},
		};
	},
};

// oxlint-disable-next-line import/no-default-export -- oxlint loads a JS plugin from its default export
export default {
	meta: { name: "jos" },
	rules: {
		"no-hand-rolled-machine": rule,
		"no-hidden-role": noHiddenRole,
		"responsive-media": responsiveMedia,
		"test-names-our-code": testNamesOurCode,
	},
};
