// thin-view/no-domain-decisions: a view that compares a domain value to a
// string literal (`invoice.state === "paid"`, a `switch` over it, or
// `["sent", "paid"].includes(...)`) decides a business rule in the client.
// The backend should return that decision instead.
//
// Needs typed linting (parserOptions.project or projectService).
//
// Options (both required):
// - `viewFiles`: globs of the view files the rule checks.
// - `domainSources`: globs of the files that declare domain types.
// Globs match a file's path relative to ESLint's working directory
// (`context.cwd`). In this package's tests that is the package folder, so the
// fixture globs read `rules/fixtures/view/**` and `rules/fixtures/domain/**`.
//
// A value is a domain value when its type is a union of string literals and
// any declaration it comes from sits in a domain source: the type's alias,
// the property's declarations, or the owner object's type (its alias, its
// symbol, and the parts of a union or intersection). The owner walk finds
// types inferred from validators, whose properties are declared elsewhere.
//
// Narrowing a discriminated union by its tag (`shipment.kind === "parcel"`) is
// presentation, not a decision, so it is allowed. A tag may be a union of
// literals, as long as no two union members share one
// (`{ status: "ok" } | { status: "busy" | "offline" }`). So is a property declared
// in a view file: a view type that extends a domain type
// (`Invoice & { tab: "one" | "two" }`) owns its added properties.
//
// Known limits: a value destructured or copied into a local
// (`const { state } = invoice`) is not traced, and `==` is left to `eqeqeq`.
// An owner that is an element access, a call or `this.x` falls back to its
// narrowed type.
import ts from "typescript";

import { GLOB_LIST, lintsFileIn, matchesAny } from "./scope.js";

const OPTIONS_SCHEMA = [
	{
		type: "object",
		properties: { viewFiles: GLOB_LIST, domainSources: GLOB_LIST },
		required: ["viewFiles", "domainSources"],
		additionalProperties: false,
	},
];

const EQUALITY_OPERATORS = new Set(["===", "!=="]);
const NULLISH = ts.TypeFlags.Undefined | ts.TypeFlags.Null;
const MAX_OWNER_DEPTH = 3;
const MIN_VARIANTS = 2;

function constituents(type) {
	return type.isUnion() ? type.types : [type];
}

/** @returns {boolean} */
function isNullish(type) {
	return (type.flags & NULLISH) !== 0;
}

/** Every part a string literal (or undefined / null), at least one literal. */
function isLiteralUnion(type) {
	const parts = constituents(type);
	return (
		parts.some((part) => part.isStringLiteral()) &&
		parts.every((part) => isNullish(part) || part.isStringLiteral())
	);
}

function isStringLiteralNode(node) {
	return node.type === "Literal" && typeof node.value === "string";
}

function declarationFiles(symbol) {
	return (symbol?.declarations ?? []).map(
		(declaration) => declaration.getSourceFile().fileName
	);
}

/** The files that declare the owner type, its alias and its parts. */
function ownerFiles(type, depth, seen) {
	if (depth > MAX_OWNER_DEPTH || seen.has(type)) return [];
	seen.add(type);
	const parts = type.isUnionOrIntersection()
		? type.types.flatMap((part) => ownerFiles(part, depth + 1, seen))
		: [];
	return [
		...declarationFiles(type.aliasSymbol),
		...declarationFiles(type.getSymbol()),
		...parts,
	];
}

/**
 * The files a compared value's type comes from. The owner is walked both
 * narrowed and declared: narrowing to one member of a validator-inferred union
 * drops the union's alias, which only the declared owner still carries.
 */
function originFiles(checker, tsNode) {
	const aliasFiles = declarationFiles(
		checker.getTypeAtLocation(tsNode).aliasSymbol
	);
	if (!ts.isPropertyAccessExpression(tsNode)) return aliasFiles;
	const owners = [
		checker.getTypeAtLocation(tsNode.expression),
		declaredTypeOf(checker, tsNode.expression),
	];
	return [
		...aliasFiles,
		...declarationFiles(checker.getSymbolAtLocation(tsNode.name)),
		...owners.flatMap((owner) => ownerFiles(owner, 0, new Set())),
	];
}

/** The string literals a type is: one literal or a union of literals.
 *  Undefined for any other type. */
function literalsOf(type) {
	const parts = constituents(type);
	return parts.every((part) => part.isStringLiteral())
		? parts.map((part) => part.value)
		: undefined;
}

/** The literal set each variant gives the property. Undefined when a variant
 *  lacks the property or gives it a type that is not a literal union. */
function literalSetsOf(checker, variants, name, tsNode) {
	const sets = [];
	for (const variant of variants) {
		const property = variant.getProperty(name);
		if (property === undefined) return;
		const type = checker.getTypeOfSymbolAtLocation(property, tsNode);
		const literals = literalsOf(type);
		if (literals === undefined) return;
		sets.push(new Set(literals));
	}
	return sets;
}

