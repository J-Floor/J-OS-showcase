import { describe, expect, it } from "vitest";

import { booggMachine, type BooggEvent, type BooggState } from "./boogg.ts";

const burning: BooggState = { kind: "burning", dueIn: 5 };
const headless: BooggState = { kind: "headless" };
const relit: BooggState = { kind: "relit", dueIn: 12 };

const tick: BooggEvent = { type: "tick", seconds: 1 };
const press: BooggEvent = { type: "press", dueIn: 11 };

/** Every state and event, with what each must become. */
const table: [string, BooggState, BooggEvent, BooggState][] = [
	["burning, tick, time left", burning, tick, { kind: "burning", dueIn: 4 }],
	["burning, tick, time up", burning, { type: "tick", seconds: 5 }, headless],
	["burning, press", burning, press, { kind: "relit", dueIn: 11 }],
	["headless, tick", headless, tick, headless],
	["headless, press", headless, press, { kind: "relit", dueIn: 11 }],
	["relit, tick, time left", relit, tick, { kind: "burning", dueIn: 11 }],
	["relit, tick, time up", relit, { type: "tick", seconds: 12 }, headless],
	["relit, press", relit, press, { kind: "relit", dueIn: 11 }],
];

describe("the Böögg's stages", () => {
	it.each(table)("%s", (_name, state, event, next) => {
		expect(booggMachine.transition(state, event)).toEqual(next);
	});

	it("goes headless only when the time it was given runs out", () => {
		const almost = booggMachine.transition(burning, {
			type: "tick",
			seconds: 4.9,
		});
		expect(almost).toMatchObject({ kind: "burning" });
		expect(almost).toHaveProperty("dueIn");
		expect(
			booggMachine.transition(burning, { type: "tick", seconds: 5 })
		).toEqual(headless);
	});
});
