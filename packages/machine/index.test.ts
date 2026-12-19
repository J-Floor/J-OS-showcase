import { describe, expect, test } from "bun:test";

import {
	effectMachine,
	machine,
	refusingMachine,
	type NoContext,
} from "./index.ts";
type Shape =
	| { kind: "a" }
	| { kind: "b"; n: number }
	| { kind: "c" | "d"; n: number };
type Trigger = { type: "ADD"; by: number } | { type: "STOP" | "BOOM" };
const demo = machine<Shape, Trigger>({ name: "demo" })
	.groups({ pair: ["c", "d"] })
	.on({
		a: {
			ADD: (_state, event) => ({ kind: "b", n: event.by }),
			STOP: "ignore",
			BOOM: "impossible",
		},
		b: "ignore",
		pair: {
			ADD: (state, event) => ({ ...state, n: state.n + event.by }),
			STOP: () => ({ kind: "a" }),
			BOOM: "ignore",
		},
		d: { STOP: (state) => ({ kind: "b", n: state.n }) },
	});
test("dispatch", () => {
	expect(demo.transition({ kind: "a" }, { type: "ADD", by: 2 })).toEqual({
		kind: "b",
		n: 2,
	});
	expect(
		demo.transition({ kind: "c", n: 1 }, { type: "ADD", by: 2 })
	).toEqual({
		kind: "c",
		n: 3,
	});
	expect(demo.transition({ kind: "c", n: 1 }, { type: "STOP" })).toEqual({
		kind: "a",
	});
	expect(demo.transition({ kind: "d", n: 1 }, { type: "STOP" })).toEqual({
		kind: "b",
		n: 1,
	});
	const bState: Shape = { kind: "b", n: 1 };
	expect(demo.transition(bState, { type: "STOP" })).toBe(bState);
	expect(() => demo.transition({ kind: "a" }, { type: "BOOM" })).toThrow(
		"Illegal demo transition a -[BOOM]->"
	);
	expect(() =>
		demo.transition({ kind: "toString" } as never, { type: "STOP" })
	).toThrow("Illegal");
});
test("two groups", () => {
	expect(() =>
		machine<Shape, Trigger>({ name: "x" })
			.groups({ p: ["c"], q: ["c"] })
			.on(null as never)
	).toThrow("x: c is in two groups");
});
type Phase = { phase: "up" } | { phase: "down"; since?: number };
test("tag, context, effects", () => {
	const effects = effectMachine<
		Phase,
		{ type: "GO" } | { type: "NO" },
		{ now: number },
		{ type: "log" },
		"phase"
	>({ name: "p", tag: "phase" }).on({
		up: {
			GO: (_state, _event, context) => ({
				state: { phase: "down", since: context.now },
				effects: [{ type: "log" }],
			}),
			NO: "ignore",
		},
		down: "ignore",
	});
	expect(
		effects.transition({ phase: "up" }, { type: "GO" }, { now: 5 })
	).toEqual({
		state: { phase: "down", since: 5 },
		effects: [{ type: "log" }],
	});
	expect(
		effects.transition({ phase: "up" }, { type: "NO" }, { now: 5 })
	).toEqual({
		state: { phase: "up" },
		effects: [],
	});
});
test("refuse", () => {
	const refuser = refusingMachine<
		{ kind: "x.y" | "z.y" },
		{ type: "GO" } | { type: "NO" },
		NoContext,
		string
	>({
		name: "r",
		refuse: (state, event) => `${state.kind} no ${event.type}`,
	}).on({
		"x.y": { GO: () => "ok", NO: "refuse" },
		"z.y": "refuse",
	});
	expect([
		refuser.transition({ kind: "x.y" }, { type: "GO" }),
		refuser.transition({ kind: "z.y" }, { type: "GO" }),
	]).toEqual(["ok", "z.y no GO"]);
});
// Record state with a status, and a generic machine.
type PS<Row> = { status: "idle" | "loading"; rows: Row[] };
function pager<Row>() {
	return effectMachine<
		PS<Row>,
		{ type: "landed"; rows: Row[] } | { type: "request" },
		NoContext,
		{ type: "fetch" },
		"status"
	>({ name: "pager", tag: "status" }).on({
		idle: {
			request: (state) => ({
				state: { ...state, status: "loading" },
				effects: [{ type: "fetch" }],
			}),
			landed: "ignore",
		},
		loading: {
			landed: (state, event) => ({
				state: {
					...state,
					status: "idle",
					rows: [...state.rows, ...event.rows],
				},
				effects: [],
			}),
			request: "ignore",
		},
	});
}
test("generic", () => {
	expect(
		pager<number>().transition(
			{ status: "loading", rows: [1] },
			{ type: "landed", rows: [2] }
		).state
	).toEqual({ status: "idle", rows: [1, 2] });
});
describe("compile errors", () => {
	test("are reported", () => {
		const tested = machine<Shape, Trigger>({ name: "t" });
		tested.on({
			// @ts-expect-error a forgotten event
			a: { ADD: "ignore", STOP: "ignore" },
			b: "ignore",
			c: "ignore",
			d: "ignore",
		});
		// @ts-expect-error a forgotten state
		tested.on({ a: "ignore", b: "ignore", c: "ignore" });
		tested.on({
			a: {
				ADD: "ignore",
				STOP: "ignore",
				BOOM: "ignore",
				// @ts-expect-error a misspelled event
				NOPE: "ignore",
			},
			b: "ignore",
			c: "ignore",
			d: "ignore",
		});
		tested.on({
			// @ts-expect-error an unknown next state
			a: { ADD: () => ({ kind: "zzz" }), STOP: "ignore", BOOM: "ignore" },
			b: "ignore",
			c: "ignore",
			d: "ignore",
		});
		// @ts-expect-error an unknown group member
		tested.groups({ g: ["nope"] });
		tested.groups({ g: ["c", "d"] }).on({
			a: "ignore",
			b: "ignore",
			// @ts-expect-error a group that forgets an event
			g: { ADD: "ignore" },
		});
		// @ts-expect-error "refuse" without a refusal
		tested.on({ a: "refuse", b: "ignore", c: "ignore", d: "ignore" });
		// @ts-expect-error a tag other than kind has to be named
		machine<Phase, { type: "GO" }, NoContext, "phase">({ name: "p" });
	});
});
