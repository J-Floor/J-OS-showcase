import { describe, expect, it } from "vitest";

import {
	choices,
	initialState,
	type OptionEvent,
	type Options,
	type OptionsState,
	transition,
} from "./optionsMachine.ts";

function inState(options: Options): OptionsState {
	return { kind: "choosing", options };
}
const moved = inState({ space: "c", backers: "b", events: "b" });

const validSelects = Object.entries(choices).flatMap(([section, options]) =>
	options.map((option) => ({ section, option }))
);

describe("optionsMachine select", () => {
	it.each([initialState, moved])(
		"sets every valid option from %j",
		(from) => {
			for (const { section, option } of validSelects) {
				const next = transition(from, {
					type: "select",
					section,
					option,
				});
				expect(next).toEqual({
					...from,
					options: { ...from.options, [section]: option },
				});
			}
		}
	);

	it.each<[string, OptionEvent]>([
		["unknown section", { type: "select", section: "nope", option: "a" }],
		[
			"inherited key as section",
			{ type: "select", section: "toString", option: "a" },
		],
		["unknown option", { type: "select", section: "space", option: "z" }],
		[
			"option valid only elsewhere",
			{ type: "select", section: "events", option: "c" },
		],
	])("keeps the same state for %s", (_name, event) => {
		expect(transition(moved, event)).toBe(moved);
	});
});

describe("optionsMachine load", () => {
	it.each<[string, string, Options]>([
		[
			"two sections",
			"?options&space=c&events=b",
			{ space: "c", backers: "a", events: "b" },
		],
		[
			"all sections",
			"?space=b&backers=b&events=b",
			{
				space: "b",
				backers: "b",
				events: "b",
			},
		],
		[
			"a valid and an unknown value",
			"?space=c&events=z",
			{
				space: "c",
				backers: "a",
				events: "a",
			},
		],
	])("applies %s", (_name, search, expected) => {
		expect(transition(initialState, { type: "load", search })).toEqual(
			inState(expected)
		);
	});

	it.each(["?space=z", "", "?options", "?other=a"])(
		"leaves %j unchanged",
		(search) => {
			expect(transition(moved, { type: "load", search })).toEqual(moved);
			expect(transition(initialState, { type: "load", search })).toEqual(
				initialState
			);
		}
	);
});
