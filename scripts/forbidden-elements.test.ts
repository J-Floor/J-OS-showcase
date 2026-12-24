import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const OXLINT_CONFIG = join(ROOT, "apps/web/.oxlintrc.json");
const DESIGN_SYSTEM_INDEX = join(ROOT, "packages/design-system/src/index.ts");

/** Names from elsewhere: an Ark part, and the app's own file input. */
const NOT_FROM_DESIGN_SYSTEM = new Set(["Field", "FileInput"]);

type OverrideRules = Record<string, unknown>;

function webOverrideRules(): OverrideRules {
	const config = Bun.JSONC.parse(readFileSync(OXLINT_CONFIG, "utf8")) as {
		overrides: { files?: string[]; rules?: OverrideRules }[];
	};
	const override = config.overrides.find((entry) =>
		entry.files?.includes("src/**/*.tsx")
	);
	if (override?.rules === undefined) {
		throw new Error("apps/web/.oxlintrc.json has no src/**/*.tsx override");
	}
	return override.rules;
}

/** Every string an entry's message can hold, found in the rule's options. */
function messagesOf(value: unknown): string[] {
	if (typeof value === "string") return [value];
	if (Array.isArray(value))
		return value.flatMap((entry) => messagesOf(entry));
	if (value !== null && typeof value === "object") {
		return Object.values(value).flatMap((entry) => messagesOf(entry));
	}
	return [];
}

/** The names the design system's index exports. */
function exportedNames(): Set<string> {
	const source = readFileSync(DESIGN_SYSTEM_INDEX, "utf8");
	return new Set(new Bun.Transpiler({ loader: "ts" }).scan(source).exports);
}

test("every component named in a forbid message is exported by the design system", () => {
	const exported = exportedNames();
	const missing: string[] = [];
	for (const message of messagesOf(webOverrideRules())) {
		for (const [, span] of message.matchAll(/`([^`]+)`/g)) {
			const root = span.split(".")[0] ?? span;
			// Only capitalised names are components; `role`, `Tooltip.Anchor`'s
			// parts and prose in backticks are checked by their first part.
			if (!/^[A-Z]/.test(root) || NOT_FROM_DESIGN_SYSTEM.has(root))
				continue;
			if (!exported.has(root)) missing.push(`${root} (in "${span}")`);
		}
	}
	expect(missing).toEqual([]);
});

test("the test sees the names it checks", () => {
	const exported = exportedNames();
	expect(exported.has("Input")).toBe(true);
	expect(exported.has("Sheet")).toBe(true);
	expect(exported.has("Tooltip")).toBe(true);
	expect(exported.has("NoSuchComponent")).toBe(false);
});
