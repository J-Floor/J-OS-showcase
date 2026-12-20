/**
 * What one source file shows about state outside the graph. A hazard makes the
 * test that reaches it unhashable. The environment it reads and its fetch calls
 * go into the hash. Code checks read Bun's own parse of the file (comments and
 * types gone); the import and environment checks also read the raw text.
 */
import path from "node:path";

import { Result } from "neverthrow";

/** A relative string literal: an import, a setup file or an alias. */
export const RELATIVE_SPECIFIER = /(["'`])(\.{1,2}\/[^"'`\n]+?)\1/g;
/** Any string literal: a config names its setup files this way, with or without a leading `./`. */
export const LITERAL_SPECIFIER = /(["'`])([^"'`\n]+?)\1/g;

export type Scan = {
	hazards: string[];
	environmentNames: string[];
	hasFetchCall: boolean;
	hasFetchStub: boolean;
	/** A socket is opened: a WebSocket, EventSource or XMLHttpRequest made, or sendBeacon called. */
	hasSocketOpen: boolean;
	/** A closure file replaces the socket classes with a stand-in that fails. */
	hasSocketStub: boolean;
	/** Specifiers with `?raw` or `?url`: their files are inputs, resolved by the reader. */
	rawSpecifiers: string[];
	/**
	 * The literal patterns of every `import.meta.glob` in the file, when one of them is not
	 * handed to convex-test. Their matches are inputs, listed and hashed by the reader.
	 */
	globPatterns: string[];
};

const NODE_IO_MODULES = new Set([
	"fs",
	"fs/promises",
	"child_process",
	"net",
	"http",
	"https",
	"http2",
	"dns",
	"tls",
	"dgram",
	"os",
	"worker_threads",
	"cluster",
	"readline",
	"bun:sqlite",
	"sqlite",
	"process",
]);
/** Names of Bun's `bun` module that read or write files, or run processes. */
const BUN_IO_NAMES = new Set([
	"$",
	"file",
	"write",
	"Glob",
	"spawn",
	"spawnSync",
	"which",
	"serve",
	"listen",
	"connect",
	"sql",
	"env",
]);
/** An import statement of the `bun` module (or one of its `bun:` modules): its clause before `from`, bounded. */
const BUN_IMPORT = /\bimport\b([^;'"]{0,200}?)\bfrom\s*["']bun(?::\w+)?["']/g;
const BUN_DYNAMIC_IMPORT = /\b(?:import|require)\(\s*["']bun(?::\w+)?["']\s*\)/;
const MODULE_REFERENCE =
	/\b(?:from|import|require|mock\w*)\b[^\w"'\n]{0,4}["']([^"'\n]+)["']/g;
const IMPORT_CLAUSE = /\{([^}\n]{0,300})\} from ["']([^"'\n]{0,300})["']/g;
const BUN_IO =
	/\bBun\.(?:file|spawn|spawnSync|Glob|write|serve|connect|listen|which|sql)\b|\bBun\.\$/;
const RAW_SPECIFIER = /(["'`])([^"'`\n]+?\?(?:raw|url)(?:&[^"'`\n]*)?)\1/g;
const WHOLE_ENVIRONMENT = "reads the whole environment";
const WHOLE_ENVIRONMENT_READ =
	/\b(?:process\??\.env|import\.meta\.env|Bun\.env)(?!\??\.[A-Za-z_]\w*)(?!\[\s*["'][A-Za-z_]\w*["']\s*\])/;
const ENVIRONMENT_READ =
	/\b(?:process\??\.env|import\.meta\.env|Bun\.env)(?:\??\.([A-Za-z_]\w*)|\[\s*["']([A-Za-z_]\w*)["']\s*\])/g;
const CREATE_REQUIRE = /\bcreateRequire\s*\(/;
const SASS_COMPILE = /\bsass\.compile\w*\s*\(/;
/** A file that imports the `sass` module, from an import or a require. */
const IMPORTS_SASS = /(?:\bfrom\s*|\brequire\(\s*)["']sass["']/;
/** A name Sass compiles a file with: `compile`, `compileString`, `compileAsync`, and their aliases. */
const SASS_COMPILE_NAME = /\bcompile\w*\b/;
const CWD_READ = /\bprocess\.cwd\(/;
const SOCKET_OPEN =
	/\bnew\s+(?:WebSocket|EventSource|XMLHttpRequest)\b\s*\(|\bsendBeacon\(/;
const SOCKET_STUB =
	/\bglobalThis\.(?:WebSocket|EventSource|XMLHttpRequest)\s*=|\bstubGlobal\(\s*["'](?:WebSocket|EventSource|XMLHttpRequest)["']/;
const FETCH_CALL = /(?<![\w$.])fetch\(|\b(?:globalThis|window)\.fetch\(/;
const FETCH_STUB =
	/\bstubGlobal\(\s*["']fetch["']|\bglobalThis\.fetch\s*=|\bspyOn\(\s*globalThis\s*,\s*["']fetch["']/;
const GLOB_CALL = /\bimport\.meta\.glob\b/g;
/** The first argument of a glob: one pattern, or an array of them. */
const GLOB_ARGUMENT =
	/\bimport\.meta\.glob\b(?:<[^(\n]*>)?\(\s*(\[[^\]]*\]|["'][^"'\n]+["'])/g;
const STRING_LITERAL = /(["'])([^"'\n]+)\1/g;
const CONVEX_TEST_GLOB =
	/convexTest\(\s*\w+\s*,\s*(?:import\.meta\.glob\b|(\w+)\s*[,)])/g;
/** A name and its initializer (up to the statement's end): the name may then be handed to convex-test. */
const DECLARATION =
	/\b(?:const|let|var)\s+([A-Za-z_]\w*)\s*=\s*((?:(?!\b(?:const|let|var)\s)[^;]){0,2000})/g;
const GENERATED_SERVER = /_generated\/server\.[cm]?[jt]s$/;
/** The generated Convex server only aliases process.env. Reading the alias is what counts. */
const GENERATED_ENV_ALIAS = /^export const env = process\.env;$/m;

function importsNodeIo(reads: string): boolean {
	return [...reads.matchAll(MODULE_REFERENCE)].some((match) =>
		NODE_IO_MODULES.has((match.at(1) ?? "").replace(/^node:/, ""))
	);
}

/** A named import of a Bun file or process function, a namespace or default import, or a dynamic import of `bun`. */
function importsBunIo(code: string): boolean {
	if (BUN_DYNAMIC_IMPORT.test(code)) return true;
	return [...code.matchAll(BUN_IMPORT)].some((match) => {
		const clause = (match.at(1) ?? "").trim();
		const isNamedList = clause.startsWith("{") && clause.endsWith("}");
		if (!isNamedList) return true;
		return clause
			.slice(1, -1)
			.split(",")
			.map((name) => name.trim().split(/\s+/)[0] ?? "")
			.some((name) => BUN_IO_NAMES.has(name));
	});
}

function importsGeneratedEnvironment(source: string): boolean {
	return [...source.matchAll(IMPORT_CLAUSE)].some((match) => {
		const names = (match.at(1) ?? "").split(",").map((name) => name.trim());
		const isFromServer = (match.at(2) ?? "").endsWith("_generated/server");
		return isFromServer && names.some((name) => /^env(\s|$)/.test(name));
	});
}

/** The literal patterns of one glob argument. A null stands for a pattern that is not a literal. */
function patternsOf(argument: string): (string | null)[] {
	if (!argument.startsWith("[")) return [argument.slice(1, -1)];
	const inner = argument.slice(1, -1);
	const literals = [...inner.matchAll(STRING_LITERAL)].map((match) =>
		String(match.at(2))
	);
	const rest = inner.replaceAll(STRING_LITERAL, "").replaceAll(/[\s,]/g, "");
	return rest === "" ? literals : [null];
}

/**
 * The patterns of the file's globs, when one of them is not handed to convex-test:
 * every pattern of the file, with null for one that is not a literal. Undefined
 * when every glob is handed to convex-test, or the file has none.
 */
function unhandedGlobs(code: string): (string | null)[] | undefined {
	const calls = [...code.matchAll(GLOB_CALL)].length;
	if (calls === 0) return undefined;
	const handed = [...code.matchAll(CONVEX_TEST_GLOB)];
	const inline = handed.filter((match) => match.at(1) === undefined).length;
	const handedNames = new Set(
		handed.map((match) => match.at(1)).filter((name) => name !== undefined)
	);
	// Every glob call in the initializer of a handed name counts, however many there are.
	const assigned = [...code.matchAll(DECLARATION)]
		.filter((match) => handedNames.has(match.at(1) ?? ""))
		.reduce(
			(total, match) =>
				total + [...String(match.at(2)).matchAll(GLOB_CALL)].length,
			0
		);
	if (calls <= inline + assigned) return undefined;
	const firstArguments = [...code.matchAll(GLOB_ARGUMENT)].map((match) =>
		String(match.at(1))
	);
	const patterns = firstArguments.flatMap((argument) => patternsOf(argument));
	const unmatched = calls - firstArguments.length;
	return [...patterns, ...Array.from({ length: unmatched }, () => null)];
}

type Check = {
	reason: string;
	/** `reads` has the generated alias removed; `code` also has comments removed. */
	fails: (reads: string, code: string, source: string) => boolean;
};

const READS_FILES_BY_IMPORT =
	"imports a module that reads files, runs processes or opens sockets";
const READS_FILES_WITH_BUN = "reads files or runs processes with Bun";
const IMPORTS_BUN_IO =
	"imports a Bun module that reads files or runs processes";
const READS_WORKING_DIRECTORY = "reads the working directory";
const COMPILES_SASS = "compiles Sass, which reads the files it imports";
const CREATES_REQUIRE = "creates a require function, which loads any module";

/** The hazards of a test that reads repository files or runs processes by itself. */
const FILE_READING_HAZARDS: ReadonlySet<string> = new Set([
	READS_FILES_BY_IMPORT,
	READS_FILES_WITH_BUN,
	IMPORTS_BUN_IO,
	READS_WORKING_DIRECTORY,
	COMPILES_SASS,
	CREATES_REQUIRE,
]);

/** True when the file itself reads files, runs processes or loads modules by name: its inputs are not in the graph. */
export function readsFiles(scan: Scan): boolean {
	return scan.hazards.some((hazard) => FILE_READING_HAZARDS.has(hazard));
}

/** The start of a dynamic import, and one whose whole argument is a plain literal. */
const DYNAMIC_IMPORT = /\bimport\(/g;
const LITERAL_IMPORT = /\bimport\(\s*(?:"[^"\n]*"|'[^'\n]*'|`[^`$]*`)\s*[,)]/g;

function importsComputedPath(code: string): boolean {
	const all = [...code.matchAll(DYNAMIC_IMPORT)].length;
	return all !== [...code.matchAll(LITERAL_IMPORT)].length;
}

const CHECKS: Check[] = [
	{
		reason: "imports a path that is put together",
		fails: (_reads, code) => importsComputedPath(code),
	},
	{
		reason: READS_FILES_BY_IMPORT,
		fails: (reads) => importsNodeIo(reads),
	},
	{
		reason: READS_FILES_WITH_BUN,
		fails: (reads) => BUN_IO.test(reads),
	},
	{
		reason: IMPORTS_BUN_IO,
		fails: (_reads, code) => importsBunIo(code),
	},
	{
		reason: WHOLE_ENVIRONMENT,
		fails: (_reads, code) => WHOLE_ENVIRONMENT_READ.test(code),
	},
	{
		reason: READS_WORKING_DIRECTORY,
		fails: (reads) => CWD_READ.test(reads),
	},
	{
		reason: "imports the whole environment from _generated/server",
		fails: (_reads, _code, source) => importsGeneratedEnvironment(source),
	},
	{
		reason: CREATES_REQUIRE,
		fails: (reads) => CREATE_REQUIRE.test(reads),
	},
	{
		reason: COMPILES_SASS,
		fails: (reads, code) =>
			SASS_COMPILE.test(reads) ||
			(IMPORTS_SASS.test(reads) && SASS_COMPILE_NAME.test(code)),
	},
];

/** A word a code check looks for. A file whose text has none of them is not parsed: its code holds no check. */
export const CODE_WORDS =
	/Bun|bun|process|env|glob|raw|url|WebSocket|EventSource|XMLHttpRequest|sendBeacon|sass|import\s*\(/;

const LOADERS: Record<string, "ts" | "tsx" | "js" | "jsx"> = {
	".ts": "ts",
	".mts": "ts",
	".cts": "ts",
	".tsx": "tsx",
	".js": "js",
	".mjs": "js",
	".cjs": "js",
	".jsx": "jsx",
};
/**
 * `process.env.NODE_ENV` is kept as written. Bun would replace it with the value of
 * the scanning process, and then drop a branch that the tests run the other way.
 */
const TRANSPILER_OPTIONS = {
	define: { "process.env.NODE_ENV": "process.env.NODE_ENV" },
};
const transpilers = new Map<string, Bun.Transpiler>();

function transpilerFor(loader: string): Bun.Transpiler {
	const known = transpilers.get(loader);
	if (known !== undefined) return known;
	const created = new Bun.Transpiler({
		loader,
		...TRANSPILER_OPTIONS,
	} as Bun.TranspilerOptions);
	transpilers.set(loader, created);
	return created;
}

/**
 * The code that runs, as Bun's parser prints it: comments and types gone, every
 * literal and template kept. A declaration file never runs. A file that the parser
 * rejects is reported as `failed`.
 */
function parseCode(
	source: string,
	file: string
): { code: string; failed: boolean } {
	if (file.endsWith(".d.ts") || !CODE_WORDS.test(source)) {
		return { code: "", failed: false };
	}
	const code = codeOf(source, file);
	return { code: code ?? "", failed: code === undefined };
}

/** The code of a source file without comments and types, or undefined when the parser rejects it. */
export function codeOf(source: string, file: string): string | undefined {
	const loader = LOADERS[path.posix.extname(file)] ?? "tsx";
	return Result.fromThrowable(() =>
		transpilerFor(loader).transformSync(source)
	)().unwrapOr(undefined);
}

export function scanSource(source: string, file: string): Scan {
	const reads = GENERATED_SERVER.test(file)
		? source.replace(GENERATED_ENV_ALIAS, "")
		: source;
	const parsed = parseCode(reads, file);
	const code = parsed.code;
	const hazards = CHECKS.filter((check) =>
		check.fails(reads, code, source)
	).map((check) => check.reason);
	if (parsed.failed) {
		hazards.push("code that Bun's parser cannot read");
	}
	const unhanded = unhandedGlobs(code);
	if (unhanded?.includes(null)) {
		hazards.push("import.meta.glob with a pattern that is not a literal");
	}
	const globPatterns = (unhanded ?? []).filter(
		(pattern): pattern is string => pattern !== null
	);
	const environmentNames = new Set<string>();
	// The parsed code as well: a cast or an assertion hides the name in the text.
	for (const text of [source, code]) {
		for (const match of text.matchAll(ENVIRONMENT_READ)) {
			const name = match.at(1) ?? match.at(2);
			if (name !== undefined) environmentNames.add(name);
		}
	}
	return {
		hazards,
		environmentNames: [...environmentNames],
		hasFetchCall: FETCH_CALL.test(source),
		hasFetchStub: FETCH_STUB.test(source),
		hasSocketOpen: SOCKET_OPEN.test(code),
		hasSocketStub: SOCKET_STUB.test(source),
		rawSpecifiers: [...code.matchAll(RAW_SPECIFIER)].map((match) =>
			String(match.at(2))
		),
		globPatterns,
	};
}
