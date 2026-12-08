import type { Plugin } from "vite";
import type { Options } from "vite-plugin-solid";

export function solidPlugin(mode: string, options?: Partial<Options>): Plugin;

export const solidTestInline: RegExp[];

export const codeHealthReporting: { reporters?: string[] };

export function codeHealthCoverage(options: {
	include: string[];
	exclude?: string[];
}): {
	provider: "v8";
	enabled: boolean;
	reporter: "lcov"[];
	reportOnFailure: true;
	include: string[];
	exclude: string[];
};
