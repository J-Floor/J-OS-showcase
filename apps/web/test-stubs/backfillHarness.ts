import type { convexTest } from "convex-test";
import type { WithoutSystemFields } from "convex/server";

import type { Doc, Id } from "../convex/_generated/dataModel";
import type { MutationCtx } from "../convex/_generated/server";

type Backend = ReturnType<typeof convexTest>;
export type ActivityInsert = WithoutSystemFields<Doc<"activityLog">>;

/** Inserts one person and returns their id, for rows to point at. */
async function insertPerson(
	context: MutationCtx
): Promise<Id<"people">> {
	return context.db.insert("people", {
		email: "ada@example.com",
		firstName: "Ada",
		lastName: "Example",
		tier: "member",
		stage: "active",
		stageSince: 0,
	});
}

/** Seeds one person, then `count` activity rows, each built by `rowAt` from its
 *  index and the person's id. */
export async function seedRows(
	context: MutationCtx,
	count: number,
	rowAt: (index: number, personId: Id<"people">) => ActivityInsert
): Promise<void> {
	const personId = await insertPerson(context);
	for (let index = 0; index < count; index++)
		await context.db.insert("activityLog", rowAt(index, personId));
}

/** Every scheduled run of the named function, straight off the system table. */
export async function scheduledRunsOf(backend: Backend, name: string) {
	const all = await backend.run((context) =>
		context.db.system.query("_scheduled_functions").collect()
	);
	return all.filter((job) => job.name === name);
}
