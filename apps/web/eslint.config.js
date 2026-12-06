import { existsSync } from "node:fs";

import baseConfig, {
	INLINE_STYLE_RESTRICTIONS,
	TEST_FILES,
} from "@j-os/config-eslint";
import boundaries from "eslint-plugin-boundaries";
import solid from "eslint-plugin-solid";
import thinView from "eslint-plugin-thin-view";

import { ambientInDts } from "./eslint/ambientInDts.js";
import { ALLOWED_BUILDERS } from "./eslint/functionBuilders.js";
import { noCollectInMutation } from "./eslint/noCollectInMutation.js";

const convexRules = {
	rules: { "no-collect-in-mutation": noCollectInMutation },
};
const typeRules = { rules: { "ambient-in-dts": ambientInDts } };

// The functions that really consume a Result handed to them, by file, and
// the one file whose Promise resolver may take a Result (neverthrow/
// must-use-result's options).
// unwrap: the handler-edge unwrap (throws the Err).
// unwrapLogged: logs a refusal's internal detail, then unwraps.
// trackResult: shows the Err in the area of the action and hands the Result
// back; called bare or as a method (saveError.trackResult(...)). Its own
// returned Result may be dropped: the Err is already shown.
// settleRosterAction: shows the Err in the roster tab's error area.
// withTimeout's race resolves its Promise with the work's Result.
const RESULT_CONSUMERS = {
	consumers: {
		"convex/lib/result.ts": ["unwrap", "unwrapLogged"],
		"src/shared/createActionError.ts": ["trackResult"],
		"src/modules/community/actions/RosterActionError.tsx": [
			"settleRosterAction",
		],
	},
	resolverFile: "src/lib/withTimeout.ts",
};
// A moved or renamed consumer would silently turn its uses into reported
// drops, so a path that no longer exists stops the config from loading.
const missingConsumer = [
	...Object.keys(RESULT_CONSUMERS.consumers),
	RESULT_CONSUMERS.resolverFile,
].find((file) => !existsSync(new URL(file, import.meta.url)));
if (missingConsumer) {
	// eslint-disable-next-line no-restricted-syntax -- config load has no caller to hand a Result to; failing loudly is the point
	throw new Error(
		`Result consumer ${missingConsumer} is gone: update RESULT_CONSUMERS.`
	);
}

// thin-view: the view shows what the backend decided. See
// .claude/skills/backend-owns-rules/SKILL.md.
const VIEW_FILES = ["src/**/*.{ts,tsx}"];
const BACKEND_FILES = ["convex/**/*.ts"];
const THIN_VIEW_VIEW_RULES = {
	"thin-view/no-domain-decisions": [
		"error",
		{ viewFiles: VIEW_FILES, domainSources: ["convex/**"] },
	],
	"thin-view/no-client-transactions": [
		"error",
		{
			viewFiles: VIEW_FILES,
			// `create` / `update` / `remove` are the Tasks module's wrapped
			// mutations (`tableActions` in tasks/data/tasksData.tsx), so a
			// `Promise.all` over `actions.update(...)` is caught too.
			mutationCallees: [
				"mutate",
				"mutateAsync",
				"mutation",
				"create",
				"update",
				"remove",
			],
		},
	],
};
// Every exported endpoint names who may call it. `ignoreCallees` are the
// exported non-endpoint values built by a call (validators, the schema, the
// auth component client, notification kinds, the dev presets that wrap
// internalMutation). The auth trigger hooks use an inline disable in auth.ts.
const THIN_VIEW_BACKEND_RULES = {
	"thin-view/gated-endpoints": [
		"error",
		{
			backendFiles: BACKEND_FILES,
			allowedBuilders: ALLOWED_BUILDERS,
			ignoreCallees: [
				"v",
				"defineSchema",
				"defineKind",
				"Object",
				"presetMutation",
				"createClient",
				"allEvents",
				"TV_IMAGE_TYPES",
				"KIND_NAMES",
			],
		},
	],
};

const NO_MORPH_ATTRIBUTE = {
	selector: "JSXAttribute[name.name=/^data-morph-/]",
	message:
		"Don't write data-morph-* attributes. Use morphId on Card.Root, List.Item or <Morph>, morphPart for a field and morphTitle for a title.",
};

// A rule's options replace the base config's, so keep its selectors.
const baseRestrictedSyntax = baseConfig
	.map((entry) => entry.rules?.["no-restricted-syntax"])
	.find(Boolean)
	.slice(1);
const baseRestrictedImports = baseConfig
	.map((entry) => entry.rules?.["no-restricted-imports"])
	.find(Boolean)[1];

