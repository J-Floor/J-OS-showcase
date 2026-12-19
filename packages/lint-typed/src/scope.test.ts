/**
 * The repo's lint scope as the runner resolves it: every package's
 * lint-typed.config.ts loaded (scope.ts) and handed to `tsrs-lint jos
 * resolve`, which prints the linted files and the payload a file gets.
 */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { ROOT } from "./constants.ts";
import { resolveBinary } from "./run.ts";
import { scopeDocument } from "./scope.ts";

const WEB_ROOT = join(ROOT, "apps/web");
const WEB_CONSUMERS = "apps/web/convex/lib/result.ts";
const SONAR_RULE = "no-ignored-return";

type RuleEntry = { name: string; options?: unknown };
type Resolved = {
	files: string[];
	typed: string[];
	payload: { configs: { file_paths: string[]; rules: RuleEntry[] }[] };
};

const resolvedBinary = await resolveBinary(
	ROOT,
	"tsrs-lint",
	process.env,
	console.warn
);
const binary = resolvedBinary._unsafeUnwrap();
const loaded = await scopeDocument(ROOT);
const document = JSON.stringify(loaded._unsafeUnwrap());

/** What `tsrs-lint jos resolve` prints for the repo-relative files. */
function resolveFiles(files: string[]): {
	exitCode: number;
	resolved: Resolved;
} {
	const child = Bun.spawnSync(
		[binary, "jos", "resolve", "--root", ROOT, ...files],
		{ stdin: new TextEncoder().encode(document), stderr: "inherit" }
	);
	return {
		exitCode: child.exitCode,
		resolved: JSON.parse(child.stdout.toString()) as Resolved,
	};
}

const scope = resolveFiles([]).resolved;
const entries = new Map<string, RuleEntry[]>();

/** The payload entry for one file: its rules, with their options. */
function entryFor(file: string): RuleEntry[] {
	const known = entries.get(file);
	if (known !== undefined) return known;
	const rules = resolveFiles([file]).resolved.payload.configs.flatMap(
		(config) => config.rules
	);
	entries.set(file, rules);
	return rules;
}

/** The rule names enabled for one file, as the payload sends them. */
function rulesFor(file: string): string[] {
	return entryFor(file).map((rule) => rule.name);
}

/** The option value a rule gets for one file, or undefined when it is off. */
function optionsFor(file: string, rule: string): unknown {
	const entry = entryFor(file).find((candidate) => candidate.name === rule);
	return entry === undefined ? undefined : (entry.options ?? true);
}

/** The expected rules that `names` lacks, so a failure names them. */
function missingFrom(names: string[], expected: string[]): string[] {
	return expected.filter((rule) => !names.includes(rule));
}

/** The rules that `names` has, out of `forbidden`. */
function presentFrom(names: string[], forbidden: string[]): string[] {
	return forbidden.filter((rule) => names.includes(rule));
}

describe("the repo's lint scope", () => {
	test("lints the package files and leaves out ignored ones", () => {
		expect(
			scope.files.some((file) => file.startsWith("apps/web/src/"))
		).toBe(true);
		expect(scope.files).not.toContain("apps/web/convex/_generated/api.ts");
		expect(scope.files).not.toContain(
			"packages/design-system/src/Button.demo.tsx"
		);
		expect(scope.files).not.toContain(
			"packages/design-system/demo/vite.config.ts"
		);
	});

	test("lints the lint-typed package and the root scripts", () => {
		expect(scope.files).toContain("packages/lint-typed/src/cli.ts");
		expect(scope.files).toContain("scripts/agent-guard.ts");
	});
});

