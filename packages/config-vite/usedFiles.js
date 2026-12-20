import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import { parseAst } from "vite";

/**
 * Lists the repository files that each test file used, for `check:affected`.
 *
 * In a test run with `JOS_USED_FILES_DIR` set, every function of a repository
 * source file (not in node_modules) starts with a marker. The first call in a
 * test file reports the file to that test's list. Each test file imports a
 * virtual module first: it starts the list, and after the file's tests writes
 * it into that directory. Without the variable no code is changed.
 */

const USED_FILES_VARIABLE = "JOS_USED_FILES_DIR";
/** Written when a file of the run could not be transformed. Its files then record passes with no list. */
const PARSE_FAILURE_FILE = "parse-failure.txt";
const VIRTUAL_PREFIX = "virtual:jos-used-files/";
const RESOLVED_PREFIX = "\0jos-used-files:";
/** The module's mark, and the function marks: each keeps its own token, so one never hides the other. */
const MARK_VARIABLE = "__josSeen";
const RAN_VARIABLE = "__josRan";
/**
 * The record of the worker, kept on `process` under a registry symbol. Test
 * files run in different environments (jsdom, edge-runtime), and each has its
 * own `globalThis`, while a module cached by one file keeps the `globalThis`
 * it was evaluated in. `process` is the same object in every environment.
 */
const SHARED = 'process[Symbol.for("jos.used-files")]';
/**
 * Makes the record, once per worker. Each list is a `used` set (a module's top level or a
 * function ran) and a `ran` set (a function ran). Marks made before the first test file opens
 * (a setup file runs once per worker) go to `base`, which every file's lists start from. A mark
 * made between two files comes from work that the last file left behind, such as a scheduled
 * function. It can change no result of a file that has ended, and the next file did not cause it:
 * it is dropped.
 *
 * `loading` counts the modules whose body is running (a module adds one at its first statement and
 * takes it away at its last). A function that runs while it is above zero can compute a value that
 * later files keep (a module is evaluated once per worker), so it goes to `loadRan` for every later
 * file. The counter is never reset: a module that throws leaves it high, which marks too much.
 * `asked` holds the targets of the `import()` calls that ran, apart from `used`: the target itself
 * may carry no marker. A call that runs while a module loads runs once per worker, so its target
 * goes to `loadAsked` for every later file, like `loadRan`.
 * `current` is the token of the open file.
 */
const RECORD = `${SHARED}??={current:{},file:undefined,started:false,loading:0,base:{used:new Set(),ran:new Set(),asked:new Set()},loadRan:new Set(),loadAsked:new Set(),mark(p,fn){if(fn&&this.loading>0)this.loadRan.add(p);const sink=this.file||(this.started?undefined:this.base);if(sink===undefined)return;sink.used.add(p);if(fn)sink.ran.add(p)},ask(p){if(this.loading>0)this.loadAsked.add(p);const sink=this.file||(this.started?undefined:this.base);if(sink!==undefined)sink.asked.add(p)}}`;
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
/** CSS modules: their transform is JavaScript, and it can hold functions too. */
const STYLE_MODULE_FILE = /\.module\.(css|scss|sass|less|styl)$/;

/**
 * The marker of a module's top level. The token is an object made for each test file, so a module
 * marks at most once per file. Without a list open, nothing happens.
 */
function markExpression(path) {
	return (
		`${MARK_VARIABLE}!==${SHARED}?.current&&` +
		`(${MARK_VARIABLE}=${SHARED}?.current,` +
		`${SHARED}?.mark(${JSON.stringify(path)},false))`
	);
}

/**
 * The marker of a function (or a class field, or a static block). It runs while a module is
 * loading, whatever token is open: a load-time value outlives the file that computed it.
 */
function functionMarkExpression(path) {
	return (
		`(${RAN_VARIABLE}!==${SHARED}?.current||${SHARED}?.loading>0)&&` +
		`(${RAN_VARIABLE}=${SHARED}?.current,` +
		`${SHARED}?.mark(${JSON.stringify(path)},true))`
	);
}

function walk(node, visit) {
	if (Array.isArray(node)) {
		for (const child of node) walk(child, visit);
		return;
	}
	if (node === null || typeof node !== "object") return;
	if (typeof node.type !== "string") return;
	visit(node);
	for (const key of Object.keys(node)) {
		const value = node[key];
		if (key !== "type" && value !== null && typeof value === "object") {
			walk(value, visit);
		}
	}
}

function isDirective(statement) {
	return (
		statement.type === "ExpressionStatement" &&
		typeof statement.directive === "string"
	);
}

/** The position after the directives of a body, and whether there were any. */
function afterDirectives(statements, start) {
	let position = start;
	let found = false;
	for (const statement of statements) {
		if (!isDirective(statement)) break;
		position = statement.end;
		found = true;
	}
	return { position, found };
}

/**
 * Marks the target of an `import()` each time the call runs. The module itself is evaluated once
 * per worker, so a later test file that asks for it runs none of its code when the module was
 * loaded before and refuses the request without a function of its own (a permission gate that is
 * built at the top level does that).
 */
