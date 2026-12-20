import type { TestConvex } from "convex-test";

import type { Doc } from "../convex/_generated/dataModel";
import type schema from "../convex/schema.ts";

/** A stored lock row, as the 10-minute door poll leaves it: healthy and
 *  responding unless the test says otherwise, with no slot unless it passes
 *  one. Pass only the fields the test reads. */
export async function storeLockFault(
	backend: TestConvex<typeof schema>,
	row: Partial<Omit<Doc<"lockFaults">, "_id" | "_creationTime">> = {}
): Promise<void> {
	await backend.run((context) =>
		context.db.insert("lockFaults", {
			lockId: "up",
			name: "J Floor City - Upstairs",
			fault: { phase: "healthy" },
			responding: true,
			...row,
		})
	);
}
