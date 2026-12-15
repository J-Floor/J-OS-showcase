import { describe, expect, it } from "vitest";

import { KIND_WORDS, searchTextOf, withSuffixes } from "./searchText.ts";

const ADA = { firstName: "Ada", lastName: "Example" };
const GRACE = { firstName: "Grace", lastName: "Sample" };

describe("searchTextOf", () => {
	it.each([
		{
			name: "a door unlock with no label, person or actor",
			row: { kind: "door.unlock" as const },
			names: {},
			expected:
				"door unlock unlocked oor or nlock lock ock ck nlocked locked ocked cked ked ed",
		},
		{
			name: "a label, lower-cased, after the kind's words",
			row: { kind: "perk.created" as const, label: "Cloud Credits" },
			names: {},
			expected:
				"perk created added cloud credits erk rk reated eated ated ted ed dded ded loud oud ud redits edits dits its ts",
		},
		{
			name: "the person's full name, never their email",
			row: { kind: "visitor.registered" as const },
			names: { person: { ...ADA, email: "ada@example.com" } },
			expected:
				"registered visitor ada example egistered gistered istered stered tered ered red ed isitor sitor itor tor or da xample ample mple ple le",
		},
		{
			name: "the actor's full name",
			row: { kind: "person.note_added" as const },
			names: { actor: GRACE },
			expected:
				"added note grace sample dded ded ed ote te race ace ce ample mple ple le",
		},
		{
			name: "a word that several parts share, once",
			row: { kind: "door.lock" as const, label: "Door" },
			names: {},
			expected: "door lock locked oor or ock ck ocked cked ked ed",
		},
		{
			name: "the person and the actor together",
			row: { kind: "task.updated" as const, label: "Fix sign-in" },
			names: { person: ADA, actor: GRACE },
			expected:
				"task edited updated fix sign in ada example grace sample ask sk dited ited ted ed pdated dated ated ix ign gn da xample ample mple ple le race ace ce",
		},
		{
			name: "an empty label as no words",
			row: { kind: "event.deleted" as const, label: "" },
			names: {},
			expected:
				"event deleted removed vent ent nt eleted leted eted ted ed emoved moved oved ved",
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
			expected:
				"edited changed field funding stage dited ited ted ed hanged anged nged ged ield eld ld unding nding ding ing ng tage age ge",
		},
		{
			name: "an email's template label",
			row: {
				kind: "person.email" as const,
				details: { type: "email" as const, template: "expiry" },
			},
			expected:
				"email sent guest access ending mail ail il ent nt uest est st ccess cess ess ss nding ding ing ng",
		},
		{
			name: "an onboarding step's label",
			row: {
				kind: "person.step" as const,
				details: { type: "step" as const, stepId: "document" },
			},
			expected:
				"completed step the agreement ompleted mpleted pleted leted eted ted ed tep ep he greement reement eement ement ment ent nt",
		},
		{
			name: "a failed door outcome",
			row: {
				kind: "door.unlock" as const,
				outcome: "failed" as const,
			},
			expected:
				"door unlock unlocked failed oor or nlock lock ock ck nlocked locked ocked cked ked ed ailed iled led",
		},
		{
			name: "a busy door outcome",
			row: { kind: "door.lock" as const, outcome: "busy" as const },
			expected:
				"door lock locked busy oor or ock ck ocked cked ked ed usy sy",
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
		).toBe(
			"edited changed field shoesize dited ited ted ed hanged anged nged ged ield eld ld hoesize oesize esize size ize ze"
		);
	});
});

describe("KIND_WORDS", () => {
	it("gives every kind some words a board member would type", () => {
		for (const [kind, words] of Object.entries(KIND_WORDS))
			expect(words.trim(), kind).not.toBe("");
	});
});

describe("withSuffixes", () => {
	it("adds each suffix of a word of 3+ letters, after the words", () => {
		expect(withSuffixes("email sent")).toBe(
			"email sent mail ail il ent nt"
		);
	});

	it("adds nothing for a word under 3 letters", () => {
		expect(withSuffixes("tv on")).toBe("tv on");
	});

	it("keeps every token once", () => {
		expect(withSuffixes("mail email")).toBe("mail email ail il");
	});

	it("returns its own output unchanged", () => {
		const once = withSuffixes("email sent wi-fi door");
		expect(withSuffixes(once)).toBe(once);
	});

	it("splits words on every non-letter and non-digit, as the index does", () => {
		expect(withSuffixes("wi-fi sign-in")).toBe("wi fi sign in ign gn");
	});

	it("slices an accented word by code point", () => {
		expect(withSuffixes("noël")).toBe("noël oël ël");
	});

	it("drops emoji and flags, and never splits a surrogate pair", () => {
		expect(withSuffixes("🎄party")).toBe("party arty rty ty");
		for (const text of ["🎄party", "Fête 🇫🇷", "Zoë🎉"]) {
			const tokens = withSuffixes(text).split(" ");
			for (const token of tokens)
				expect(/\p{Cs}/u.test(token), token).toBe(false);
		}
	});

	it("keeps no token longer than 32 characters", () => {
		const word = "abcdefghij".repeat(4);
		const tokens = withSuffixes(word).split(" ");
		for (const token of tokens)
			expect(Array.from(token).length, token).toBeLessThanOrEqual(32);
		expect(tokens).toContain(Array.from(word).slice(8).join(""));
		expect(tokens).not.toContain(Array.from(word).slice(7).join(""));
	});

	it("is idempotent on every input in this file", () => {
		const inputs = [
			"email sent",
			"wi-fi sign-in",
			"🎄party",
			"Fête 🇫🇷",
			"Zoë🎉",
			"noël",
			"abcdefghij".repeat(4),
		];
		for (const text of inputs) {
			const once = withSuffixes(text);
			expect(withSuffixes(once), text).toBe(once);
		}
	});
});
