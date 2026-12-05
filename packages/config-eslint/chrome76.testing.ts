import { ESLint } from "eslint";
import { chrome76DomApis } from "./chrome76.js";

/** Linting real code through the real config takes seconds the first time. */
const TIMEOUT_MS = 60_000;

/**
 * The shared Chrome 76 ESLint suite of a TV package (call it from the package's
 * compat.test.ts; vitest globals). `root` is the package directory; `entry` is
 * an existing src file the fixture code is linted as, so the real config and its
 * type-aware parser apply.
 */
export function describeChrome76Eslint(root: string, entry: string): void {
	async function lintTs(code: string): Promise<string[]> {
		const eslint = new ESLint({ cwd: root });
		const results = await eslint.lintText(code, {
			filePath: `${root}/src/${entry}`,
		});
		return (results[0]?.messages ?? []).map(
			(message) => `${message.ruleId ?? ""}: ${message.message}`
		);
	}
	const fires = (messages: string[], rule: string) =>
		messages.some((message) => message.startsWith(rule));

	describe("Chrome 76 ESLint", () => {
		it(
			"compat/compat flags an API the target lacks and nothing polyfills",
			async () => {
				expect(await lintTs("new Intl.Segmenter();\n")).toContain(
					"compat/compat: Intl.Segmenter() is not supported in Chrome 76"
				);
			},
			TIMEOUT_MS
		);

		// The build polyfills these (core-js), so lint must agree with it.
		it.each([
			"Object.hasOwn({}, 'a');",
			"await Promise.any([]);",
			"structuredClone({});",
			"[].at(0);",
			"''.replaceAll('a', 'b');",
		])(
			"does not report the polyfilled %s",
			async (code) => {
				expect(fires(await lintTs(`${code}\n`), "compat/compat")).toBe(
					false
				);
			},
			TIMEOUT_MS
		);

		// Each API below is one nothing polyfills and compat/compat does not know.
		// If a plugin upgrade starts reporting one, the second assertion fails: drop
		// its entry from chrome76.js.
		it.each([
			"document.body.replaceChildren();",
			"AbortSignal.timeout(1);",
			"AbortSignal.any([]);",
			'document.createElement("dialog").showModal();',
			'document.createElement("form").requestSubmit();',
			"document.startViewTransition(() => {});",
			"globalThis.crypto.randomUUID();",
		])(
			"the hand-kept ban fires and compat/compat stays silent: %s",
			async (code) => {
				const messages = await lintTs(`${code}\n`);
				expect(fires(messages, "no-restricted-properties")).toBe(true);
				expect(fires(messages, "compat/compat")).toBe(false);
			},
			TIMEOUT_MS
		);

		// This package's no-restricted-properties list replaces the shared one, so
		// it must repeat the shared bans.
		it.each(["_unsafeUnwrap", "_unsafeUnwrapErr"])(
			"keeps the shared ban on %s",
			async (method) => {
				const code = `declare const result: { ${method}(): number };\nresult.${method}();\n`;
				expect(
					fires(await lintTs(code), "no-restricted-properties")
				).toBe(true);
			},
			TIMEOUT_MS
		);

		it.each(
			chrome76DomApis.flatMap(({ owners, property }) =>
				owners.map((owner) => [owner, property] as const)
			)
		)("the test setup removes %s.%s", (owner, property) => {
			const target = owner
				.split(".")
				.reduce<unknown>(
					(value, key) =>
						(value as Record<string, unknown> | undefined)?.[key],
					globalThis
				);
			// An owner this test runtime does not have has nothing to remove.
			if (target === undefined) return;
			expect(
				(target as Record<string, unknown>)[property]
			).toBeUndefined();
		});
	});
}
