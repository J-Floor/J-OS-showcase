/* oxlint-disable max-lines -- one cohesive module: the tokenizer and the statement reader share their token helpers */
/**
 * Static module statements and barrel detection for precise import edges.
 * A barrel is an index file whose only statements are `export { … } from`
 * or `export type { … } from`. A named import of a barrel is followed to the
 * file that defines the name. Anything this parser cannot read exactly is
 * reported as not precise, so the caller keeps the edge to the whole file.
 *
 * The source is read by a small tokenizer that skips comments and string
 * contents, so the statement readers below only look at code tokens.
 */

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const DEFAULT_NAME = "default";
const TYPE_KEYWORD = "type";
const AS_KEYWORD = "as";
const ALIAS_WORD_COUNT = 3;

const CHAR_TAB = 9;
const CHAR_NEWLINE = 10;
const CHAR_CARRIAGE_RETURN = 13;
const CHAR_SPACE = 32;
const CHAR_DOUBLE_QUOTE = 34;
const CHAR_SINGLE_QUOTE = 39;
const CHAR_STAR = 42;
const CHAR_SLASH = 47;
const CHAR_DIGIT_ZERO = 48;
const CHAR_DIGIT_NINE = 57;
const CHAR_UPPER_A = 65;
const CHAR_UPPER_Z = 90;
const CHAR_UNDERSCORE = 95;
const CHAR_BACKTICK = 96;
const CHAR_LOWER_A = 97;
const CHAR_LOWER_Z = 122;
const CHAR_BACKSLASH = 92;
const CHAR_DOLLAR = 36;
const CHAR_FIRST_NON_ASCII = 128;

export type ModuleStatement = {
	spec: string;
	/** True when every name the statement takes is listed in `names`. */
	precise: boolean;
	names: string[];
};

type ReexportEntry = {
	exported: string;
	imported: string;
	spec: string;
};

export type ModuleInfo = {
	statements: ModuleStatement[];
	/** Set only for a barrel: every value name it re-exports. */
	barrelEntries: ReexportEntry[] | undefined;
};

type Token = {
	kind: "word" | "quote" | "punct" | "template";
	text: string;
	start: number;
	end: number;
};

function isWordCode(code: number): boolean {
	return (
		(code >= CHAR_DIGIT_ZERO && code <= CHAR_DIGIT_NINE) ||
		(code >= CHAR_UPPER_A && code <= CHAR_UPPER_Z) ||
		(code >= CHAR_LOWER_A && code <= CHAR_LOWER_Z) ||
		code === CHAR_UNDERSCORE ||
		code === CHAR_DOLLAR ||
		code >= CHAR_FIRST_NON_ASCII
	);
}

function isSpaceCode(code: number): boolean {
	return (
		code === CHAR_SPACE ||
		code === CHAR_TAB ||
		code === CHAR_NEWLINE ||
		code === CHAR_CARRIAGE_RETURN
	);
}

function isLineCommentStart(code: number, following: number): boolean {
	return code === CHAR_SLASH && following === CHAR_SLASH;
}

function isBlockCommentStart(code: number, following: number): boolean {
	return code === CHAR_SLASH && following === CHAR_STAR;
}

/** Index after the whitespace or comment at `index`, or `index` itself. */
function skipTrivia(source: string, index: number): number {
	const code = source.charCodeAt(index);
	if (isSpaceCode(code)) return index + 1;
	const following = source.charCodeAt(index + 1);
	if (isLineCommentStart(code, following)) {
		const newline = source.indexOf("\n", index);
		return newline === -1 ? source.length : newline;
	}
	if (isBlockCommentStart(code, following)) {
		const close = source.indexOf("*/", index + 2);
		return close === -1 ? source.length : close + 2;
	}
	return index;
}

/**
 * The end of a quoted or template literal that starts at `start`, skipping
 * escaped characters. A quote stops at the end of its line: -1 when it has
 * no closing quote there.
 */
