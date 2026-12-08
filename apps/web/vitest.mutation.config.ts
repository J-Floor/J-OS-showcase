import { defineConfig } from "vitest/config";

import base from "./vite.config.ts";

// Mutation runs use only the tests aimed at the mutated modules, which keeps
// each mutant's test run short.
export default defineConfig((env) => {
	const config = base(env);
	return {
		...config,
		test: {
			...config.test,
			include: [
				"convex/**/*{door,Door,auth,Auth,role,Role,presence,Presence}*.test.ts",
				"src/lib/ability.test.tsx",
			],
		},
	};
});
