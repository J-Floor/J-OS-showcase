import { expect, test } from "bun:test";

import { toMermaid } from "./diagram.ts";

test("toMermaid shows every state, with dots replaced in ids, and each edge", () => {
	expect(
		toMermaid(["idle", "x.y"], [{ from: "idle", to: "x.y", event: "GO" }])
	).toBe(
		[
			"stateDiagram-v2",
			'    state "idle" as idle',
			'    state "x.y" as x_y',
			"    idle --> x_y: GO",
		].join("\n")
	);
});
