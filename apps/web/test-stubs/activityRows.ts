import type { TestConvex } from "convex-test";

import type { Doc } from "../convex/_generated/dataModel";
import type schema from "../convex/schema.ts";

import { activityRowShape } from "./activityRowShape.ts";

/** Every activityLog row, in the order it was written. */
export async function activityRows(
	backend: TestConvex<typeof schema>
): Promise<Doc<"activityLog">[]> {
	return backend.run((context) =>
		context.db.query("activityLog").order("asc").collect()
	);
}

/** The writer-facing shape of every activityLog row. */
export async function activityShapes(backend: TestConvex<typeof schema>) {
	const rows = await activityRows(backend);
	return rows.map((row) => activityRowShape(row));
}

/** The rows written since `before` was read with `activityRows`. */
export async function rowsAfter(
	backend: TestConvex<typeof schema>,
	before: readonly unknown[]
): Promise<Doc<"activityLog">[]> {
	const rows = await activityRows(backend);
	return rows.slice(before.length);
}
