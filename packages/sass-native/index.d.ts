/** The part of the Dart Sass modern API this repository uses. */
export type Syntax = "scss" | "indented" | "css";
export type OutputStyle = "expanded" | "compressed";

export type CanonicalizeContext = {
	fromImport: boolean;
	containingUrl: URL | null;
};
export type Importer = {
	canonicalize(
		url: string,
		context: CanonicalizeContext
	): URL | null | Promise<URL | null>;
	load(canonicalUrl: URL):
		| { contents: string; syntax: Syntax; sourceMapUrl?: URL }
		| null
		| Promise<{
				contents: string;
				syntax: Syntax;
				sourceMapUrl?: URL;
		  } | null>;
};

export type Options = {
	style?: OutputStyle;
	syntax?: Syntax;
	url?: URL;
	loadPaths?: string[];
	sourceMap?: boolean;
	importers?: Importer[];
};

export type CompileResult = {
	css: string;
	loadedUrls: URL[];
	sourceMap?: unknown;
};

export function compile(path: string, options?: Options): CompileResult;
export function compileString(source: string, options?: Options): CompileResult;
export function compileAsync(
	path: string,
	options?: Options
): Promise<CompileResult>;
export function compileStringAsync(
	source: string,
	options?: Options
): Promise<CompileResult>;
export function initAsyncCompiler(): Promise<{
	compileAsync: typeof compileAsync;
	compileStringAsync: typeof compileStringAsync;
	dispose(): Promise<void>;
}>;
export const info: string;
