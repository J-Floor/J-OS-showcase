import {
	chrome76Polyfills,
	chrome76Target,
} from "@j-os/config-oxlint/chrome76.ts";
import { chrome76Rules, definePackage } from "@j-os/lint-typed/define";

export const lintScope = definePackage({
	files: ["src/**/*.ts"],
	groups: [
		{
			files: ["src/**/*.ts"],
			ignores: ["**/*.test.ts"],
			rules: chrome76Rules(chrome76Target, chrome76Polyfills),
		},
	],
});
