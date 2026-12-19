/**
 * Reverse import-graph builder for affected test selection.
 * Traces JS/TS static imports, dynamic imports, CommonJS requires, Vitest
 * mocks, Vite `import.meta.glob` patterns, and CSS/SCSS imports.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { Result } from "neverthrow";

import type { WorkspacePackage } from "./workspaces.ts";

export const CODE_EXTENSIONS = new Set([
	".ts",
	".tsx",
	".mts",
	".cts",
	".js",
	".jsx",
	".mjs",
	".cjs",
]);
export const STYLE_EXTENSIONS = new Set([".css", ".scss"]);
const IGNORED_DIRS = new Set([
	".git",
	".turbo",
	".turbo-test",
	".vite",
	"coverage",
	"dist",
	"node_modules",
	"target",
]);
const EXTENSION_CANDIDATES = [
	".ts",
	".tsx",
	".mts",
	".cts",
	".js",
	".jsx",
	".mjs",
	".cjs",
	".json",
	".css",
	".scss",
];

type ExtractedDependencies = {
	specifiers: string[];
	globs: string[];
};

type GraphContext = {
	repositoryRoot: string;
	workspaces: WorkspacePackage[];
	existingFiles: Set<string>;
	reverseDeps: Map<string, Set<string>>;
};

function loaderForExtension(
	extension: string
): "ts" | "tsx" | "js" | "jsx" | undefined {
	if (extension === ".ts" || extension === ".mts" || extension === ".cts") {
		return "ts";
	}
	if (extension === ".tsx") return "tsx";
	if (extension === ".js" || extension === ".mjs" || extension === ".cjs") {
		return "js";
	}
	if (extension === ".jsx") return "jsx";
	return undefined;
}

function collectMatches(
	source: string,
	pattern: RegExp,
	excludedPrefix?: string
): string[] {
	const results: string[] = [];
	for (const match of source.matchAll(pattern)) {
		const value = match[1];
		if (excludedPrefix === undefined || !value.startsWith(excludedPrefix)) {
			results.push(value);
		}
	}
	return results;
}

function scanScriptSpecifiers(
	source: string,
	loader: "ts" | "tsx" | "js" | "jsx"
): string[] {
	const specifiers: string[] = [];
	const transpiler = new Bun.Transpiler({ loader });
	const scanned = Result.fromThrowable(() =>
		transpiler.scanImports(source)
	)();
	if (scanned.isOk()) {
		for (const entry of scanned.value) specifiers.push(entry.path);
	} else {
		specifiers.push(
			...collectMatches(
				source,
				/\b(?:from|import|require)\(?["']([^"']+)["']/g
			)
		);
	}
	specifiers.push(
		...collectMatches(
			source,
			/\bvi\.(?:mock|doMock|importActual|importMock)\(["']([^"']+)["']/g
		)
	);
	return specifiers;
}

function scanViteGlobs(source: string): string[] {
	const globs: string[] = [];
	const marker = "import.meta.glob";
	let searchIndex = source.indexOf(marker);
	while (searchIndex !== -1) {
		const openParen = source.indexOf("(", searchIndex + marker.length);
		if (openParen === -1) break;
		const closeParen = source.indexOf(")", openParen + 1);
		if (closeParen === -1) break;
		const rawArgument = source.slice(openParen + 1, closeParen);
		const firstComma = rawArgument.indexOf(",");
		const targetSlice =
			rawArgument.trimStart().startsWith("[") || firstComma === -1
				? rawArgument
				: rawArgument.slice(0, firstComma);
		for (const pattern of collectMatches(
			targetSlice,
			/["']([^"']+)["']/g,
			"!"
		)) {
			globs.push(pattern);
		}
		searchIndex = source.indexOf(marker, closeParen + 1);
	}
	return globs;
}

export function extractDependencies(
	source: string,
	extension: string
): ExtractedDependencies {
	if (STYLE_EXTENSIONS.has(extension)) {
		return {
			specifiers: collectMatches(
				source,
				/@(?:use|forward|import)\s+["']([^"']+)["']/g,
				"sass:"
			),
			globs: [],
		};
	}
	const loader = loaderForExtension(extension);
	if (loader === undefined) return { specifiers: [], globs: [] };
	return {
		specifiers: scanScriptSpecifiers(source, loader),
		globs: scanViteGlobs(source),
	};
}

function walkFiles(
	rootDirectory: string,
	relativePrefix: string,
	out: string[]
): void {
	const fullDirectory =
		relativePrefix === ""
			? rootDirectory
			: path.join(rootDirectory, relativePrefix);
	if (!existsSync(fullDirectory)) return;
	const entries = readdirSync(fullDirectory, { withFileTypes: true });
	for (const entry of entries) {
		if (IGNORED_DIRS.has(entry.name)) continue;
		const relativePath =
			relativePrefix === ""
				? entry.name
				: `${relativePrefix}/${entry.name}`;
		if (entry.isDirectory()) walkFiles(rootDirectory, relativePath, out);
		else if (entry.isFile()) out.push(relativePath);
	}
}

function resolveStyleCandidate(
	clean: string,
	existingFiles: Set<string>
): string | undefined {
	const directory = path.posix.dirname(clean);
	const base = path.posix.basename(clean);
	const candidates = [
		`${clean}.scss`,
		`${clean}.css`,
		path.posix.join(directory, `_${base}.scss`),
		path.posix.join(directory, `_${base}`),
		`${clean}/index.scss`,
		`${clean}/_index.scss`,
	];
	for (const attempt of candidates) {
		const normalized = path.posix.normalize(attempt);
		if (existingFiles.has(normalized)) return normalized;
	}
	return undefined;
}

function resolveScriptCandidate(
	clean: string,
	existingFiles: Set<string>
): string | undefined {
	const jsToTs = clean
		.replace(/\.js$/, ".ts")
		.replace(/\.jsx$/, ".tsx")
		.replace(/\.mjs$/, ".mts")
		.replace(/\.cjs$/, ".cts");
	if (jsToTs !== clean && existingFiles.has(jsToTs)) return jsToTs;
	if (clean.endsWith(".js")) {
		const tsxCandidate = clean.replace(/\.js$/, ".tsx");
		if (existingFiles.has(tsxCandidate)) return tsxCandidate;
	}
	for (const extension of EXTENSION_CANDIDATES) {
		if (existingFiles.has(`${clean}${extension}`)) {
			return `${clean}${extension}`;
		}
	}
	for (const extension of EXTENSION_CANDIDATES) {
		if (existingFiles.has(`${clean}/index${extension}`)) {
			return `${clean}/index${extension}`;
		}
	}
	return undefined;
}

function resolveCandidateFile(
	candidate: string,
	existingFiles: Set<string>,
	isStyle: boolean
): string | undefined {
	const clean = path.posix.normalize(candidate).replace(/^\.\//, "");
	if (existingFiles.has(clean)) return clean;
	return isStyle
		? resolveStyleCandidate(clean, existingFiles)
		: resolveScriptCandidate(clean, existingFiles);
}

function resolveWorkspaceSpecifier(
	specifier: string,
	ws: WorkspacePackage,
	existingFiles: Set<string>,
	isStyle: boolean
): string | undefined {
	const direct = ws.exportsMap.get(specifier);
	if (direct !== undefined) {
		return resolveCandidateFile(direct, existingFiles, isStyle);
	}
	for (const wildcard of ws.wildcardExports) {
		if (!specifier.startsWith(wildcard.prefix)) continue;
		const rest = specifier.slice(wildcard.prefix.length);
		const found = resolveCandidateFile(
			`${wildcard.targetPrefix}${rest}`,
			existingFiles,
			isStyle
		);
		if (found !== undefined) return found;
	}
	if (specifier.startsWith(`${ws.name}/`)) {
		return resolveCandidateFile(
			`${ws.dir}/${specifier.slice(ws.name.length + 1)}`,
			existingFiles,
			isStyle
		);
	}
	return undefined;
}

function resolveSpecifier(
	fromFile: string,
	rawSpecifier: string,
	workspaces: WorkspacePackage[],
	existingFiles: Set<string>
): string | undefined {
	const specifier = rawSpecifier.split("?")[0]?.split("#")[0] ?? rawSpecifier;
	if (specifier === "") return undefined;
	const isStyle = STYLE_EXTENSIONS.has(path.posix.extname(fromFile));
	if (specifier.startsWith(".")) {
		const joined = path.posix.normalize(
			path.posix.join(path.posix.dirname(fromFile), specifier)
		);
		return resolveCandidateFile(joined, existingFiles, isStyle);
	}
	for (const ws of workspaces) {
		const found = resolveWorkspaceSpecifier(
			specifier,
			ws,
			existingFiles,
			isStyle
		);
		if (found !== undefined) return found;
	}
	return undefined;
}

function addReverseEdge(
	reverseDeps: Map<string, Set<string>>,
	dependency: string,
	importer: string
): void {
	let importers = reverseDeps.get(dependency);
	if (importers === undefined) {
		importers = new Set();
		reverseDeps.set(dependency, importers);
	}
	importers.add(importer);
}

function indexGlobMatches(input: {
	context: GraphContext;
	file: string;
	packageDirectory: string;
	globs: string[];
	packageFiles: string[];
}): void {
	const { context, file, packageDirectory, globs, packageFiles } = input;
	for (const rawPattern of globs) {
		const normalized = rawPattern.startsWith("/")
			? path.posix.normalize(`${packageDirectory}${rawPattern}`)
			: path.posix.normalize(
					path.posix.join(path.posix.dirname(file), rawPattern)
				);
		const glob = new Bun.Glob(normalized);
		for (const candidate of packageFiles) {
			if (candidate !== file && glob.match(candidate)) {
				addReverseEdge(context.reverseDeps, candidate, file);
			}
		}
	}
}

function indexFileDependencies(
	context: GraphContext,
	ws: WorkspacePackage,
	file: string,
	packageFiles: string[]
): void {
	const extension = path.posix.extname(file);
	if (!CODE_EXTENSIONS.has(extension) && !STYLE_EXTENSIONS.has(extension))
		return;

	const source = readFileSync(
		path.join(context.repositoryRoot, file),
		"utf8"
	);
	const { specifiers, globs } = extractDependencies(source, extension);
	for (const spec of specifiers) {
		const target = resolveSpecifier(
			file,
			spec,
			context.workspaces,
			context.existingFiles
		);
		if (target !== undefined && target !== file) {
			addReverseEdge(context.reverseDeps, target, file);
		}
	}
	if (globs.length > 0) {
		indexGlobMatches({
			context,
			file,
			packageDirectory: ws.dir,
			globs,
			packageFiles,
		});
	}
}

export function buildReverseGraph(
	repositoryRoot: string,
	workspaces: WorkspacePackage[]
): Map<string, Set<string>> {
	const existingFiles = new Set<string>();
	const packageFilesMap = new Map<string, string[]>();

	for (const ws of workspaces) {
		const packageFiles: string[] = [];
		walkFiles(repositoryRoot, ws.dir, packageFiles);
		packageFilesMap.set(ws.dir, packageFiles);
		for (const file of packageFiles) existingFiles.add(file);
	}

	const context: GraphContext = {
		repositoryRoot,
		workspaces,
		existingFiles,
		reverseDeps: new Map<string, Set<string>>(),
	};
	for (const ws of workspaces) {
		const packageFiles = packageFilesMap.get(ws.dir) ?? [];
		for (const file of packageFiles) {
			indexFileDependencies(context, ws, file, packageFiles);
		}
	}
	return context.reverseDeps;
}
