import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vitest";

const SOURCE = readFileSync(join(import.meta.dirname, "colour.scss"), "utf8");

test("every colour that follows the theme is declared on each themed element", () => {
	const themedRules = SOURCE.split("\n}").filter((rule) =>
		rule.includes(": light-dark(")
	);
	expect(themedRules).not.toHaveLength(0);
	for (const rule of themedRules) {
		expect(rule).toContain("\n:root,\n[data-theme] {\n");
	}
});
