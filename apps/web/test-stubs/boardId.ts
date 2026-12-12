import type { TestConvex } from "convex-test";

import type { Id } from "../convex/_generated/dataModel";
import type schema from "../convex/schema.ts";

/** The `people` id of the seeded person with `email` (the board member by
 *  default). Throws when the test did not seed that person. */
export async function boardId(
	backend: TestConvex<typeof schema>,
	email = "board@example.com"
): Promise<Id<"people">> {
	return backend.run(async (context) => {
		const person = await context.db
			.query("people")
			.withIndex("by_email", (range) => range.eq("email", email))
			.unique();
		if (!person) throw new Error(`no person seeded for ${email}`);
		return person._id;
	});
}
