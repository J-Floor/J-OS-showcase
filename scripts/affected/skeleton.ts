/**
 * The skeleton of a source file: its text without comments and with the body of every function
 * left out. A test that ran none of a file's functions cannot change its result by an edit that
 * only moves text inside a function body, so the pass record hashes the skeleton for such a file
 * (`passed.ts`). Everything else stays exactly: imports, exports, top-level statements, parameters
 * with their defaults, class structure, field initialisers, static blocks, decorators and types.
 *
 * The parser is the one that the repository's Vite already uses (`vite`'s `parseSync`, declared
 * by `packages/config-vite`). It is loaded the first time a skeleton is computed, so a run that
 * computes none does not pay for it. The parser's offsets index the source as UTF-16 code units,
 * the way `String` does.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";

import { cachedValue, type ScanCache } from "./scanCache.ts";
import { sha256 } from "./shared.ts";

/** A parsed node: its type and its byte range, with its children under their own keys. */
type AstNode = { type: string; start: number; end: number } & Record<
	string,
	unknown
>;

type ParseResult = {
	program: AstNode;
	comments: { start: number; end: number; value: string }[];
	errors: unknown[];
};

type Parser = {
	parseSync(
		file: string,
		source: string,
		options: { lang: string; sourceType: "module" }
	): ParseResult;
};

/** Where the repository declares its Vite, and so the parser. */
const CONFIG_VITE_DIRECTORY = path.dirname(
	fileURLToPath(
		new URL("../../packages/config-vite/package.json", import.meta.url)
	)
);

/** What replaces the body of a block-bodied function. Every such body becomes the same text. */
const BLOCK_PLACEHOLDER = "{}";
/** What replaces the arrow token and the expression of an arrow with an expression body. */
const EXPRESSION_PLACEHOLDER = "=> {}";

/**
 * A comment that a tool reads: its text decides what the build or the test does with the code.
 * A file that has one is hashed whole.
 */
const TOOL_COMMENT = /@vitest|@vite|@jsx|__PURE__|@__|webpack|@ts-|legacy:/;
/**
 * Text inside a function that takes effect outside it: a mock is hoisted before every import, and
 * an eager glob loads its matches at the top of the module.
 */
const HOISTED_MOCK =
	/\bimport\.meta\.glob\b|\b(?:vi|vitest)\s*\.\s*(?:mock|doMock|unmock|doUnmock|hoisted)\b/;

const FUNCTION_TYPES: ReadonlySet<string> = new Set([
	"FunctionDeclaration",
	"FunctionExpression",
	"ArrowFunctionExpression",
]);

const LANGUAGE_BY_EXTENSION: Partial<Record<string, string>> = {
	".ts": "ts",
	".mts": "ts",
	".cts": "ts",
	".tsx": "tsx",
	".js": "js",
	".mjs": "js",
	".cjs": "js",
	".jsx": "jsx",
};

const SHA256 = /^[0-9a-f]{64}$/;

type Edit = { start: number; end: number; text: string };

let parser: Parser | undefined;
let parserPath: string | undefined;

/** The path of the parser's module, resolved from the package that declares Vite. Loads nothing. */
function skeletonParserOf(): string {
	parserPath ??= require.resolve("vite", { paths: [CONFIG_VITE_DIRECTORY] });
	return parserPath;
}

/** The parser, loaded the first time a skeleton is computed. The load is synchronous, as a hash is. */
function parserOf(): Parser {
	// oxlint-disable-next-line no-require-imports -- a synchronous load of the parser: an import would load Vite for every run
	parser ??= require(skeletonParserOf()) as Parser;
	return parser;
}

function isNode(value: unknown): value is AstNode {
	return (
		value !== null &&
		typeof value === "object" &&
		typeof (value as { type?: unknown }).type === "string" &&
		typeof (value as { start?: unknown }).start === "number"
	);
}

function childrenOf(node: AstNode): unknown[] {
	const children: unknown[] = [];
	for (const key of Object.keys(node)) {
		if (key === "type" || key === "start" || key === "end") continue;
		const value = node[key];
		if (value !== null && typeof value === "object") children.push(value);
	}
	return children;
}

const OPEN_PARENTHESIS = "(";
const SPACES = " \t\n\r";

/**
 * The byte where the `=>` of an arrow starts, read back from its body: only spaces and opening
 * parentheses lie between them. Undefined when anything else does (a comment, say).
 */
function arrowTokenStart(source: string, body: AstNode): number | undefined {
	let index = body.start - 1;
	while (
		index >= 0 &&
		(SPACES.includes(source[index]) || source[index] === OPEN_PARENTHESIS)
	) {
		index -= 1;
	}
	if (index < 1 || source.slice(index - 1, index + 1) !== "=>")
		return undefined;
	return index - 1;
}

/** The state of one walk over a file's tree: its edits, and whether an arrow's `=>` was not found. */
type EditWalk = { source: string; edits: Edit[]; failed: boolean };