function scanLiteralEnd(
	source: string,
	start: number,
	quote: number,
	isLineBound: boolean
): number {
	let end = start + 1;
	while (end < source.length) {
		const code = source.charCodeAt(end);
		if (code === quote) return end + 1;
		if (isLineBound && code === CHAR_NEWLINE) return -1;
		end += code === CHAR_BACKSLASH ? 2 : 1;
	}
	return isLineBound ? -1 : source.length;
}

function readWord(source: string, index: number): Token {
	let end = index + 1;
	while (end < source.length && isWordCode(source.charCodeAt(end))) {
		end += 1;
	}
	return { kind: "word", text: source.slice(index, end), start: index, end };
}

function readQuote(source: string, index: number): Token | undefined {
	const code = source.charCodeAt(index);
	const end = scanLiteralEnd(source, index, code, true);
	if (end === -1) return undefined;
	return {
		kind: "quote",
		text: source.slice(index + 1, end - 1),
		start: index,
		end,
	};
}

function readToken(source: string, index: number): Token {
	const code = source.charCodeAt(index);
	if (code === CHAR_SINGLE_QUOTE || code === CHAR_DOUBLE_QUOTE) {
		const quote = readQuote(source, index);
		if (quote !== undefined) return quote;
	}
	if (code === CHAR_BACKTICK) {
		const end = scanLiteralEnd(source, index, code, false);
		return { kind: "template", text: "`", start: index, end };
	}
	if (isWordCode(code)) return readWord(source, index);
	return {
		kind: "punct",
		text: source.charAt(index),
		start: index,
		end: index + 1,
	};
}

export function tokenize(source: string): Token[] {
	const tokens: Token[] = [];
	let index = 0;
	while (index < source.length) {
		const afterTrivia = skipTrivia(source, index);
		if (afterTrivia !== index) {
			index = afterTrivia;
			continue;
		}
		const token = readToken(source, index);
		tokens.push(token);
		index = token.end;
	}
	return tokens;
}

function isWord(token: Token | undefined, text: string): boolean {
	return token?.kind === "word" && token.text === text;
}

function isPunct(token: Token | undefined, text: string): boolean {
	return token?.kind === "punct" && token.text === text;
}

/** True when whitespace or a comment separates the token from the next one. */
function hasGapAfter(tokens: Token[], index: number): boolean {
	const current = tokens.at(index);
	const next = tokens.at(index + 1);
	return (
		current !== undefined && next !== undefined && next.start > current.end
	);
}

/** True for `type` followed by a space, the only form the keyword takes. */
function isTypeKeyword(tokens: Token[], index: number): boolean {
	return isWord(tokens.at(index), TYPE_KEYWORD) && hasGapAfter(tokens, index);
}

type Entry = { isTyped: boolean; imported: string; alias: string | undefined };

/** Reads one entry of braces: `name`, `name as alias`, or either with `type`. */
function readEntry(rawEntry: string): Entry | undefined {
	const words = rawEntry.trim().split(/\s+/);
	const isTyped = words.length > 1 && words[0] === TYPE_KEYWORD;
	const body = isTyped ? words.slice(1) : words;
	if (body.length === 1) {
		return { isTyped, imported: body[0] ?? "", alias: undefined };
	}
	if (body.length === ALIAS_WORD_COUNT && body[1] === AS_KEYWORD) {
		return { isTyped, imported: body[0] ?? "", alias: body[2] };
	}
	return undefined;
}

function isValidName(name: string): boolean {
	return IDENTIFIER.test(name) || name === DEFAULT_NAME;
}

/** Reads `{ a, b as c, type D }` into the imported values, or undefined. A type never runs, so it is left out. */
function parseBraceNames(body: string): string[] | undefined {
	const names: string[] = [];
	for (const rawEntry of body.split(",")) {
		if (rawEntry.trim() === "") continue;
		const entry = readEntry(rawEntry);
		if (entry === undefined || !isValidName(entry.imported)) {
			return undefined;
		}
		if (!entry.isTyped) names.push(entry.imported);
	}
	return names;
}

