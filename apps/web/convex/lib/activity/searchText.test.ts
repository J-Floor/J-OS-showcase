import { describe, expect, it } from "vitest";

import { KIND_WORDS, searchTextOf } from "./searchText.ts";

const ADA = { firstName: "Ada", lastName: "Example" };
const GRACE = { firstName: "Grace", lastName: "Sample" };

describe("searchTextOf", () => {
	it.each([
		{
			name: "a door unlock with no label, person or actor",
			row: { kind: "door.unlock" as const },
			names: {},
			expected: "door unlock unlocked",
		},
		{
			name: "a label, lower-cased, after the kind's words",
			row: { kind: "perk.created" as const, label: "Cloud Credits" },
			names: {},
			expected: "perk created added cloud credits",
		},
		{
			name: "the person's full name, never their email",
			row: { kind: "visitor.registered" as const },
			names: { person: { ...ADA, email: "ada@example.com" } },
			expected: "registered visitor ada example",
		},
		{
			name: "the actor's full name",
			row: { kind: "person.note_added" as const },
			names: { actor: GRACE },
			expected: "added note grace sample",
		},
		{
			name: "a word that several parts share, once",
			row: { kind: "door.lock" as const, label: "Door" },
			names: {},
			expected: "door lock locked",
		},
		{
			name: "the person and the actor together",
			row: { kind: "task.updated" as const, label: "Fix sign-in" },
			names: { person: ADA, actor: GRACE },
			expected:
				"task edited updated fix sign-in ada example grace sample",
		},
		{
			name: "an empty label as no words",
			row: { kind: "event.deleted" as const, label: "" },
			names: {},
			expected: "event deleted removed",
		},
	])("builds the text for $name", ({ row, names, expected }) => {
		expect(searchTextOf(row, names)).toBe(expected);
	});

	it("drops a word repeated within one part or across parts", () => {
		const text = searchTextOf(
			{ kind: "person.step", label: "Ada step" },
			{ actor: { firstName: "Ada", lastName: "Step" } }
		);
		const words = text.split(" ");
		expect(new Set(words).size).toBe(words.length);
		expect(words).toContain("ada");
	});

	it("never includes an actor left out of the names (an erased actor)", () => {
		const text = searchTextOf(
			{ kind: "person.transition", label: "Ada" },
			{ person: ADA }
		);
		expect(text).not.toContain("grace");
		expect(text).toContain("ada example");
	});

	it("is always lower-case", () => {
		const text = searchTextOf(
			{ kind: "door.override", label: "FRONT Door" },
			{ person: { firstName: "MIA", lastName: "Q" } }
		);
		// oxlint-disable-next-line eslint/no-restricted-properties -- the test checks the stored search text, which is data, not UI text
		expect(text).toBe(text.toLowerCase());
	});
});

describe("the words a row's details show", () => {
	it.each([
		{
			name: "a field edit's field label",
			row: {
				kind: "person.field_edit" as const,
				details: {
					type: "fieldEdit" as const,
					field: "venture.fundingStage",
				},
			},
			expected: "edited changed field funding stage",
		},
		{
			name: "an email's template label",
			row: {
				kind: "person.email" as const,
				details: { type: "email" as const, template: "expiry" },
			},
			expected: "email sent guest access ending",
		},
		{
			name: "an onboarding step's label",
			row: {
				kind: "person.step" as const,
				details: { type: "step" as const, stepId: "document" },
			},
			expected: "completed step the agreement",
		},
		{
			name: "a failed door outcome",
			row: {
				kind: "door.unlock" as const,
				outcome: "failed" as const,
			},
			expected: "door unlock unlocked failed",
		},
		{
			name: "a busy door outcome",
			row: { kind: "door.lock" as const, outcome: "busy" as const },
			expected: "door lock locked busy",
		},
	])("includes $name", ({ row, expected }) => {
		expect(searchTextOf(row, {})).toBe(expected);
	});

	it("names an unlisted field by its key, as the title does", () => {
		expect(
			searchTextOf(
				{
					kind: "person.field_edit",
					details: { type: "fieldEdit", field: "shoeSize" },
				},
				{}
			)
		).toBe("edited changed field shoesize");
	});
});

describe("KIND_WORDS", () => {
	it("gives every kind some words a board member would type", () => {
		for (const [kind, words] of Object.entries(KIND_WORDS))
			expect(words.trim(), kind).not.toBe("");
	});
});