describe("RULE GROUPS for the web app", () => {
	test("gives must-use-result to ordinary linted source", () => {
		expect(rulesFor("apps/web/src/modules/community/x.ts")).toContain(
			"must-use-result"
		);
	});

	test("gives no must-use-result to test files", () => {
		expect(
			rulesFor("apps/web/src/modules/community/x.test.ts")
		).not.toContain("must-use-result");
		expect(rulesFor("apps/web/test-stubs/helpers.ts")).not.toContain(
			"must-use-result"
		);
	});

	test("still gives the sonar rules to test files", () => {
		expect(rulesFor("apps/web/src/modules/community/x.test.ts")).toContain(
			SONAR_RULE
		);
	});

	test("passes the web consumer options to apps/web src and convex", () => {
		expect(
			optionsFor("apps/web/convex/lib/other.ts", "must-use-result")
		).toEqual({
			consumers: expect.objectContaining({
				[WEB_CONSUMERS]: ["unwrap", "unwrapLogged"],
			}) as unknown,
			resolverFile: "apps/web/src/lib/withTimeout.ts",
		});
	});

	test("gives no rules at all to a file outside the linted folders", () => {
		expect(rulesFor("apps/web/public/sw-helper.js")).toEqual([]);
	});

	test("the web emails drop the inline-style ban and the solid rules", () => {
		const names = rulesFor("apps/web/emails/welcome.tsx");
		expect(
			presentFrom(names, ["no-inline-style", "solid-reactivity"])
		).toEqual([]);
		expect(
			missingFrom(names, [
				"no-try",
				"no-cast-to-object",
				"must-use-result",
			])
		).toEqual([]);
	});

	test("data-morph attributes are banned in web src and convex, not emails", () => {
		expect(rulesFor("apps/web/src/modules/community/x.ts")).toContain(
			"no-data-morph-attribute"
		);
		expect(rulesFor("apps/web/convex/tasks.ts")).toContain(
			"no-data-morph-attribute"
		);
		expect(rulesFor("apps/web/emails/welcome.tsx")).not.toContain(
			"no-data-morph-attribute"
		);
	});

	test("no-collect-in-mutation covers web convex and not its tests", () => {
		expect(rulesFor("apps/web/convex/tasks.ts")).toContain(
			"no-collect-in-mutation"
		);
		expect(rulesFor("apps/web/convex/tasks.test.ts")).not.toContain(
			"no-collect-in-mutation"
		);
	});

	test("ambient-in-dts covers web src", () => {
		expect(rulesFor("apps/web/src/modules/community/x.ts")).toContain(
			"ambient-in-dts"
		);
		expect(rulesFor("apps/web/convex/tasks.ts")).not.toContain(
			"ambient-in-dts"
		);
	});

	test("the boundaries rules get the absolute web root and the policies", () => {
		const options = optionsFor(
			"apps/web/src/modules/community/x.ts",
			"boundaries-dependencies"
		);
		expect(options).toMatchObject({ root: WEB_ROOT });
		expect(options).toHaveProperty("policies");
		expect(options).toHaveProperty("elements");
		expect(rulesFor("apps/web/convex/tasks.ts")).toContain(
			"boundaries-no-unknown-files"
		);
	});

	test("the thin-view rules check web src against the absolute web root", () => {
		const view = "apps/web/src/modules/community/x.ts";
		expect(rulesFor(view)).toContain("no-domain-decisions");
		expect(rulesFor(view)).toContain("no-client-transactions");
		expect(optionsFor(view, "no-domain-decisions")).toEqual({
			root: WEB_ROOT,
			viewFiles: ["src/**/*.{ts,tsx}"],
			domainSources: ["convex/**"],
		});
		expect(optionsFor(view, "no-client-transactions")).toMatchObject({
			root: WEB_ROOT,
			viewFiles: ["src/**/*.{ts,tsx}"],
			mutationCallees: expect.arrayContaining([
				"mutate",
				"remove",
			]) as unknown,
		});
	});

	test("the view, gated and collect scopes skip only *.test.* files, as the main config did", () => {
		expect(rulesFor("apps/web/src/test/helper.ts")).toContain(
			"no-domain-decisions"
		);
		expect(rulesFor("apps/web/convex/tasks.test.ts")).not.toContain(
			"gated-endpoints"
		);
	});

	test("gated-endpoints checks web convex with the shared builder names", () => {
		const convex = "apps/web/convex/tasks.ts";
		expect(rulesFor(convex)).toContain("gated-endpoints");
		expect(optionsFor(convex, "gated-endpoints")).toEqual({
			root: WEB_ROOT,
			backendFiles: ["convex/**/*.ts"],
			allowedBuilders: [
				"can",
				"gatedInHandler",
				"publicEndpoint",
				"internalQuery",
				"internalMutation",
				"internalAction",
				"httpAction",
			],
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
		});
	});

	test("no-collect-in-mutation passes the permission, kind and chain builder names", () => {
		expect(
			optionsFor("apps/web/convex/tasks.ts", "no-collect-in-mutation")
		).toEqual({
			permissionBuilder: "can",
			kindBuilders: ["gatedInHandler", "publicEndpoint"],
			chainMethods: {
				query: "asQuery",
				mutation: "asMutation",
				action: "asAction",
			},
		});
	});
});

