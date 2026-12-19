import { convexTest } from "convex-test";
import { expect, it } from "vitest";

import { internal } from "../_generated/api";
import schema from "../schema.ts";

const modules = import.meta.glob("/convex/**/*.*s");

it("deletes only the retired door alert rows, and nothing on a dry run", async () => {
	const backend = convexTest(schema, modules);
	for (const key of ["door-online", "door-unresponsive", "door:1"])
		await backend.mutation(internal.opsAlerts.claim, {
			key,
			fingerprint: "check",
		});
	const clear = internal.legacy.retiredDoorAlerts.clear;
	const retired = { deleted: ["door-online", "door-unresponsive"] };
	expect(await backend.mutation(clear, { dryRun: true })).toEqual(retired);
	expect(await backend.mutation(clear, {})).toEqual(retired);
	expect(await backend.mutation(clear, { dryRun: true })).toEqual({
		deleted: [],
	});
	const rows = await backend.run((context) =>
		context.db.query("opsAlerts").collect()
	);
	expect(rows.map((row) => row.key)).toEqual(["door:1"]);
});
