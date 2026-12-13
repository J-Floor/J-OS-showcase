// @vitest-environment node
// apps/web/test-stubs/sourceScan.ts
//
// Shared machinery for the static convex/ source invariants: a tokenizer-lite
// over the scrubbed source (function blocks, enclosing functions, relative
// imports), and a transitive "reaches a predicate" index over helpers and
// internal functions. Each rule supplies its own predicate regex; the security
// invariants use the auth-gate calls, the activity invariants use logActivity.
import { posix } from "node:path";

import {
	CHAIN_METHODS,
	CLI_STEP,
	KIND_BUILDERS,
	PERMISSION_BUILDER,
	RAW_BUILDERS,
} from "../convex/lib/functionBuilders.ts";

import { codeOf, scrub, type Sources } from "./convexSources.ts";

/** `export const name = builder(` (an optional type annotation allowed). A
 *  permission builder (`can("manage").the("Guests").asMutation(`) carries its
 *  own gate; `publicEndpoint.asQuery(` does not, so its handler must reach one
 *  or the function is listed in PUBLIC_ON_PURPOSE. A `.viaCli(…)` step may sit
 *  between the subject and the method. */
const PUBLIC_BUILDER_CALL = [
	String.raw`${PERMISSION_BUILDER}\([^)]*\)\s*\.the\([^)]*\)\s*${CLI_STEP}\.(?:${Object.values(CHAIN_METHODS).join("|")})`,
	String.raw`(?:${KIND_BUILDERS.join("|")})\s*${CLI_STEP}\.(?:${Object.values(CHAIN_METHODS).join("|")})`,
	RAW_BUILDERS.join("|"),
].join("|");

export const PUBLIC_EXPORT = new RegExp(
	String.raw`^export const (\w+)\s*(?::[^=\n]+)?=\s*(${PUBLIC_BUILDER_CALL})\(`,
	"gm"
);

export function lineOf(source: string, index: number): number {
	return source.slice(0, index).split("\n").length;
}

/** Index of the bracket closing the one at `open` (same bracket type). */
function matchingClose(code: string, open: number): number {
	const opener = code.charAt(open);
	const closer = opener === "(" ? ")" : "}";
	let depth = 0;
	for (let index = open; index < code.length; index++) {
		const character = code.charAt(index);
		if (character === opener) depth++;
		else if (character === closer) {
			depth--;
			if (depth === 0) return index;
		}
	}
	return code.length;
}

/** Characters that can precede a `{` opening a type literal, not a body. */
const TYPE_BRACE_PRECEDERS = new Set(["<", ":", "|", "&", "(", ",", "="]);

/** The body brace of a function whose parameter list closes at `paramsEnd`,
 *  skipping object types in the return annotation; -1 when it has none. */
function bodyOpen(code: string, paramsEnd: number): number {
	let index = paramsEnd + 1;
	while (index < code.length) {
		const character = code.charAt(index);
		if (character === ";" || character === "=") return -1;
		if (character !== "{") {
			index++;
			continue;
		}
		const before = code.slice(paramsEnd + 1, index).trimEnd();
		if (!TYPE_BRACE_PRECEDERS.has(before.slice(-1))) return index;
		index = matchingClose(code, index) + 1;
	}
	return -1;
}

type FunctionBlock = { name: string; start: number; end: number };

const FUNCTION_DECLARATION = String.raw`\bfunction\s+(\w+)\s*(?:<[^>(]*>\s*)?\(`;
const METHOD_DECLARATION = String.raw`^[\t ]*(?:async\s+)?(\w+)\s*\(`;

const NOT_A_FUNCTION = new Set([
	"if",
	"for",
	"while",
	"switch",
	"catch",
	"return",
	"function",
]);

/**
 * Named functions in `code`: `function name(` declarations, and with
 * `shouldIncludeMethods` also object-literal methods (`name(…) {` at a line start).
 */