describe("the other packages", () => {
	test("no-backend-id-access covers design-system src but not its tests", () => {
		expect(
			rulesFor("packages/design-system/src/components/Button/index.tsx")
		).toContain("no-backend-id-access");
		expect(
			rulesFor(
				"packages/design-system/src/components/Button/Button.test.tsx"
			)
		).not.toContain("no-backend-id-access");
	});

	test("compat runs on the TV source with Chrome 76 options and the build polyfills", () => {
		expect(optionsFor("apps/tv/src/main.ts", "compat")).toMatchObject({
			targets: { chrome: 76 },
			polyfills: expect.any(Array) as unknown,
		});
		expect(rulesFor("apps/web/src/x.ts")).not.toContain("compat");
	});

	test("scripts keep try and throw but not the style or cast bans", () => {
		const names = rulesFor("scripts/agent-guard.ts");
		expect(missingFrom(names, ["no-try", "no-throw"])).toEqual([]);
		expect(
			presentFrom(names, ["no-inline-style", "no-cast-to-object"])
		).toEqual([]);
	});

	test("try and throw are banned in ordinary source and off in tests", () => {
		const source = rulesFor("apps/web/src/modules/community/x.ts");
		expect(
			missingFrom(source, [
				"no-try",
				"no-throw",
				"no-inline-style",
				"no-cast-to-object",
			])
		).toEqual([]);
		const tests = rulesFor("apps/web/src/x.test.ts");
		expect(presentFrom(tests, ["no-try", "no-throw"])).toEqual([]);
		expect(
			missingFrom(tests, ["no-inline-style", "no-cast-to-object"])
		).toEqual([]);
	});
});

describe("the rules every linted file gets", () => {
	test("the six unicorn rules run on every linted file, tests included, with the repo options", () => {
		const names = rulesFor("apps/web/src/x.test.ts");
		expect(
			missingFrom(names, [
				"unicorn-name-replacements",
				"unicorn-no-break-in-nested-loop",
				"unicorn-no-declarations-before-early-exit",
				"unicorn-no-unreadable-for-of-expression",
				"unicorn-prefer-combined-guards",
				"unicorn-prefer-early-return",
			])
		).toEqual([]);
		expect(
			optionsFor(
				"apps/web/src/modules/community/x.ts",
				"unicorn-name-replacements"
			)
		).toMatchObject({ allowList: { Doc: true } });
	});

	test("unicorn-consistent-boolean-name runs on every linted file with its options", () => {
		expect(rulesFor("apps/web/src/x.test.ts")).toContain(
			"unicorn-consistent-boolean-name"
		);
		expect(rulesFor("scripts/x.ts")).toContain(
			"unicorn-consistent-boolean-name"
		);
		expect(
			optionsFor(
				"apps/web/src/modules/community/x.ts",
				"unicorn-consistent-boolean-name"
			)
		).toEqual({
			checkVariables: "always",
			checkArguments: "always",
			checkFunctions: "prohibit",
			checkMethods: "never",
			checkFields: "never",
			ignore: ["^confirm$"],
			wrappers: {},
		});
	});

	test("the rest of the sonar table runs on every linted file, with its options", () => {
		const names = rulesFor("apps/web/src/x.test.ts");
		expect(
			missingFrom(names, [
				"no-clear-text-protocols",
				"no-invariant-returns",
				"super-linear-regex",
				"slow-regex",
				"testing-library-query-assertion",
				"weak-ssl",
			])
		).toEqual([]);
		const source = "apps/web/src/modules/community/x.ts";
		expect(optionsFor(source, "max-switch-cases")).toEqual({ maximum: 30 });
		expect(optionsFor(source, "regex-complexity")).toEqual({
			threshold: 20,
		});
		expect(optionsFor(source, "no-identical-functions")).toEqual({
			minLines: 3,
		});
	});

	test("disable-enable-pair runs on every linted file, allowing whole-file disables", () => {
		expect(rulesFor("apps/web/src/x.test.ts")).toContain(
			"disable-enable-pair"
		);
		expect(rulesFor("scripts/x.ts")).toContain("disable-enable-pair");
		expect(
			optionsFor(
				"apps/web/src/modules/community/x.ts",
				"disable-enable-pair"
			)
		).toEqual({ allowWholeFile: true });
	});

	test("the JavaScript files the lint scripts lint get the typed rules", () => {
		for (const file of [
			"apps/web/scripts/gen-icons.mjs",
			"apps/landing-page/scripts/prerender.mjs",
			"packages/config-vite/index.js",
		]) {
			expect(rulesFor(file)).toContain("must-use-result");
			expect(rulesFor(file)).toContain(SONAR_RULE);
		}
	});
});

describe("the required files", () => {
	test("every file a rule option names exists, so the scope resolves", () => {
		expect(resolveFiles([]).exitCode).toBe(0);
	});
});

describe("the typed rule names", () => {
	test("hold every rule a group sets, and no oxlint-only rule", () => {
		expect(scope.typed).toContain("must-use-result");
		expect(scope.typed).toContain("no-floating-promises");
		expect(scope.typed).not.toContain("no-console");
	});
});