/** Records the edit that empties a function's body; a function's parameters are visited, not its body. */
function editFunction(walk: EditWalk, node: AstNode, body: AstNode): void {
	if (Array.isArray(node.params)) {
		for (const parameter of node.params) visitNode(walk, parameter);
	}
	if (body.type === "BlockStatement") {
		walk.edits.push({
			start: body.start,
			end: body.end,
			text: BLOCK_PLACEHOLDER,
		});
		return;
	}
	const token = arrowTokenStart(walk.source, body);
	if (token === undefined) {
		walk.failed = true;
		return;
	}
	walk.edits.push({
		start: token,
		end: node.end,
		text: EXPRESSION_PLACEHOLDER,
	});
}

function visitNode(walk: EditWalk, value: unknown): void {
	if (walk.failed) return;
	if (Array.isArray(value)) {
		for (const item of value) visitNode(walk, item);
		return;
	}
	if (!isNode(value)) return;
	const body = value.body;
	if (FUNCTION_TYPES.has(value.type) && isNode(body)) {
		editFunction(walk, value, body);
		return;
	}
	for (const child of childrenOf(value)) visitNode(walk, child);
}

/**
 * The edits that empty the bodies. The outermost function of each chain is cut: nothing inside
 * a cut body is visited. A function's parameters are visited, since a default value may hold a
 * function. Returns undefined when an arrow's `=>` cannot be found.
 */
function bodyEdits(source: string, root: AstNode): Edit[] | undefined {
	const walk: EditWalk = { source, edits: [], failed: false };
	visitNode(walk, root);
	return walk.failed ? undefined : walk.edits;
}

/** Why a file is hashed whole, before any edit: a declaration, a file kind without a parser, or a hoisted mock. */
function wholeReason(source: string, file: string): string | undefined {
	if (/\.d\.[cm]?ts$/.test(file)) return "declaration";
	if (LANGUAGE_BY_EXTENSION[path.posix.extname(file)] === undefined)
		return "kind";
	return HOISTED_MOCK.test(source) ? "mock" : undefined;
}

/**
 * The skeleton of a source file, or undefined when it must be hashed whole: it cannot be parsed,
 * it holds a comment that a tool reads, a hoisted mock, or it is a declaration file. The source
 * may be a path with any code extension; the parser is chosen from it.
 */
export function skeletonOf(source: string, file: string): string | undefined {
	if (wholeReason(source, file) !== undefined) return undefined;
	const language = LANGUAGE_BY_EXTENSION[path.posix.extname(file)] ?? "ts";
	const result = parserOf().parseSync(file, source, {
		lang: language,
		sourceType: "module",
	});
	const hasToolComment = result.comments.some((comment) =>
		TOOL_COMMENT.test(comment.value)
	);
	if (result.errors.length > 0 || hasToolComment) return undefined;
	const edits = bodyEdits(source, result.program);
	if (edits === undefined) return undefined;
	for (const comment of result.comments) {
		edits.push({ start: comment.start, end: comment.end, text: " " });
	}
	return applyEdits(source, edits);
}

/** The source with its edits made. An edit that starts inside an earlier one is part of that one, and is dropped. */
function applyEdits(source: string, edits: Edit[]): string {
	edits.sort(
		(left, right) => left.start - right.start || left.end - right.end
	);
	const parts: string[] = [];
	let cursor = 0;
	for (const edit of edits) {
		if (edit.start < cursor) continue;
		parts.push(source.slice(cursor, edit.start), edit.text);
		cursor = edit.end;
	}
	parts.push(source.slice(cursor));
	return parts.join("");
}

function hasFunctionNode(value: unknown): boolean {
	if (Array.isArray(value))
		return value.some((item) => hasFunctionNode(item));
	if (!isNode(value)) return false;
	const isFunction =
		FUNCTION_TYPES.has(value.type) || value.type.startsWith("Class");
	return (
		isFunction || childrenOf(value).some((child) => hasFunctionNode(child))
	);
}

/** True when the code holds a function or a class, so a run can mark it. False for a file that cannot be parsed. */
export function holdsFunction(source: string, file: string): boolean {
	const language = LANGUAGE_BY_EXTENSION[path.posix.extname(file)];
	if (language === undefined) return false;
	const result = parserOf().parseSync(file, source, {
		lang: language,
		sourceType: "module",
	});
	return result.errors.length === 0 && hasFunctionNode(result.program);
}

/** The installed parser, without the folder of the checkout: worktrees share the cache. */
function parserIdentity(): string {
	const installed = /node_modules\/\.bun\/([^/]+)\//.exec(
		skeletonParserOf().replaceAll(path.sep, "/")
	);
	return installed?.[1] ?? skeletonParserOf();
}

/**
 * The hash of a file's skeleton, through the disk cache of the scans (see `scanCache.ts`): a file
 * with the same content and parser has the same skeleton, so it is parsed once. Undefined when the
 * file has no skeleton and must be hashed whole.
 */
export function cachedSkeletonHashOf(
	file: string,
	source: string,
	cache: ScanCache | undefined
): string | undefined {
	const value = cachedValue<string | null>({
		cache,
		kind: "skeleton",
		fields: () => [sha256(source), file, parserIdentity()],
		isValid: (known): known is string | null =>
			known === null || (typeof known === "string" && SHA256.test(known)),
		compute: () => {
			const skeleton = skeletonOf(source, file);
			return skeleton === undefined ? null : sha256(skeleton);
		},
	});
	return value ?? undefined;
}