function markImport(node, resolveImport, add) {
	const source = node.source;
	const isPlainTemplate =
		source?.type === "TemplateLiteral" && source.expressions.length === 0;
	const specifier = isPlainTemplate
		? source.quasis[0].value.cooked
		: source?.value;
	if (typeof specifier !== "string") return;
	const target = resolveImport?.(specifier);
	if (target === undefined) return;
	add(node.start, `(${SHARED}?.ask(${JSON.stringify(target)}),`);
	add(node.end, ")");
}

function collectMarks(ast, code, { mark, resolveImport }, add) {
	const statement = `${functionMarkExpression(mark)};`;
	walk(ast, (node) => {
		switch (node.type) {
			case "FunctionDeclaration":
			case "FunctionExpression":
			case "ArrowFunctionExpression": {
				const body = node.body;
				if (body.type === "BlockStatement") {
					const after = afterDirectives(body.body, body.start + 1);
					add(
						after.position,
						after.found ? `;${statement}` : statement
					);
				} else {
					add(body.start, `(${functionMarkExpression(mark)},`);
					add(body.end, ")");
				}
				break;
			}
			case "PropertyDefinition":
				if (node.value) {
					add(node.value.start, `(${functionMarkExpression(mark)},`);
					add(node.value.end, ")");
				}
				break;
			case "ImportExpression":
				markImport(node, resolveImport, add);
				break;
			case "StaticBlock":
				add(code.indexOf("{", node.start) + 1, statement);
				break;
			default:
				break;
		}
	});
}

/** The statement position for the module: after the directives and any hashbang. */
function moduleStart(ast) {
	const after = afterDirectives(ast.body, 0);
	const first = ast.body.find(
		(statement) => statement.start >= after.position
	);
	return first === undefined ? undefined : first.start;
}

function apply(code, inserts) {
	const ordered = inserts
		.map((insert, index) => ({ ...insert, index }))
		.sort(
			(left, right) =>
				left.position - right.position || left.index - right.index
		);
	let output = "";
	let cursor = 0;
	for (const insert of ordered) {
		output += code.slice(cursor, insert.position) + insert.text;
		cursor = insert.position;
	}
	return output + code.slice(cursor);
}

/**
 * The end of a module: the declarations of its marker variables, and, when the module started the
 * loading counter, its release. No line is added inside the code.
 */
function declaration(code, releases) {
	const lastLine = code.slice(code.lastIndexOf("\n") + 1);
	const separator = lastLine.includes("//") ? "\n;" : ";";
	const release = releases ? `${SHARED}.loading--;` : "";
	return `${separator}var ${MARK_VARIABLE},${RAN_VARIABLE};${release}`;
}

/**
 * The source with its markers. Throws when the code cannot be parsed. No line
 * is added inside the code: the declaration goes on the last line.
 * @param {string} code
 * @param {{ mark?: string, announce?: string, resolveImport?: (specifier: string) => string | undefined }} options
 *   `mark` is the repository path to report; `announce` the virtual module a test file imports first;
 *   `resolveImport` gives the repository path that an `import()` of this module loads.
 * @returns {string}
 */
export function instrumentSource(code, { mark, announce, resolveImport }) {
	const ast = parseAst(code);
	const inserts = [];
	function add(position, text) {
		inserts.push({ position, text });
	}
	const start = moduleStart(ast);
	if (announce !== undefined && start !== undefined) {
		add(start, `import ${JSON.stringify(announce)};`);
	}
	if (mark === undefined) {
		return apply(code, inserts);
	}
	// A module's top level runs once per worker, for the test file that loads it first. A later
	// file reaches the module through an import that its own closure holds, or through an
	// `import()`, which marks its target on each call.
	if (start !== undefined) {
		add(start, `${RECORD};${SHARED}.loading++;${markExpression(mark)};`);
	}
	collectMarks(ast, code, { mark, resolveImport }, add);
	return apply(code, inserts) + declaration(code, start !== undefined);
}

/**
 * The virtual module that a test file imports first. It starts the file's
 * list and, when the run sets a directory, writes the list after the file's tests.
 */
function announcement(file) {
	return `import { afterAll } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

${RECORD};
const directory = process.env.${USED_FILES_VARIABLE};
const file = ${JSON.stringify(file)};
if (directory !== undefined && directory !== "") {
	const record = ${SHARED};
	const sink = {
		used: new Set(record.base.used),
		ran: new Set([...record.base.ran, ...record.loadRan]),
		asked: new Set([...record.base.asked, ...record.loadAsked]),
	};
	record.started = true;
	record.file = sink;
	record.current = {};
	afterAll(() => {
		try {
			const name = createHash("sha256").update(file).digest("hex") + ".json";
			const target = join(directory, name);
			const temporary = target + "." + randomUUID() + ".tmp";
			mkdirSync(directory, { recursive: true });
			writeFileSync(
				temporary,
				JSON.stringify({
					file,
					used: [...sink.used].sort(),
					ran: [...sink.ran].sort(),
					asked: [...sink.asked].sort(),
				})
			);
			renameSync(temporary, target);
		} catch {
			// No file: this test file then counts as one that never ran, and gets no pass.
		}
		if (record.file === sink) record.file = undefined;
	});
}
`;
}

