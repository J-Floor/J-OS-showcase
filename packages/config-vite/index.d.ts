import type { Plugin } from "vite";
import type { Options } from "vite-plugin-solid";

export function solidPlugin(mode: string, options?: Partial<Options>): Plugin[];

export const solidTestInline: RegExp[];

export function codeHealthCoverage(options: {
	include: string[];
	exclude?: string[];
}): {
	provider: "v8";
	enabled: boolean;
	reporter: string[];
	include: string[];
	exclude: string[];
};

export function sharedWorkerProjects(options: {
	root: string;
	directories: string[];
}): {
	extends: true;
	test: {
		name: string;
		isolate: boolean;
		include?: string[];
		exclude?: string[];
	};
}[];

export function usedFilesPlugin(options: { repositoryRoot: string }): Plugin;
