import type { Plugin } from "vite";
import type { Options } from "vite-plugin-solid";

export function solidPlugin(mode: string, options?: Partial<Options>): Plugin;

export const solidTestInline: RegExp[];

export const codeHealthReporters: string[] | undefined;

export const codeHealthCoverage: {
	enabled: boolean;
	reporter: "lcov"[];
};
