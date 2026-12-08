import {
	definePackage,
	levels,
	SOLID_RULES,
	TEST_FILE_GLOBS,
} from "@j-os/lint-typed/define";

import {
	ALLOWED_BUILDERS,
	CHAIN_METHODS,
	KIND_BUILDERS,
	PERMISSION_BUILDER,
} from "./convex/lib/functionBuilders.ts";
import boundaries from "./lint-typed.boundaries.json" with { type: "json" };

/** Repo-relative: the rule options name files by their path from the repo root. */
const WEB = "apps/web";

/** The files whose Results the consumer options check. */
/** apps/web's boundaries policy: the layers and what each may import. */
const BOUNDARY_SETTINGS = {
	elements: boundaries.elements,
	files: boundaries.files,
	ignore: boundaries.ignore,
	include: boundaries.include,
};

const RESULT_FILES = [
	"src/**/*.{ts,tsx}",
	"convex/**/*.ts",
	"emails/**/*.{ts,tsx}",
	"agreements/**/*.ts",
];

/** The functions that really consume a Result, by the file that declares them. */
const RESULT_CONSUMERS = {
	[`${WEB}/convex/lib/result.ts`]: ["unwrap", "unwrapLogged"],
	[`${WEB}/src/shared/createActionError.ts`]: ["trackResult"],
	[`${WEB}/src/modules/community/actions/RosterActionError.tsx`]: [
		"settleRosterAction",
	],
};

const RESULT_RESOLVER = `${WEB}/src/lib/withTimeout.ts`;

/** The view files the thin-view rules check. */
const VIEW_FILES = ["src/**/*.{ts,tsx}"];

/** Exported non-endpoint values built by a call: validators, the schema, the
 *  auth component client, notification kinds, the dev presets that wrap
 *  internalMutation. The auth trigger hooks take a reasoned disable in auth.ts. */
const NON_ENDPOINT_CALLEES = [
	"v",
	"defineSchema",
	"defineKind",
	"Object",
	"presetMutation",
	"createClient",
	"allEvents",
	"TV_IMAGE_TYPES",
	"KIND_NAMES",
];

export const lintScope = definePackage({
	files: [
		...RESULT_FILES,
		"test-stubs/**/*.ts",
		"scripts/**/*.ts",
		"scripts/**/*.mjs",
	],
	ignores: ["convex/_generated/**"],
	requiredFiles: [...Object.keys(RESULT_CONSUMERS), RESULT_RESOLVER],
	groups: [
		{
			files: ["emails/**/*.{ts,tsx}"],
			ignores: TEST_FILE_GLOBS,
			rules: {
				"no-inline-style": "off",
				...levels(SOLID_RULES, "off"),
			},
		},
		{
			files: RESULT_FILES,
			ignores: TEST_FILE_GLOBS,
			rules: {
				"must-use-result": [
					"error",
					{
						consumers: RESULT_CONSUMERS,
						resolverFile: RESULT_RESOLVER,
					},
				],
			},
		},
		{
			files: [
				"src/**/*.{ts,tsx}",
				"convex/**/*.ts",
				"agreements/**/*.ts",
			],
			ignores: TEST_FILE_GLOBS,
			rules: { "no-data-morph-attribute": "error" },
		},
		{
			files: VIEW_FILES,
			ignores: ["**/*.test.*"],
			rules: {
				// `create` / `update` / `remove` are the Tasks module's wrapped
				// mutations (`tableActions` in tasks/data/tasksData.tsx), so a
				// `Promise.all` over `actions.update(...)` is caught too.
				"no-domain-decisions": [
					"error",
					{
						root: import.meta.dir,
						viewFiles: VIEW_FILES,
						domainSources: ["convex/**"],
					},
				],
				"no-client-transactions": [
					"error",
					{
						root: import.meta.dir,
						viewFiles: VIEW_FILES,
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
			},
		},
		{
			files: ["convex/**/*.ts"],
			ignores: ["**/*.test.*"],
			rules: {
				"gated-endpoints": [
					"error",
					{
						root: import.meta.dir,
						backendFiles: ["convex/**/*.ts"],
						allowedBuilders: ALLOWED_BUILDERS,
						ignoreCallees: NON_ENDPOINT_CALLEES,
					},
				],
				"no-collect-in-mutation": [
					"error",
					{
						permissionBuilder: PERMISSION_BUILDER,
						kindBuilders: KIND_BUILDERS,
						chainMethods: CHAIN_METHODS,
					},
				],
			},
		},
		{
			files: ["src/**/*.{ts,tsx}"],
			rules: { "ambient-in-dts": "error" },
		},
		{
			files: ["src/**/*.{ts,tsx}", "convex/**/*.ts"],
			rules: {
				"boundaries-dependencies": [
					"error",
					{
						root: import.meta.dir,
						...BOUNDARY_SETTINGS,
						...boundaries.dependencies,
					},
				],
				"boundaries-no-unknown-files": [
					"error",
					{ root: import.meta.dir, ...BOUNDARY_SETTINGS },
				],
			},
		},
	],
});