/** Splits `head { body }` at the first braces, or returns no body. */
function splitBraces(clause: string): {
	head: string;
	body: string | undefined;
} {
	const open = clause.indexOf("{");
	const close = open === -1 ? -1 : clause.indexOf("}", open);
	if (close === -1) return { head: clause, body: undefined };
	return {
		head: clause.slice(0, open) + clause.slice(close + 1),
		body: clause.slice(open + 1, close),
	};
}

/** True when the braces hold at least one entry and every entry is an inline type. */
export function namesOnlyTypes(body: string): boolean {
	const entries = body.split(",").filter((entry) => entry.trim() !== "");
	return (
		entries.length > 0 &&
		entries.every((entry) => readEntry(entry)?.isTyped === true)
	);
}

function parseImportClause(clause: string): {
	precise: boolean;
	names: string[];
} {
	const notPrecise = { precise: false, names: [] };
	const trimmed = clause.trim();
	if (trimmed === "" || trimmed.includes("*")) return notPrecise;
	const { head, body } = splitBraces(trimmed);
	const defaultPart = head.replaceAll(",", "").trim();
	const names: string[] = [];
	if (defaultPart !== "") {
		if (!IDENTIFIER.test(defaultPart)) return notPrecise;
		names.push(DEFAULT_NAME);
	}
	if (body !== undefined) {
		const braceNames = parseBraceNames(body);
		if (braceNames === undefined) return notPrecise;
		names.push(...braceNames);
	}
	if (names.length > 0) return { precise: true, names };
	// Only inline types: the statement takes no value. Empty braces are not precise.
	return body !== undefined && namesOnlyTypes(body)
		? { precise: true, names: [] }
		: notPrecise;
}

/**
 * Parses `{ a, b as c, type d }`. Entries marked `type` are returned with
 * `isTyped: true`: they exist only at compile time, as the scanner already
 * treats them.
 */
function parseReexportBraces(
	body: string,
	spec: string
): (ReexportEntry & { isTyped: boolean })[] | undefined {
	const entries: (ReexportEntry & { isTyped: boolean })[] = [];
	for (const rawEntry of body.split(",")) {
		if (rawEntry.trim() === "") continue;
		const entry = readEntry(rawEntry);
		if (entry === undefined) return undefined;
		const exported = entry.alias ?? entry.imported;
		if (!isValidName(entry.imported) || !isValidName(exported)) {
			return undefined;
		}
		entries.push({
			exported,
			imported: entry.imported,
			spec,
			isTyped: entry.isTyped,
		});
	}
	return entries;
}

/** Index of the quote that ends a clause, or undefined. */
function findClauseQuote(tokens: Token[], start: number): number | undefined {
	for (let index = start; index < tokens.length; index += 1) {
		const token = tokens.at(index);
		if (token?.kind === "quote") return index;
		if (token?.kind === "template" || isPunct(token, ";")) return undefined;
	}
	return undefined;
}

function tokensText(tokens: Token[]): string {
	return tokens.map((token) => token.text).join(" ");
}

function findCloseBrace(tokens: Token[], start: number): number {
	let index = start;
	while (index < tokens.length && !isPunct(tokens.at(index), "}")) {
		index += 1;
	}
	return index;
}

/** An import statement starting at `index`, with the index after it. */
function readImport(
	tokens: Token[],
	index: number
): { statement: ModuleStatement; next: number } | undefined {
	if (!isWord(tokens.at(index), "import") || !hasGapAfter(tokens, index)) {
		return undefined;
	}
	const isTypeOnly = isTypeKeyword(tokens, index + 1);
	const clauseStart = isTypeOnly ? index + 2 : index + 1;
	const quoteIndex = findClauseQuote(tokens, clauseStart);
	if (quoteIndex === undefined || quoteIndex - 1 < clauseStart) {
		return undefined;
	}
	const fromIndex = quoteIndex - 1;
	if (!isWord(tokens.at(fromIndex), "from")) return undefined;
	const clause = parseImportClause(
		tokensText(tokens.slice(clauseStart, fromIndex))
	);
	return {
		statement: {
			spec: tokens.at(quoteIndex)?.text ?? "",
			precise: !isTypeOnly && clause.precise,
			names: clause.names,
		},
		next: quoteIndex + 1,
	};
}

