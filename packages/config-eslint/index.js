// @ts-check

import eslintComments from "@eslint-community/eslint-plugin-eslint-comments";
import eslint from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";
import eslintPluginImport from "eslint-plugin-import-x";
import eslintPluginSolid from "eslint-plugin-solid";
import eslintPluginSonar from "eslint-plugin-sonarjs";
import eslintPluginUnicorn from "eslint-plugin-unicorn";
import eslintPluginUnusedImports from "eslint-plugin-unused-imports";
import { globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

import { HANDLE_RESULT, mustUseResult } from "./rules/mustUseResult.js";

const MAX_PARENT_DEPTH = 8;
// minimatch's `**` never matches `.`/`..` segments, so each relative prefix is
// spelled out.
const GENERATED_IMPORT_PREFIXES = [
	"./",
	...Array.from({ length: MAX_PARENT_DEPTH }, (_, i) => "../".repeat(i + 1)),
];

const INLINE_STYLE_MESSAGE =
	"Style in the .module.scss file. An inline style may only be an object literal of `--*` custom properties that the SCSS reads (a data-* attribute or a class covers everything else).";
const STYLE_ATTRIBUTE = "JSXAttribute[name.name='style']";
const NON_OBJECT =
	":matches(Identifier, MemberExpression, CallExpression, Literal, TemplateLiteral)";
const NOT_UNDEFINED = ":not(Identifier[name='undefined'])";

/** `style` may only be an object literal (possibly behind a ternary) whose
 *  keys are `--*` custom properties. Exported so a directory whose markup
 *  must carry inline styles (email templates) can drop exactly these. */
export const INLINE_STYLE_RESTRICTIONS = [
	// style="color: red"
	`${STYLE_ATTRIBUTE}[value.type='Literal']`,
	// Anything but a literal object or a choice between them: style={"…"},
	// style={`…`}, style={STYLE}, style={styles.box}, style={makeStyle()}.
	`${STYLE_ATTRIBUTE} > JSXExpressionContainer > :not(ObjectExpression, ConditionalExpression, LogicalExpression)`,
	// Any object under the attribute (a ternary branch or a spread literal
	// included): a plain key other than `--*`, a shorthand, or a computed key
	// not spelled `--…`. A spread variable is not checked here; type it
	// `Record<`--${string}`, string>`.
	`${STYLE_ATTRIBUTE} ObjectExpression > Property[computed=false][key.type='Literal'][key.value!=/^--/]`,
	`${STYLE_ATTRIBUTE} ObjectExpression > Property[computed=false][key.type='Identifier']`,
	`${STYLE_ATTRIBUTE} ObjectExpression > Property[computed=true]:not([key.type='TemplateLiteral'][key.quasis.0.value.raw=/^--/])`,
	// A choice whose branch is not an object: style={on ? STYLE : undefined},
	// style={on && makeStyle()}. `undefined` (no style) is allowed.
	`${STYLE_ATTRIBUTE} > JSXExpressionContainer > ConditionalExpression > ${NON_OBJECT}:matches(.consequent, .alternate)${NOT_UNDEFINED}`,
	`${STYLE_ATTRIBUTE} > JSXExpressionContainer > LogicalExpression > ${NON_OBJECT}.right${NOT_UNDEFINED}`,
].map((selector) => ({ selector, message: INLINE_STYLE_MESSAGE }));

/** How to fail without `try` or `throw`. */
const FAIL_WITH_RESULT =
	"Wrap a throwing call with Result.fromThrowable or ResultAsync.fromPromise, return err(...) for an expected failure, or call invariant(...) from @j-os/result for a bug.";

/** Bans `try`. Exported, like NO_THROW and NO_PROMISE_REJECT, so a package
 *  that sets its own `no-restricted-syntax` list can keep it. */
export const NO_TRY = {
	selector: "TryStatement",
	message: `Don't try/catch. ${FAIL_WITH_RESULT}`,
};

/** Bans `throw`. */
export const NO_THROW = {
	selector: "ThrowStatement",
	message: `Don't throw. ${FAIL_WITH_RESULT}`,
};

/** Bans `Promise.reject`, a throw in another form. */
export const NO_PROMISE_REJECT = {
	selector:
		"CallExpression[callee.object.name='Promise'][callee.property.name='reject']",
	message: `Don't reject. ${FAIL_WITH_RESULT}`,
};

/** Bans the Result accessors that throw on the wrong variant. */
export const UNSAFE_UNWRAP_RESTRICTIONS = [
	"_unsafeUnwrap",
	"_unsafeUnwrapErr",
].map((property) => ({
	property,
	message: `Handle the Result instead. ${HANDLE_RESULT}`,
}));

/** Tests and their support code, where try, throw and unsafe unwraps are
 *  allowed: asserting on the outcome is their handling. */
export const TEST_FILES = [
	"**/*.test.*",
	"**/test-stubs/**",
	"**/src/test/**",
	"**/test-helpers.ts",
];

const RESTRICTED_SYNTAX = [
	{
		selector: "CallExpression[callee.property.name='toUpperCase']",
		message:
			"Avoid .toUpperCase() for UI text; use 'text-transform: uppercase' in the CSS module file instead. If this is purely for business logic, you can disable this rule (eslint-disable-next-line no-restricted-syntax).",
	},
	{
		selector: "CallExpression[callee.property.name='toLowerCase']",
		message:
			"Avoid .toLowerCase() for UI text; use 'text-transform: lowercase' in the CSS module file instead. If this is purely for business logic, you can disable this rule (eslint-disable-next-line no-restricted-syntax).",
	},
	...INLINE_STYLE_RESTRICTIONS,
	{
		selector: "TSAsExpression > TSObjectKeyword",
		message:
			"Don't cast to `object` to silence a prop mismatch. Pass Ark asChild props to the component built for them (Button's `triggerProps`, Tooltip.Anchor) or fix the type.",
	},
	{
		selector: "JSXAttribute[name.name='unmountOnExit']",
		message:
			"Don't unmount on exit: it kills the close animation. Keep the part mounted and drive visibility from `data-state` in CSS (lazyMount is fine).",
	},
];

// The design system's viewTransition.ts is the one caller (exempted in its
// eslint config): it caps every wait, joins concurrent transitions and falls
// back on browsers without the API.
export const RESTRICTED_PROPERTIES = [
	{
		object: "document",
		property: "startViewTransition",
		message:
			"Use viewTransition (or morph) from @j-os/design-system instead of calling the View Transitions API directly.",
	},
];

// One plugin object: a package config that sets the rule's options must not
// register the plugin again.
const neverthrowPlugin = { rules: { "must-use-result": mustUseResult } };

export default tseslint.config(
	globalIgnores([
		"**/dist/**",
		"**/eslint.config.js",
		"**/stylelint.config.js",
		"**/vite.config.ts",
		"**/*.d.ts",
		"*.css",
	]),
	eslint.configs.recommended,
	tseslint.configs.strictTypeChecked,
	tseslint.configs.stylisticTypeChecked,
	eslintConfigPrettier,
	{
		languageOptions: {
			ecmaVersion: 2020,
			sourceType: "module",
			globals: {
				// Node.js globals
				console: "readonly",
				process: "readonly",
				Buffer: "readonly",
				global: "readonly",
				__dirname: "readonly",
				__filename: "readonly",
				exports: "writable",
				module: "writable",
				require: "readonly",
				// Browser globals
				window: "readonly",
				document: "readonly",
				navigator: "readonly",
				localStorage: "readonly",
				sessionStorage: "readonly",
				alert: "readonly",
				confirm: "readonly",
				prompt: "readonly",
				setTimeout: "readonly",
				clearTimeout: "readonly",
				setInterval: "readonly",
				clearInterval: "readonly",
				fetch: "readonly",
				Response: "readonly",
				Request: "readonly",
				Headers: "readonly",
				URL: "readonly",
				URLSearchParams: "readonly",
			},
		},
	},
	{
		languageOptions: {
			parserOptions: {
				projectService: {
					allowDefaultProject: ["*.js", "*.mjs"],
				},
				tsconfigRootDir: import.meta.dirname,
			},
		},
	},

	{
		plugins: {
			"import-x": eslintPluginImport,
		},
		settings: {
			"import-x/resolver-next": [createTypeScriptImportResolver()],
		},
		rules: {
			"import-x/no-default-export": "warn",
			// Extensionless imports make the bundler probe `.ts` before `.tsx`. On a
			// case-insensitive filesystem (macOS, Windows) `./WhatsNew` then matches
			// `whatsNew.ts` and loads the wrong module.
			"import-x/extensions": [
				"error",
				"always",
				{
					ignorePackages: true,
					checkTypeImports: true,
					fix: true,
					// Convex codegen output: fixed names, no case clash, and the resolver
					// lands on the `.d.ts`, so the fix cannot pick an extension.
					pathGroupOverrides: GENERATED_IMPORT_PREFIXES.map(
						(prefix) => ({
							pattern: `${prefix}**/_generated/*`,
							action: "ignore",
						})
					),
				},
			],
			// The extensions fix turns a folder import (`./routing`) into
			// `./routing.tsx` instead of `./routing/index.tsx`; this catches it.
			// Bun's built-in modules (bun:test) have types but no file.
			"import-x/no-unresolved": [
				"error",
				{ ignore: ["^virtual:", "^bun:"] },
			],
			"import-x/order": [
				"warn",
				{
					groups: [
						"builtin",
						"external",
						"internal",
						"parent",
						"sibling",
						"index",
					],
					"newlines-between": "always",
					alphabetize: {
						order: "asc",
						caseInsensitive: true,
					},
				},
			],
			"no-restricted-syntax": [
				"error",
				...RESTRICTED_SYNTAX,
				NO_TRY,
				NO_THROW,
				NO_PROMISE_REJECT,
			],
			"no-restricted-imports": [
				"error",
				{
					patterns: [
						{
							group: ["../**/*.module.scss"],
							message:
								"Import only your own .module.scss. Share styles through a SCSS partial or mixin (`@use`), or render the other component.",
						},
					],
				},
			],
			"no-restricted-properties": [
				"error",
				...RESTRICTED_PROPERTIES,
				...UNSAFE_UNWRAP_RESTRICTIONS,
			],
			"no-implicit-coercion": ["warn", { allow: ["!!"] }],
		},
	},

	{
		plugins: {
			"eslint-comments": eslintComments,
		},
		rules: {
			"eslint-comments/no-unlimited-disable": "off",
			"eslint-comments/disable-enable-pair": [
				"warn",
				{ allowWholeFile: true },
			],
			"eslint-comments/require-description": "warn",
		},
	},

	{
		plugins: {
			solid: eslintPluginSolid,
		},
		rules: {
			...eslintPluginSolid.configs.typescript.rules,
			"solid/prefer-show": "warn",
		},
	},

	{
		plugins: {
			"unused-imports": eslintPluginUnusedImports,
		},
		rules: {
			"unused-imports/no-unused-imports": "warn",
		},
	},

	{
		rules: {
			"no-console": "warn",
			"no-redeclare": "off",
			"func-style": [
				"warn",
				"declaration",
				{ allowArrowFunctions: false },
			],
			"@typescript-eslint/no-non-null-assertion": "off",
			"@typescript-eslint/no-unused-vars": "warn",
			"@typescript-eslint/consistent-type-definitions": ["warn", "type"],
			"@typescript-eslint/no-redeclare": "warn",
			"@typescript-eslint/no-unnecessary-condition": "warn",
			"@typescript-eslint/no-unnecessary-type-arguments": "warn",
			"@typescript-eslint/no-inferrable-types": "warn",
			// stylisticTypeChecked turns this on. Noop arrow defaults
			// (`onChange = () => {}`) are an idiomatic Solid pattern, so allow them;
			// empty named functions/methods still flag (genuine "forgot to implement").
			"@typescript-eslint/no-empty-function": [
				"error",
				{ allow: ["arrowFunctions"] },
			],
			"@typescript-eslint/restrict-template-expressions": [
				"warn",
				{ allowNumber: true, allowBoolean: true },
			],
			"@typescript-eslint/restrict-plus-operands": [
				"warn",
				{ allowBoolean: true, allowNumberAndString: true },
			],
		},
	},

	eslintPluginSonar.configs.recommended,
	{
		// sonarjs rules another enabled rule (or strict tsc) already enforces,
		// and AWS CDK rules this codebase cannot trigger.
		rules: {
			// AWS CDK checks; no AWS SDK or CDK code in this repo.
			"sonarjs/aws-apigateway-public-api": "off",
			"sonarjs/aws-ec2-rds-dms-public": "off",
			"sonarjs/aws-ec2-unencrypted-ebs-volume": "off",
			"sonarjs/aws-efs-unencrypted": "off",
			"sonarjs/aws-iam-all-privileges": "off",
			"sonarjs/aws-iam-all-resources-accessible": "off",
			"sonarjs/aws-iam-privilege-escalation": "off",
			"sonarjs/aws-iam-public-access": "off",
			"sonarjs/aws-opensearchservice-domain": "off",
			"sonarjs/aws-rds-unencrypted-databases": "off",
			"sonarjs/aws-restricted-ip-admin-access": "off",
			"sonarjs/aws-s3-bucket-granted-access": "off",
			"sonarjs/aws-s3-bucket-insecure-http": "off",
			"sonarjs/aws-s3-bucket-public-access": "off",
			"sonarjs/aws-s3-bucket-versioning": "off",
			"sonarjs/aws-sagemaker-unencrypted-notebook": "off",
			"sonarjs/aws-sns-unencrypted-topics": "off",
			"sonarjs/aws-sqs-unencrypted-queue": "off",
			// Same check: @typescript-eslint/no-deprecated.
			"sonarjs/deprecation": "off",
			// Same check: unused-imports/no-unused-imports (every lint script runs
			// with --max-warnings 0).
			"sonarjs/unused-import": "off",
			// Same check: @typescript-eslint/no-array-delete.
			"sonarjs/no-array-delete": "off",
			// Same check: @typescript-eslint/prefer-regexp-exec.
			"sonarjs/prefer-regexp-exec": "off",
			// Same check: core no-empty-character-class.
			"sonarjs/no-empty-character-class": "off",
			// Same check: core no-invalid-regexp.
			"sonarjs/no-invalid-regexp": "off",
			// Same check: core no-misleading-character-class.
			"sonarjs/no-misleading-character-class": "off",
			// Same check: core no-control-regex.
			"sonarjs/no-control-regex": "off",
			// Same check: core no-regex-spaces.
			"sonarjs/no-regex-spaces": "off",
			// The next six are tsc errors under `strict`, which is on by default
			// since TypeScript 6 and enforced by the typecheck job.
			// Same check: strict tsc (strictNullChecks).
			"sonarjs/null-dereference": "off",
			// Same check: strict tsc (TS2345).
			"sonarjs/argument-type": "off",
			// Same check: strict tsc (`in` operand types).
			"sonarjs/in-operator-type-error": "off",
			// Same check: strict tsc (TS2351 / TS7009, not constructable).
			"sonarjs/new-operator-misuse": "off",
			// Same check: strict tsc (TS2367, no overlap).
			"sonarjs/different-types-comparison": "off",
			// Same check: strict tsc (noImplicitAny, TS7015).
			"sonarjs/no-associative-arrays": "off",
		},
	},
	{
		rules: {
			// Solid props are read-only proxies already; Readonly<> adds noise.
			"sonarjs/prefer-read-only-props": "off",
			complexity: ["error", 10],
			"max-depth": ["error", 3],
			"max-lines-per-function": [
				"error",
				{ max: 80, skipBlankLines: true, skipComments: true },
			],
			"max-lines": [
				"error",
				{ max: 400, skipBlankLines: true, skipComments: true },
			],
			"max-params": ["error", 4],
			"no-nested-ternary": "error",
			eqeqeq: "error",
			"id-length": [
				"error",
				{ min: 2, properties: "never", exceptions: ["_", "x", "y"] },
			],
			"@typescript-eslint/no-magic-numbers": [
				"error",
				{
					ignore: [0, 1, -1, 2],
					ignoreArrayIndexes: true,
					ignoreDefaultValues: true,
					enforceConst: true,
					ignoreNumericLiteralTypes: true,
					ignoreEnums: true,
					ignoreReadonlyClassProperties: true,
					ignoreTypeIndexes: true,
				},
			],
		},
	},
	{
		plugins: { unicorn: eslintPluginUnicorn },
		rules: {
			"unicorn/prefer-combined-guards": "error",
			"unicorn/no-array-callback-reference": "error",
			"unicorn/prefer-string-replace-all": "error",
			"unicorn/consistent-function-scoping": "error",
			"unicorn/no-negated-condition": "error",
			"unicorn/no-useless-undefined": "error",
			"unicorn/no-unreadable-for-of-expression": "error",
			"unicorn/prefer-early-return": "error",
			"unicorn/no-declarations-before-early-exit": "error",
			"unicorn/no-break-in-nested-loop": "error",
			"unicorn/no-await-expression-member": "error",
			"unicorn/prefer-ternary": "error",
			// Boolean variables need an is/has/can… prefix. Functions that return a
			// boolean keep verb names (`sendEmail`, `passesRecaptcha`); only a
			// non-boolean function wearing a boolean prefix is flagged. `confirm`
			// holds the `useConfirm()` prompt function, whose Promise<boolean>
			// result the rule misreads as a boolean value.
			"unicorn/consistent-boolean-name": [
				"error",
				{ checkFunctions: "prohibit", ignore: ["^confirm$"] },
			],
			"unicorn/name-replacements": [
				"error",
				{
					checkProperties: false,
					// File names are not checked: under convex/ a file name is an API
					// path (`api.applications.*`, `bunx convex run dev:*`), and
					// component files mirror their component name.
					checkFilenames: false,
					replacements: {
						props: false,
						args: false,
						params: false,
						err: false,
						prev: false,
						deps: false,
						doc: false,
						// unicorn maps these full words to their abbreviations.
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
		},
	},

	{
		// A dropped Result. A package that hands Results to its own consumers
		// passes them as options (see rules/mustUseResult.js).
		plugins: { neverthrow: neverthrowPlugin },
		rules: { "neverthrow/must-use-result": "error" },
	},
	{
		// Tests build Results for mocks and await code under test for its side
		// effects; asserting on the outcome is their handling. Placed before the
		// block below, which turns no-restricted-properties off for most tests.
		files: TEST_FILES,
		rules: {
			"neverthrow/must-use-result": "off",
			"no-restricted-syntax": ["error", ...RESTRICTED_SYNTAX],
			"no-restricted-properties": ["error", ...RESTRICTED_PROPERTIES],
		},
	},

	{
		// Test files mock observer APIs (ResizeObserver/IntersectionObserver) with
		// empty observe/unobserve/disconnect methods — legitimately empty.
		files: [
			"**/*.test.{ts,tsx}",
			"**/vitest.setup.{ts,tsx}",
			"**/test/**",
			"**/test-stubs/**",
		],
		rules: {
			"@typescript-eslint/no-empty-function": [
				"error",
				{ allow: ["arrowFunctions", "methods"] },
			],
			"@typescript-eslint/no-magic-numbers": "off",
			"max-lines-per-function": "off",
			"max-lines": "off",
			complexity: "off",
			"sonarjs/cognitive-complexity": "off",
			"max-params": "off",
			// Tests fake document.startViewTransition.
			"no-restricted-properties": "off",
		},
	},

	{
		// Convex framework entry files MUST default-export (the schema, http router,
		// cron registry, app config and auth config are loaded by Convex via their
		// default export).
		files: [
			"**/convex/schema.ts",
			"**/convex/http.ts",
			"**/convex/crons.ts",
			"**/convex/convex.config.ts",
			"**/convex/auth.config.ts",
		],
		rules: {
			"import-x/no-default-export": "off",
		},
	}
);
