import { expect, test } from "bun:test";

import data from "./chrome76.data.json" with { type: "json" };

type RestrictedProperty = {
	object?: string;
	property: string;
	message: string;
};

function restrictedProperties(config: unknown): RestrictedProperty[] {
	const { overrides } = config as {
		overrides: { rules: Record<string, unknown> }[];
	};
	return overrides.flatMap((override) => {
		const rule = override.rules["eslint/no-restricted-properties"] as
			| [string, ...RestrictedProperty[]]
			| undefined;
		if (rule === undefined) return [];
		const [, ...entries] = rule;
		return entries;
	});
}

/** The data entry as oxlint lists it: `owners` is test-setup only. */
const LINT_ENTRIES: RestrictedProperty[] = data.domApis.map(
	(api) =>
		Object.fromEntries(
			Object.entries(api).filter(([key]) => key !== "owners")
		) as RestrictedProperty
);

test("chrome76.json restricts every DOM API in the data file, with its message", async () => {
	const config: unknown = await Bun.file(
		`${import.meta.dir}/chrome76.json`
	).json();
	const listed = restrictedProperties(config);
	for (const entry of LINT_ENTRIES) {
		expect(listed).toContainEqual(entry);
	}
});