function recordParseFailure(repositoryPath, error) {
	const directory = process.env[USED_FILES_VARIABLE];
	if (directory === undefined || directory === "") return;
	try {
		mkdirSync(directory, { recursive: true });
		const message =
			error instanceof Error
				? error.message.split("\n")[0]
				: String(error);
		writeFileSync(
			join(directory, PARSE_FAILURE_FILE),
			`${repositoryPath}: ${message}\n`
		);
	} catch {
		// Nothing to write to: the run records no lists either way.
	}
}

/**
 * An import of a file's text or address (`?raw`, `?url`): its module holds a string, not the code.
 * Some tests read every source file this way, other test files included.
 */
const TEXT_QUERY = /(?:^|&)(?:raw|url|inline)(?:[&=]|$)/;

/** The repository path of a module to mark: source or a CSS module, not installed and not virtual. */
function markedPathOf(root, id) {
	const [file, query = ""] = id.split("?");
	const isMarked =
		!TEXT_QUERY.test(query) &&
		(SOURCE_FILE.test(file) || STYLE_MODULE_FILE.test(file)) &&
		file.startsWith(`${root}/`) &&
		!file.includes("/node_modules/");
	return isMarked ? relative(root, file).split(sep).join("/") : undefined;
}

const IMPORT_ENDINGS = [
	"",
	".ts",
	".tsx",
	".mts",
	".js",
	".jsx",
	"/index.ts",
	"/index.tsx",
];

function isFile(path) {
	return statSync(path, { throwIfNoEntry: false })?.isFile() === true;
}

/** The repository path that an `import()` in `file` loads. Undefined for an installed package or a text. */
function importedPathOf(roots, file, specifier) {
	const [bare, query = ""] = specifier.split("?");
	if (TEXT_QUERY.test(query) || !/^[./]/.test(bare)) return undefined;
	const isAbsolute = bare.startsWith(`${roots.repository}/`);
	const inPackage = bare.startsWith("/")
		? join(roots.package, bare)
		: join(dirname(file), bare);
	const base = isAbsolute ? bare : inPackage;
	const found = IMPORT_ENDINGS.map((ending) => base + ending).find((path) =>
		isFile(path)
	);
	return found === undefined
		? undefined
		: markedPathOf(roots.repository, found);
}

/** Changes with every edit of this file, and so with every change of what it puts out. */
const PLUGIN_DIGEST = createHash("sha256")
	.update(readFileSync(new URL(import.meta.url)))
	.digest("hex");

/**
 * The Vite plugin. It changes the files of a test run that has `JOS_USED_FILES_DIR`
 * set, and of no other run.
 *
 * Vitest keeps transformed files on disk between runs. Their key knows neither the
 * variable nor this plugin's code, so the plugin adds both: a marked file is never
 * taken for an unmarked one, nor for one that an older version of the plugin marked.
 * @param {{ repositoryRoot: string }} options
 */
export function usedFilesPlugin({ repositoryRoot }) {
	const root = repositoryRoot.replace(/[\\/]+$/, "");
	let active = false;
	let hasCacheKey = false;
	let packageRoot = root;
	return {
		name: "jos-used-files",
		enforce: "post",
		configResolved(config) {
			packageRoot = config.root ?? root;
			active =
				config.mode === "test" &&
				(process.env[USED_FILES_VARIABLE] ?? "") !== "";
		},
		configureVitest({ defineCacheKeyGenerator }) {
			defineCacheKeyGenerator(() =>
				active ? `jos-used-files:${PLUGIN_DIGEST}` : undefined
			);
			hasCacheKey = true;
		},
		resolveId(id) {
			return active && id.startsWith(VIRTUAL_PREFIX)
				? RESOLVED_PREFIX + id.slice(VIRTUAL_PREFIX.length)
				: null;
		},
		load(id) {
			if (!active || !id.startsWith(RESOLVED_PREFIX)) return null;
			return announcement(id.slice(RESOLVED_PREFIX.length));
		},
		transform(code, id) {
			if (!active) return null;
			if (!hasCacheKey) {
				// Without its part in the key, a later run could take this output for unmarked code.
				recordParseFailure(id, new Error("no cache key was set"));
				return null;
			}
			const repositoryPath = markedPathOf(root, id);
			if (repositoryPath === undefined) return null;
			const isTest = TEST_FILE.test(repositoryPath);
			try {
				return {
					code: instrumentSource(code, {
						mark: repositoryPath,
						announce: isTest
							? VIRTUAL_PREFIX + repositoryPath
							: undefined,
						resolveImport: (specifier) =>
							importedPathOf(
								{ repository: root, package: packageRoot },
								id.split("?")[0],
								specifier
							),
					}),
				};
			} catch (error) {
				// A style whose transform is not JavaScript keeps its own text.
				if (!STYLE_MODULE_FILE.test(repositoryPath)) {
					recordParseFailure(repositoryPath, error);
				}
				return null;
			}
		},
	};
}