// Import layers for apps/web. src/AGENTS.md ("Layers") explains them.
const BOUNDARY_ELEMENTS = [
	{ type: "app", pattern: "src/routing" },
	{ type: "shell", pattern: "src/shell" },
	{ type: "module", pattern: "src/modules/*", capture: ["name"] },
	{ type: "shared", pattern: "src/shared" },
	{ type: "lib", pattern: "src/lib" },
	{ type: "sw", pattern: "src/sw" },
	{ type: "convex", pattern: "convex" },
];
// Two kinds of single file sit outside any folder element: the app entry
// points, and a module's entity.ts, its public surface (other modules may
// import it and nothing else of the module).
const BOUNDARY_FILES = [
	{ category: "appEntry", pattern: ["src/index.tsx", "src/app.tsx"] },
	{ category: "entity", pattern: "src/modules/*/entity.ts" },
];

const elementOf = (...types) => ({ element: { type: types } });
const APP = [elementOf("app"), { file: { categories: "appEntry" } }];
const ENTITY = { file: { categories: "entity" } };
// Packages are not layered. A file under src/ or convex/ that belongs to no
// element is not allowed as a target: UNKNOWN_FILE below rejects it.
const OUTSIDE_LAYERS = [{ module: { origin: ["external", "core"] } }];
const UNKNOWN_FILE = {
	module: { origin: "local" },
	element: { isUnknown: true },
	file: { isUnknown: true },
};
// Another module's files, except its entity.ts.
const OTHER_MODULE = {
	element: {
		type: "module",
		captured: { name: "!{{ from.element.captured.name }}" },
	},
	file: { isUnknown: true },
};

const toAnyOf = (...targets) => targets.flat().map((to) => ({ to }));

// The plugin skips imports inside one element (checkInternals is off), so an
// allow list never names its own layer. The last matching policy wins.
const BOUNDARY_POLICIES = [
	{
		from: APP,
		allow: [{ to: { module: { origin: "*" } } }],
	},
	{
		from: elementOf("shell"),
		allow: toAnyOf(
			OUTSIDE_LAYERS,
			elementOf("module", "shared", "lib", "convex")
		),
		disallow: toAnyOf(APP, elementOf("sw")),
		message:
			"shell/ may not import the app layer (index, app, routing) or sw/. Move what both need into shared/ or lib/.",
	},
	{
		from: elementOf("module"),
		allow: toAnyOf(
			OUTSIDE_LAYERS,
			ENTITY,
			elementOf("shared", "lib", "convex")
		),
		disallow: toAnyOf(OTHER_MODULE, APP, elementOf("shell", "sw")),
		message:
			"A module may import itself, another module's entity.ts, shared/, lib/ and convex/. Code several modules use belongs in shared/; code that composes modules belongs in shell/.",
	},
	{
		from: elementOf("shared"),
		allow: toAnyOf(OUTSIDE_LAYERS, elementOf("lib", "convex")),
		disallow: toAnyOf(APP, elementOf("shell", "module", "sw")),
		message:
			"shared/ may import only shared/, lib/ and convex/. Code that needs a module belongs in shell/ (it composes modules); code a module needs from another belongs in shared/.",
	},
	{
		from: elementOf("lib"),
		allow: toAnyOf(OUTSIDE_LAYERS, elementOf("convex")),
		disallow: toAnyOf(APP, elementOf("shell", "module", "shared", "sw")),
		message:
			"lib/ may import only lib/ and convex/. Code that needs shared/ or a module belongs in shared/.",
	},
	{
		from: elementOf("sw"),
		allow: toAnyOf(OUTSIDE_LAYERS, elementOf("lib", "convex")),
		disallow: toAnyOf(APP, elementOf("shell", "module", "shared")),
		message:
			"sw/ may import only sw/, lib/ and convex/: it runs outside the app.",
	},
	{
		from: elementOf("convex"),
		allow: toAnyOf(OUTSIDE_LAYERS),
		disallow: toAnyOf(
			APP,
			elementOf("shell", "module", "shared", "lib", "sw")
		),
		message:
			"convex/ must not import src/: the backend cannot depend on the frontend.",
	},
	{
		from: elementOf("shell", "module", "shared", "lib", "sw", "convex"),
		disallow: [{ to: UNKNOWN_FILE }],
		message:
			"This file belongs to no layer. Place it in routing/, shell/, modules/<name>/, shared/, lib/, sw/ or convex/ (see src/AGENTS.md, Layers).",
	},
];