type Reexport = {
	spec: string;
	/** Undefined when the braces hold a string or template: unreadable. */
	body: string | undefined;
	isTypeOnly: boolean;
	next: number;
};

/** An `export { … } from` statement starting at `index`. */
function readReexport(tokens: Token[], index: number): Reexport | undefined {
	if (!isWord(tokens.at(index), "export") || !hasGapAfter(tokens, index)) {
		return undefined;
	}
	const isTypeOnly = isTypeKeyword(tokens, index + 1);
	const braceIndex = isTypeOnly ? index + 2 : index + 1;
	if (!isPunct(tokens.at(braceIndex), "{")) return undefined;
	const closeIndex = findCloseBrace(tokens, braceIndex + 1);
	const fromIndex = closeIndex + 1;
	const quote = tokens.at(fromIndex + 1);
	if (!isWord(tokens.at(fromIndex), "from") || quote?.kind !== "quote") {
		return undefined;
	}
	const bodyTokens = tokens.slice(braceIndex + 1, closeIndex);
	const hasLiteral = bodyTokens.some(
		(token) => token.kind === "quote" || token.kind === "template"
	);
	return {
		spec: quote.text,
		body: hasLiteral ? undefined : tokensText(bodyTokens),
		isTypeOnly,
		next: fromIndex + 2,
	};
}

type Collected = {
	statements: ModuleStatement[];
	reexports: ReexportEntry[];
	importCount: number;
	exportCount: number;
	hasUnreadableReexport: boolean;
	hasOtherCode: boolean;
};

function addReexport(collected: Collected, reexport: Reexport): void {
	const entries =
		reexport.body === undefined
			? undefined
			: parseReexportBraces(reexport.body, reexport.spec);
	if (entries === undefined) {
		collected.hasUnreadableReexport = true;
		return;
	}
	// Type-only entries do not reach runtime, so they are left out of the
	// names. An import of such a name keeps the edge to the whole barrel.
	const valueEntries = reexport.isTypeOnly
		? []
		: entries.filter((entry) => !entry.isTyped);
	collected.reexports.push(
		...valueEntries.map((entry) => ({
			exported: entry.exported,
			imported: entry.imported,
			spec: entry.spec,
		}))
	);
	collected.statements.push({
		spec: reexport.spec,
		precise: valueEntries.length > 0,
		names: valueEntries.map((entry) => entry.imported),
	});
}

function collectStatements(tokens: Token[]): Collected {
	const collected: Collected = {
		statements: [],
		reexports: [],
		importCount: 0,
		exportCount: 0,
		hasUnreadableReexport: false,
		hasOtherCode: false,
	};
	let index = 0;
	while (index < tokens.length) {
		const importing = readImport(tokens, index);
		if (importing !== undefined) {
			collected.importCount += 1;
			collected.statements.push(importing.statement);
			index = importing.next;
			continue;
		}
		const reexport = readReexport(tokens, index);
		if (reexport !== undefined) {
			collected.exportCount += 1;
			index = reexport.next;
			addReexport(collected, reexport);
			continue;
		}
		if (!isPunct(tokens.at(index), ";")) collected.hasOtherCode = true;
		index += 1;
	}
	return collected;
}

/**
 * Parses the import and `export { } from` statements of one module.
 * `barrelEntries` is set only when the module is a barrel.
 */
export function parseModuleInfo(source: string): ModuleInfo {
	const collected = collectStatements(tokenize(source));
	const isBarrel =
		collected.importCount === 0 &&
		collected.exportCount > 0 &&
		!collected.hasUnreadableReexport &&
		!collected.hasOtherCode;
	return {
		statements: collected.statements,
		barrelEntries: isBarrel ? collected.reexports : undefined,
	};
}
