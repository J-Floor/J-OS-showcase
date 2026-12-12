import type { TestConvex } from "convex-test";

import type schema from "../convex/schema.ts";

/** The jobs convex-test is still holding: each row's function name and args. */
export function scheduledJobs(backend: TestConvex<typeof schema>) {
	return backend.run((context) =>
		context.db.system.query("_scheduled_functions").collect()
	);
}
