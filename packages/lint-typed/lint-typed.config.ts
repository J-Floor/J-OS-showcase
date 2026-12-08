import { definePackage } from "./src/define.ts";

export const lintScope = definePackage({
	files: ["src/**/*.ts", "lint-typed.config.ts"],
});