export default [
	{ ignores: ["dist/**", "convex/_generated/**"] },
	...baseConfig,
	{
		// CLI build scripts: printing progress is their job.
		files: ["emails/**", "agreements/**"],
		rules: { "no-console": "off" },
	},
	{
		// Cohesive modules kept whole on purpose: splitting them would only move
		// code, not clarify it.
		files: [
			"convex/people.ts",
			"convex/schema.ts",
			"convex/applications.ts",
			"convex/seed.ts",
			"convex/lib/nukiClient.ts",
		],
		rules: { "max-lines": "off" },
	},
	{
		// jsx-email templates are React, not Solid.
		files: ["emails/**"],
		rules: Object.fromEntries(
			Object.keys(solid.configs.typescript.rules).map((rule) => [
				rule,
				"off",
			])
		),
	},
	{
		languageOptions: {
			parserOptions: {
				projectService: {
					allowDefaultProject: ["eslint/*.js", "scripts/*.mjs"],
				},
				tsconfigRootDir: import.meta.dirname,
			},
		},
	},
	{
		// Plain JavaScript over untyped ESTree nodes: type-aware "unsafe any"
		// rules would flag every node access, and the rule's own tests cover it.
		files: ["eslint/**/*.js"],
		rules: {
			"@typescript-eslint/no-unsafe-assignment": "off",
			"@typescript-eslint/no-unsafe-call": "off",
			"@typescript-eslint/no-unsafe-member-access": "off",
			"@typescript-eslint/no-unsafe-argument": "off",
			"@typescript-eslint/no-unsafe-return": "off",
		},
	},
	{
		files: ["src/**/*.{ts,tsx}"],
		ignores: ["src/shared/data/useQuery.ts", "src/**/*.test.{ts,tsx}"],
		rules: {
			"no-restricted-imports": [
				"error",
				{
					...baseRestrictedImports,
					paths: [
						{
							name: "convex-solidjs",
							importNames: ["useQuery"],
							message:
								"Use useQuery from src/shared/data/useQuery.ts: it keeps the query warm after unmount.",
						},
					],
				},
			],
		},
	},
	{
		files: [
			"src/**/*.{ts,tsx}",
			"convex/**/*.ts",
			"emails/**/*.{ts,tsx}",
			"agreements/**/*.ts",
		],
		// Tests keep the base config's exemptions.
		ignores: TEST_FILES,
		rules: {
			"neverthrow/must-use-result": ["error", RESULT_CONSUMERS],
			"no-restricted-syntax": [
				"error",
				...baseRestrictedSyntax,
				NO_MORPH_ATTRIBUTE,
			],
		},
	},
	{
		files: ["src/**/*.{ts,tsx}", "convex/**/*.ts"],
		plugins: { boundaries },
		settings: {
			"import/resolver": { typescript: true },
			"boundaries/include": ["convex/**/*", "src/**/*"],
			"boundaries/ignore": ["src/**/*.test.{ts,tsx}"],
			"boundaries/elements": BOUNDARY_ELEMENTS,
			"boundaries/files": BOUNDARY_FILES,
		},
		rules: {
			"boundaries/dependencies": [
				"error",
				{
					default: "disallow",
					policies: BOUNDARY_POLICIES,
					checkUnknownLocals: true,
				},
			],
			// The dependencies rule skips a file that is in no element, so a
			// file outside every layer is reported here instead.
			"boundaries/no-unknown-files": "error",
		},
	},
	{
		files: ["src/**/*.{ts,tsx}"],
		plugins: { types: typeRules },
		rules: { "types/ambient-in-dts": "error" },
	},
	{
		files: BACKEND_FILES,
		ignores: ["convex/**/*.test.ts"],
		plugins: { convex: convexRules },
		rules: {
			"convex/no-collect-in-mutation": "error",
			"no-restricted-imports": [
				"error",
				{
					...baseRestrictedImports,
					patterns: [
						...baseRestrictedImports.patterns,
						{
							group: ["**/_generated/server"],
							importNames: ["mutation", "internalMutation"],
							message:
								"Import mutation / internalMutation from lib/functions.ts: the raw builders skip the triggers.",
						},
						{
							group: ["**/_generated/server"],
							importNames: ["query", "action"],
							message:
								"Build a public function with can(...), gatedInHandler or publicEndpoint from lib/functions.ts.",
						},
					],
				},
			],
		},
	},
	{
		// Email clients read no stylesheet: jsx-email templates style inline.
		files: ["emails/**/*.{ts,tsx}"],
		ignores: TEST_FILES,
		rules: {
			"no-restricted-syntax": [
				"error",
				...baseRestrictedSyntax.filter(
					(entry) => !INLINE_STYLE_RESTRICTIONS.includes(entry)
				),
			],
		},
	},
	{
		files: VIEW_FILES,
		ignores: ["src/**/*.test.{ts,tsx}"],
		plugins: { "thin-view": thinView },
		rules: THIN_VIEW_VIEW_RULES,
	},
	{
		files: BACKEND_FILES,
		ignores: ["convex/**/*.test.ts"],
		plugins: { "thin-view": thinView },
		rules: THIN_VIEW_BACKEND_RULES,
	},
];
