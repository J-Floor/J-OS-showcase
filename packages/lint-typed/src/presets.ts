import { SONAR_RULES } from "./sonar.ts";
import type { RuleValue } from "./types.ts";

/** Tests and their support code: the rules relax for them. */
export const TEST_FILE_GLOBS = [
	"**/*.test.*",
	"**/test-stubs/**",
	"**/src/test/**",
	"**/test-helpers.ts",
];

/** The solid rules tsrs-lint ports. */
export const SOLID_RULES = [
	"solid-components-return-once",
	"solid-no-destructure",
	"solid-no-innerhtml",
	"solid-prefer-for",
	"solid-prefer-show",
	"solid-reactivity",
	"solid-validate-jsx-nesting",
];

/** The J-OS syntax bans. */
const JOS_RULES = [
	"no-cast-to-object",
	"no-inline-style",
	"no-throw",
	"no-try",
];

/** The unicorn rules tsrs-lint ports, with the options J-OS uses. */
const UNICORN_RULES: Record<string, RuleValue> = {
	"unicorn-name-replacements": [
		"error",
		{
			checkProperties: false,
			checkFilenames: false,
			replacements: {
				props: false,
				args: false,
				params: false,
				err: false,
				prev: false,
				deps: false,
				doc: false,
				application: false,
				applications: false,
				configuration: false,
			},
			allowList: {
				Doc: true,
				QueryCtx: true,
				MutationCtx: true,
				ActionCtx: true,
			},
		},
	],
	"unicorn-no-break-in-nested-loop": ["error", { checkContinue: false }],
	"unicorn-no-declarations-before-early-exit": "error",
	"unicorn-no-unreadable-for-of-expression": "error",
	"unicorn-prefer-combined-guards": [
		"error",
		{
			checkCompoundConditions: false,
			checkMultiStatementBodies: false,
		},
	],
	"unicorn-prefer-early-return": [
		"error",
		{ maximumStatements: 1, checkShortBodies: false },
	],
};

/** The typescript-eslint rules that need type information. Every package's
 *  linted files get them, tests included. tsrs-lint runs them with the options
 *  oxlint used to pass, and warnings were already failures (--deny-warnings),
 *  so each one is an error here. */
const TYPED_RULES: Record<string, RuleValue> = {
	"await-thenable": "error",
	"dot-notation": [
		"error",
		{
			allowIndexSignaturePropertyAccess: false,
			allowKeywords: true,
			allowPattern: "",
			allowPrivateClassPropertyAccess: false,
			allowProtectedClassPropertyAccess: false,
		},
	],
	"no-array-delete": "error",
	"no-base-to-string": "error",
	"no-confusing-void-expression": "error",
	"no-deprecated": "error",
	"no-duplicate-type-constituents": "error",
	"no-floating-promises": "error",
	"no-for-in-array": "error",
	"no-generated-empty-object-type": "error",
	"no-implied-eval": "error",
	"no-meaningless-void-operator": "error",
	"no-misused-promises": "error",
	"no-misused-spread": "error",
	"no-mixed-enums": "error",
	"no-redundant-type-constituents": "error",
	"no-unnecessary-boolean-literal-compare": "error",
	"no-unnecessary-condition": "error",
	"no-unnecessary-template-expression": "error",
	"no-unnecessary-type-arguments": "error",
	"no-unnecessary-type-assertion": "error",
	"no-unnecessary-type-conversion": "error",
	"no-unnecessary-type-parameters": "error",
	"no-unsafe-argument": "error",
	"no-unsafe-assignment": "error",
	"no-unsafe-call": "error",
	"no-unsafe-class-instance-assignment": "error",
	"no-unsafe-enum-assignment": "error",
	"no-unsafe-enum-comparison": "error",
	"no-unsafe-member-access": "error",
	"no-unsafe-return": "error",
	"no-unsafe-unary-minus": "error",
	"no-useless-default-assignment": "error",
	"non-nullable-type-assertion-style": "error",
	"only-throw-error": "error",
	"prefer-find": "error",
	"prefer-includes": "error",
	"prefer-nullish-coalescing": "error",
	"prefer-optional-chain": "error",
	"prefer-promise-reject-errors": "error",
	"prefer-reduce-type-parameter": "error",
	"prefer-regexp-exec": "error",
	"prefer-return-this-type": "error",
	"prefer-string-starts-ends-with": "error",
	"related-getter-setter-pairs": "error",
	"require-array-sort-compare": ["error", { ignoreStringArrays: true }],
	"require-await": "error",
	"restrict-plus-operands": [
		"error",
		{ allowBoolean: true, allowNumberAndString: true },
	],
	"restrict-template-expressions": [
		"error",
		{ allowNumber: true, allowBoolean: true },
	],
	"return-await": ["error", "error-handling-correctness-only"],
	"unbound-method": "error",
	"use-unknown-in-catch-callback-variable": "error",
};

/** The rules on every linted file, tests and scripts included. */
const EVERY_FILE_RULES: Record<string, RuleValue> = {
	"unicorn-consistent-boolean-name": [
		"error",
		{
			checkVariables: "always",
			checkArguments: "always",
			checkFunctions: "prohibit",
			checkMethods: "never",
			checkFields: "never",
			ignore: ["^confirm$"],
			wrappers: {},
		},
	],
	"disable-enable-pair": ["error", { allowWholeFile: true }],
};

/** The rules every package's linted files get. A package turns some off in its own groups. */
export const BASE_RULES: Record<string, RuleValue> = {
	...SONAR_RULES,
	"must-use-result": "error",
	"require-disable-reason": "error",
	...levels(SOLID_RULES, "error"),
	...levels(JOS_RULES, "error"),
	...UNICORN_RULES,
	...TYPED_RULES,
	...EVERY_FILE_RULES,
};

/** The rules tests and their support code do not get. */
export const TEST_RULES: Record<string, RuleValue> = {
	"must-use-result": "off",
	"no-try": "off",
	"no-throw": "off",
};

/** The compat rule for the Chrome TV: its target version and the polyfills the build adds. */
export function chrome76Rules(
	target: number,
	polyfills: string[]
): Record<string, RuleValue> {
	return {
		compat: ["error", { targets: { chrome: target }, polyfills }],
	};
}

/** Each named rule at one level. */
export function levels(
	rules: string[],
	level: "error" | "off"
): Record<string, RuleValue> {
	return Object.fromEntries(rules.map((rule) => [rule, level]));
}