/** True when no two sets share a value. */
function arePairwiseDisjoint(sets) {
	return sets.every((set, index) =>
		sets
			.slice(index + 1)
			.every((other) => [...set].every((value) => !other.has(value)))
	);
}

/**
 * The owner's type before flow narrowing: `if (x.kind === "a") ...` narrows
 * `x`, but its declared type keeps every variant. An alias (an import) is
 * followed to the symbol it names.
 */
function declaredTypeOf(checker, owner) {
	let symbol;
	if (ts.isIdentifier(owner)) symbol = checker.getSymbolAtLocation(owner);
	else if (ts.isPropertyAccessExpression(owner))
		symbol = checker.getSymbolAtLocation(owner.name);
	if (symbol === undefined) return checker.getTypeAtLocation(owner);
	if (symbol.flags & ts.SymbolFlags.Alias)
		symbol = checker.getAliasedSymbol(symbol);
	return checker.getTypeOfSymbol(symbol);
}

/**
 * Whether `owner.prop` is the tag of a discriminated union: the declared owner
 * is a union of at least two non-nullish members, every member has `prop`
 * typed as a string literal or a union of them, and the members' literal sets
 * are pairwise disjoint. Mapped-type members have no declarations, so the
 * check reads the types, not the declarations.
 */
function isDiscriminant(checker, tsNode) {
	if (!ts.isPropertyAccessExpression(tsNode)) return false;
	const owner = declaredTypeOf(checker, tsNode.expression);
	const variants = constituents(owner).filter((part) => !isNullish(part));
	if (variants.length < MIN_VARIANTS) return false;
	const sets = literalSetsOf(checker, variants, tsNode.name.text, tsNode);
	return sets !== undefined && arePairwiseDisjoint(sets);
}

/** The side of a comparison that is not the string literal. */
function comparedSide(node) {
	if (isStringLiteralNode(node.right)) return node.left;
	if (isStringLiteralNode(node.left)) return node.right;
}

/** `["a", "b"].includes(value)`: the value, or undefined for other calls. */
function includedValue(node) {
	const { callee } = node;
	if (
		callee.type !== "MemberExpression" ||
		callee.computed ||
		callee.property.name !== "includes" ||
		callee.object.type !== "ArrayExpression"
	) {
		return;
	}
	const { elements } = callee.object;
	const onlyLiterals =
		elements.length > 0 &&
		elements.every(
			(element) => element !== null && isStringLiteralNode(element)
		);
	const [value] = node.arguments;
	const isSpread = value?.type === "SpreadElement";
	return onlyLiterals && !isSpread ? value : undefined;
}

/** Whether `owner.prop` is declared in a view file. */
function isViewProperty(context, checker, tsNode, viewFiles) {
	return (
		ts.isPropertyAccessExpression(tsNode) &&
		declarationFiles(checker.getSymbolAtLocation(tsNode.name)).some(
			(file) => matchesAny(context, file, viewFiles)
		)
	);
}

/** Tells whether an expression holds a domain value, for one file. */
function domainValueCheck(context, { viewFiles, domainSources }) {
	const services = context.sourceCode.parserServices;
	const checker = services.program.getTypeChecker();
	return (node) => {
		const target = node.type === "ChainExpression" ? node.expression : node;
		const tsNode = services.esTreeNodeToTSNodeMap.get(target);
		return (
			isLiteralUnion(checker.getTypeAtLocation(tsNode)) &&
			!isDiscriminant(checker, tsNode) &&
			!isViewProperty(context, checker, tsNode, viewFiles) &&
			originFiles(checker, tsNode).some((file) =>
				matchesAny(context, file, domainSources)
			)
		);
	};
}

export const noDomainDecisions = {
	meta: {
		type: "suggestion",
		docs: {
			description:
				"Disallow comparing a domain value to a string literal in a view; the backend returns the decision.",
		},
		schema: OPTIONS_SCHEMA,
		messages: {
			askTheBackend:
				"This view compares a domain value to a literal, which makes a business decision. Return the decision from the backend (a field or an allowed-actions map), or map the value with a Record<Union, X> lookup.",
		},
	},
	create: (context) => {
		const { viewFiles = [], domainSources = [] } = context.options[0] ?? {};
		if (!lintsFileIn(context, viewFiles)) return {};
		const isDomainValue = domainValueCheck(context, {
			viewFiles,
			domainSources,
		});
		function report(node) {
			context.report({ node, messageId: "askTheBackend" });
		}
		return {
			BinaryExpression: (node) => {
				if (!EQUALITY_OPERATORS.has(node.operator)) return;
				const compared = comparedSide(node);
				if (compared !== undefined && isDomainValue(compared))
					report(node);
			},
			SwitchStatement: (node) => {
				const hasLiteralCase = node.cases.some(
					(branch) =>
						branch.test !== null && isStringLiteralNode(branch.test)
				);
				if (hasLiteralCase && isDomainValue(node.discriminant))
					report(node.discriminant);
			},
			CallExpression: (node) => {
				const value = includedValue(node);
				if (value !== undefined && isDomainValue(value)) report(node);
			},
		};
	},
};
