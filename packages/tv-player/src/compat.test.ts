import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { describeChrome76Eslint } from "@j-os/config-eslint/chrome76.testing.ts";
import { describeChrome76Stylelint } from "@j-os/config-stylelint/chrome76.testing.ts";

const root = resolve(import.meta.dirname, "..");

it("lints through this package's own configs", () => {
	expect(existsSync(`${root}/eslint.config.js`)).toBe(true);
	expect(existsSync(`${root}/stylelint.config.js`)).toBe(true);
});
describeChrome76Eslint(root, "index.ts");
describeChrome76Stylelint(root);