export function functionBlocks(
	code: string,
	shouldIncludeMethods: boolean
): FunctionBlock[] {
	const header = shouldIncludeMethods
		? new RegExp(`${FUNCTION_DECLARATION}|${METHOD_DECLARATION}`, "gm")
		: new RegExp(FUNCTION_DECLARATION, "g");
	const blocks: FunctionBlock[] = [];
	for (const match of code.matchAll(header)) {
		const name = match[1] || match[2];
		if (NOT_A_FUNCTION.has(name)) continue;
		const open = bodyOpen(
			code,
			matchingClose(code, match.index + match[0].length - 1)
		);
		if (open === -1) continue;
		blocks.push({ name, start: open, end: matchingClose(code, open) });
	}
	return blocks;
}

/** True when the identifier at `index` is the name in a `function name(`
 *  declaration rather than a call. */
export function isFunctionDeclaration(code: string, index: number): boolean {
	return code.slice(0, index).trimEnd().endsWith("function");
}

/** Names of the functions containing `index`, innermost first. */
export function enclosingFunctions(
	blocks: FunctionBlock[],
	index: number
): string[] {
	return (
		blocks
			.filter((block) => block.start < index && index < block.end)
			// oxlint-disable-next-line eslint/id-length -- conventional comparator parameter names
			.sort((a, b) => b.start - a.start)
			.map((block) => block.name)
	);
}

/** The text of the builder call opening at `open`; throws if it runs into the
 *  next export, which means the tokenizer lost its place. */
export function callText(file: string, code: string, open: number): string {
	const text = code.slice(open, matchingClose(code, open) + 1);
	if (/\nexport\s/.test(text))
		throw new Error(
			`${file}: could not find the end of the call at line ${String(lineOf(code, open))}`
		);
	return text;
}

/** Local name → `file#exportedName` for each named relative import. */
export function relativeImports(
	file: string,
	code: string,
	source: string
): Map<string, string> {
	const out = new Map<string, string>();
	for (const match of code.matchAll(
		/\bimport\s+(?:type\s+)?\{([^}]*)\}\s*from\s*"/g
	)) {
		const specStart = match.index + match[0].length;
		const spec = source.slice(specStart, source.indexOf('"', specStart));
		if (!spec.startsWith(".")) continue;
		const joined = posix.normalize(posix.join(posix.dirname(file), spec));
		const target = joined.endsWith(".ts") ? joined : `${joined}.ts`;
		const parts = match[1].split(",");
		for (const part of parts) {
			const [exported, local] = part
				.replace(/^\s*type\s+/, "")
				.split(/\bas\b/)
				.map((segment) => segment.trim());
			if (exported) out.set(local || exported, `${target}#${exported}`);
		}
	}
	return out;
}

/** The `internal.a.b.name` reference for export `name` of `file`. */
function internalReference(file: string, name: string): string {
	return `internal.${file.replace(/\.ts$/, "").replaceAll("/", ".")}.${name}`;
}

