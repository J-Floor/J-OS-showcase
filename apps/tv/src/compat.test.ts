import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { describeChrome76Oxlint } from "@j-os/config-oxlint/chrome76.testing.ts";
import { describeChrome76Stylelint } from "@j-os/config-stylelint/chrome76.testing.ts";

const root = resolve(import.meta.dirname, "..");

it("lints through this package's own configs", () => {
	expect(existsSync(`${root}/.oxlintrc.json`)).toBe(true);
	expect(existsSync(`${root}/stylelint.config.js`)).toBe(true);
});
describeChrome76Oxlint(root);
describeChrome76Stylelint(root);
