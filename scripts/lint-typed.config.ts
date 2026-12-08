import { definePackage } from "@j-os/lint-typed/define";

export const lintScope = definePackage({
	files: ["**/*.ts"],
	groups: [
		{
			files: ["**/*.ts"],
			rules: { "no-inline-style": "off", "no-cast-to-object": "off" },
		},
	],
});