export function escapeRegExp(text: string): string {
	return text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

type ReachIndex = {
	/** The predicate: a text that matches it reaches the target directly. */
	matches: RegExp;
	/** `file#function` keys of helpers that (transitively) reach the target. */
	helpers: Set<string>;
	/** `internal.x.y` references of internal functions that reach the target. */
	internals: Set<string>;
	imports: Map<string, Map<string, string>>;
};

/** True when `text` (a function body, in `file`) reaches the target: it
 *  matches the predicate, or names a helper or internal function that does. */
export function doesReach(
	file: string,
	text: string,
	index: ReachIndex
): boolean {
	if (index.matches.test(text)) return true;
	for (const match of text.matchAll(/\binternal(?:\.\w+)+/g))
		if (index.internals.has(match[0])) return true;
	for (const match of text.matchAll(/\b\w+\b/g)) {
		if (index.helpers.has(`${file}#${match[0]}`)) return true;
		const imported = index.imports.get(file)?.get(match[0]);
		if (imported !== undefined && index.helpers.has(imported)) return true;
	}
	return false;
}

/**
 * Every helper function and internal Convex function that reaches the
 * predicate `matches`, closed transitively: a helper calling a reaching helper
 * (same file or imported), or an action running a reaching internal query, is
 * reaching too. Helpers are keyed per file so a same-named function elsewhere
 * cannot vouch for an unrelated one.
 */
export function reachIndex(sources: Sources, matches: RegExp): ReachIndex {
	const index: ReachIndex = {
		matches,
		helpers: new Set(),
		internals: new Set(),
		imports: new Map(),
	};
	const candidates: {
		file: string;
		key: string;
		internal: boolean;
		text: string;
	}[] = [];
	for (const [file, source] of sources) {
		const code = codeOf(source);
		index.imports.set(file, relativeImports(file, code, source));
		for (const block of functionBlocks(code, false))
			candidates.push({
				file,
				key: `${file}#${block.name}`,
				internal: false,
				text: code.slice(block.start, block.end),
			});
		for (const match of code.matchAll(
			/^export const (\w+)\s*=\s*internal(?:Query|Mutation|Action)\(/gm
		))
			candidates.push({
				file,
				key: internalReference(file, match[1]),
				internal: true,
				text: callText(file, code, match.index + match[0].length - 1),
			});
	}
	let isChanged = true;
	while (isChanged) {
		isChanged = false;
		for (const candidate of candidates) {
			const set = candidate.internal ? index.internals : index.helpers;
			if (
				set.has(candidate.key) ||
				!doesReach(candidate.file, candidate.text, index)
			)
				continue;
			set.add(candidate.key);
			isChanged = true;
		}
	}
	return index;
}

/** One public function. `key` is `file:export`, or `file:route <path>` for an
 *  inline route. A route also carries `route` (its path text), `method` (the
 *  last `method: "…"` between its `http.route(` and its handler, read from
 *  unscrubbed source) and `wrapper`, the name of the function it is declared
 *  inside (a route built by a helper such as `chatRoute`), if any. */
type PublicFunction = {
	file: string;
	key: string;
	text: string;
	/** The same call with its string literals (`"Space"`, `["delete"]`) kept. */
	literal: string;
	route?: string | undefined;
	method?: string | undefined;
	wrapper?: string | undefined;
};

/** Every public query / mutation / action / HTTP route, keyed as in
 *  PUBLIC_ON_PURPOSE, with the text of its builder call. Exported
 *  `httpAction`s are included. */
export function publicFunctions(sources: Sources): PublicFunction[] {
	const out: PublicFunction[] = [];
	for (const [file, source] of sources) {
		const code = codeOf(source);
		const kept = scrub(source, true);
		const exported = new Set<number>();
		for (const match of code.matchAll(PUBLIC_EXPORT)) {
			const open = match.index + match[0].length - 1;
			exported.add(open);
			out.push({
				file,
				key: `${file}:${match[1]}`,
				text: `${match[2]}${callText(file, code, open)}`,
				literal: kept.slice(
					open - match[2].length,
					matchingClose(code, open) + 1
				),
			});
		}
		const blocks = functionBlocks(code, false);
		for (const match of code.matchAll(/\bhttpAction\(/g)) {
			const open = match.index + match[0].length - 1;
			if (exported.has(open)) continue;
			const path = [
				...code.slice(0, match.index).matchAll(/\bpath:\s*([^,\n]+)/g),
			].pop();
			const route = path
				? path[1].trim()
				: `line ${String(lineOf(code, match.index))}`;
			// The method counts only when this httpAction sits inside the call of
			// the nearest preceding `http.route(`: that call's closing paren must
			// come after the httpAction. A handler declared elsewhere has no method.
			const declaration = code.lastIndexOf("http.route(", match.index);
			const declarationOpen =
				declaration === -1 ? -1 : declaration + "http.route".length;
			const isOwnRoute =
				declarationOpen !== -1 &&
				matchingClose(code, declarationOpen) > match.index;
			const methods = isOwnRoute
				? [
						...source
							.slice(declaration, open)
							.matchAll(/\bmethod:\s*"(\w+)"/g),
					]
				: [];
			out.push({
				file,
				key: `${file}:route ${route}`,
				text: callText(file, code, open),
				literal: kept.slice(open, matchingClose(code, open) + 1),
				route,
				method: methods.at(-1)?.[1],
				wrapper: enclosingFunctions(blocks, match.index)[0],
			});
		}
	}
	return out;
}
