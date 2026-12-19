import { describe, expect, test } from "bun:test";

import {
	effectMachine,
	machine,
	refusingMachine,
	type NoContext,
} from "./index.ts";

type Shape = { kind: "a" } | { kind: "c" } | { kind: "d" };
type Trigger = { type: "ADD" } | { type: "STOP" };

const guarded = machine<Shape, Trigger>({ name: "guard" })
	.groups({ battery: ["c", "d"] })
	.on({
		a: "ignore",
		battery: {
			ADD: () => ({ kind: "a" }),
			STOP: "ignore",
		},
	});

describe("a group name is not a state", () => {
	test("transition from the group name throws like any unknown state", () => {
		expect(() =>
			guarded.transition({ kind: "battery" } as never, { type: "ADD" })
		).toThrow("Illegal guard transition battery -[ADD]->");
	});
});

describe("an unknown event on a row of rules is a bug", () => {
	test("toString on a member's row throws", () => {
		expect(() =>
			guarded.transition({ kind: "c" }, { type: "toString" } as never)
		).toThrow("Illegal guard transition c -[toString]->");
	});
});

describe("ignore keeps the state object", () => {
	test("effect machine returns the same state object", () => {
		const stepper = effectMachine<
			{ phase: "up" } | { phase: "down" },
			{ type: "NO" },
			NoContext,
			{ type: "log" },
			"phase"
		>({ name: "stepper", tag: "phase" }).on({
			up: "ignore",
			down: "ignore",
		});
		const up = { phase: "up" } as const;
		expect(stepper.transition(up, { type: "NO" }).state).toBe(up);
	});
});

describe("compile-time refusals", () => {
	test("a group may not be named after a state", () => {
		// @ts-expect-error a group named after a state
		machine<Shape, Trigger>({ name: "g" }).groups({ a: ["c"] });
	});

	test("a plain string state tag switches checking off", () => {
		// @ts-expect-error a string tag makes on() refuse
		machine<{ kind: string }, Trigger>({ name: "s" }).on({ x: "ignore" });
	});

	test("a plain string event type switches checking off", () => {
		// @ts-expect-error a string event type makes on() refuse
		machine<Shape, { type: string }>({ name: "e" }).on({
			a: "ignore",
			c: "ignore",
			d: "ignore",
		});
	});

	test("a misspelled event in a member's override row does not compile", () => {
		machine<Shape, Trigger>({ name: "m" })
			.groups({ battery: ["c", "d"] })
			.on({
				a: "ignore",
				// @ts-expect-error a misspelled event in a member's override row
				c: { NOPE: "ignore" },
				battery: { ADD: "ignore", STOP: "ignore" },
			});
	});

	test("an unknown next state from a group's rule does not compile", () => {
		machine<Shape, Trigger>({ name: "n" })
			.groups({ battery: ["c", "d"] })
			.on({
				a: "ignore",
				battery: {
					// @ts-expect-error an unknown next state from a group's rule
					ADD: () => ({ kind: "zzz" }),
					STOP: "ignore",
				},
			});
	});
});

describe("a refusing machine refuses what it does not know", () => {
	const door = refusingMachine<Shape, Trigger, NoContext, string>({
		name: "door",
		refuse: (state, event) => `${state.kind} refused ${event.type}`,
	})
		.groups({ battery: ["c", "d"] })
		.on({
			a: { ADD: () => "moved", STOP: "impossible" },
			battery: { ADD: () => "moved", STOP: "refuse" },
		});

	test("an unknown event, also one that is missing", () => {
		expect(
			door.transition({ kind: "a" }, { type: "toString" } as never)
		).toBe("a refused toString");
		expect(door.transition({ kind: "c" }, {} as never)).toBe(
			"c refused undefined"
		);
	});

	test("an unknown state, also a group's name", () => {
		for (const kind of ["nope", "battery"])
			expect(door.transition({ kind } as never, { type: "ADD" })).toBe(
				`${kind} refused ADD`
			);
	});

	test("a pair marked impossible still throws", () => {
		expect(() => door.transition({ kind: "a" }, { type: "STOP" })).toThrow(
			"Illegal door transition a -[STOP]->"
		);
	});
});

/** Narrows inside the `battery` branch only: the same read is a type error
 *  outside it. */
function kindOf(state: Shape) {
	if (guarded.isIn(state, "battery")) {
		const members: "c" | "d" = state.kind;
		return members;
	}
	// @ts-expect-error outside the branch the state may be a
	const outside: "c" | "d" = state.kind;
	return outside;
}

describe("isIn", () => {
	const twoGroups = machine<Shape, Trigger>({ name: "two" })
		.groups({ battery: ["c"], other: ["d"] })
		.on({
			a: "ignore",
			battery: { ADD: "ignore", STOP: "ignore" },
			other: { ADD: "ignore", STOP: "ignore" },
		});

	test("a member is in its group", () => {
		expect(guarded.isIn({ kind: "c" }, "battery")).toBe(true);
		expect(guarded.isIn({ kind: "d" }, "battery")).toBe(true);
	});

	test("a state outside every group is not in the group", () => {
		expect(guarded.isIn({ kind: "a" }, "battery")).toBe(false);
	});

	test("a state of another group is not in this group", () => {
		expect(twoGroups.isIn({ kind: "d" }, "battery")).toBe(false);
		expect(twoGroups.isIn({ kind: "d" }, "other")).toBe(true);
	});

	test("an unknown state is not in the group", () => {
		expect(guarded.isIn({ kind: "nope" } as never, "battery")).toBe(false);
	});

	test("narrows the state inside the branch only", () => {
		expect(kindOf({ kind: "c" })).toBe("c");
	});

	test("a group that does not exist does not compile", () => {
		// @ts-expect-error no such group
		guarded.isIn({ kind: "c" }, "nope");
	});
});
