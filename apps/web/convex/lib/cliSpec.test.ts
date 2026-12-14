import { v } from "convex/values";
import { describe, expect, it } from "vitest";

import {
	type CliSpec,
	approvalApplies,
	canonicalArgsJson,
	cliArgsDecision,
	cliGateDecision,
	declaresPath,
	effectLabelOf,
	notifiedProblem,
	effectSentenceOf,
	needsApproval,
} from "./cliSpec.ts";

const SPEC: CliSpec = {
	command: "perks.decide",

	entity: "thing",
	done: "done",
	action: "act",
	target: "none",
	describe: "Decide a perk request.",
	whenToUse:
		"Use when a board member asks to approve or decline a perk request.",
};

const rows = [
	{
		name: "web caller, no spec",
		identity: { client: "web" },
		spec: undefined,
		expected: "allow",
	},
	{
		name: "missing claim counts as web",
		identity: {},
		spec: undefined,
		expected: "allow",
	},
	{
		name: "cli caller, no spec",
		identity: { client: "cli" },
		spec: undefined,
		expected: "notExposed",
	},
	{
		name: "cli caller, exposed",
		identity: { client: "cli" },
		spec: SPEC,
		expected: "allow",
	},
	{ name: "signed out", identity: null, spec: SPEC, expected: "allow" }, // tier gate refuses later
] as const;

describe("cliGateDecision", () => {
	it.each(rows)("$name", ({ identity, spec, expected }) => {
		expect(cliGateDecision(identity, spec)).toBe(expected);
	});
});

const argumentRows = [
	{
		name: "no forbidden args listed",
		spec: SPEC,
		args: { force: true },
		expected: "allow",
	},
	{
		name: "listed arg absent",
		spec: { ...SPEC, forbiddenArgs: ["force"] },
		args: {},
		expected: "allow",
	},
	{
		name: "listed arg falsy",
		spec: { ...SPEC, forbiddenArgs: ["force"] },
		args: { force: false },
		expected: "allow",
	},
	{
		name: "listed arg truthy",
		spec: { ...SPEC, forbiddenArgs: ["force"] },
		args: { force: true },
		expected: "forbidden",
	},
	{
		name: "second listed arg truthy",
		spec: { ...SPEC, forbiddenArgs: ["force", "all"] },
		args: { all: "yes" },
		expected: "forbidden",
	},
] as const;

describe("cliArgsDecision", () => {
	it.each(argumentRows)("$name", ({ spec, args, expected }) => {
		expect(cliArgsDecision(spec, { ...args })).toBe(expected);
	});
});

const nestedRows = [
	{
		name: "nested arg truthy",
		forbidden: ["decision.blockDoor"],
		args: { decision: { kind: "guest", blockDoor: true } },
		expected: "forbidden",
	},
	{
		name: "nested arg false",
		forbidden: ["decision.blockDoor"],
		args: { decision: { kind: "guest", blockDoor: false } },
		expected: "allow",
	},
	{
		name: "nested arg absent",
		forbidden: ["decision.blockDoor"],
		args: { decision: { kind: "guest" } },
		expected: "allow",
	},
	{
		name: "parent object absent",
		forbidden: ["decision.blockDoor"],
		args: { personId: "p" },
		expected: "allow",
	},
	{
		name: "parent is a primitive, not an object",
		forbidden: ["decision.blockDoor"],
		args: { decision: "blockDoor" },
		expected: "allow",
	},
	{
		name: "array not listed as a forbidden path",
		forbidden: ["decision.blockDoor"],
		args: {
			items: [{ blockDoor: false }, { blockDoor: true }],
		},
		expected: "allow",
	},
	{
		name: "every element of an array of objects is checked",
		forbidden: ["items.blockDoor"],
		args: { items: [{ blockDoor: false }, { blockDoor: true }] },
		expected: "forbidden",
	},
	{
		name: "array of objects, all falsy",
		forbidden: ["items.blockDoor"],
		args: { items: [{ blockDoor: false }, {}] },
		expected: "allow",
	},
	{
		name: "path ending on an array, empty",
		forbidden: ["ids"],
		args: { ids: [] },
		expected: "allow",
	},
	{
		name: "path ending on an array, every element falsy",
		forbidden: ["flags"],
		args: { flags: [false, 0, ""] },
		expected: "allow",
	},
	{
		name: "path ending on an array, one element truthy",
		forbidden: ["flags"],
		args: { flags: [false, true] },
		expected: "forbidden",
	},
	{
		name: "path ending on an array of objects, element is an empty object",
		forbidden: ["items"],
		args: { items: [{}] },
		expected: "forbidden",
	},
	{
		name: "top-level key does not match a nested path",
		forbidden: ["decision.blockDoor"],
		args: { "decision.blockDoor": true },
		expected: "allow",
	},
] as const;

describe("cliArgsDecision on dot paths", () => {
	it.each(nestedRows)("$name", ({ forbidden, args, expected }) => {
		expect(
			cliArgsDecision({ ...SPEC, forbiddenArgs: forbidden }, { ...args })
		).toBe(expected);
	});
});

const declaredRows = [
	{
		name: "top-level arg",
		path: "force",
		args: { force: v.boolean() },
		expected: true,
	},
	{
		name: "nested object field",
		path: "decision.blockDoor",
		args: {
			decision: v.union(
				v.object({ kind: v.literal("deny") }),
				v.object({
					kind: v.literal("guest"),
					blockDoor: v.optional(v.boolean()),
				})
			),
		},
		expected: true,
	},
	{
		name: "field of an array element",
		path: "items.blockDoor",
		args: {
			items: v.array(v.object({ blockDoor: v.boolean() })),
		},
		expected: true,
	},
	{
		name: "field of a record value",
		path: "byId.blockDoor",
		args: {
			byId: v.record(v.string(), v.object({ blockDoor: v.boolean() })),
		},
		expected: false,
	},
	{
		name: "field no union member declares",
		path: "decision.blockDoor",
		args: {
			decision: v.union(
				v.object({ kind: v.literal("deny") }),
				v.object({ kind: v.literal("member") })
			),
		},
		expected: false,
	},
	{
		name: "field the object does not declare",
		path: "decision.blockDoor",
		args: { decision: v.object({ kind: v.literal("deny") }) },
		expected: false,
	},
	{
		name: "top-level arg not declared",
		path: "force",
		args: { personId: v.string() },
		expected: false,
	},
	{
		name: "path continues past a scalar",
		path: "force.blockDoor",
		args: { force: v.boolean() },
		expected: false,
	},
	{
		name: "v.any cannot prove the field",
		path: "payload.blockDoor",
		args: { payload: v.any() },
		expected: false,
	},
] as const;

describe("declaresPath", () => {
	it.each(declaredRows)("$name", ({ path, args, expected }) => {
		expect(declaresPath({ ...args }, path)).toBe(expected);
	});
});

const approvalRows = [
	{ name: "no approval", spec: SPEC, args: {}, expected: false },
	{
		name: "approval, no condition",
		spec: { ...SPEC, approval: ["delete"] as const },
		args: {},
		expected: true,
	},
	{
		name: "condition arg present",
		spec: {
			...SPEC,
			approval: ["access"] as const,
			approvalWhenArgs: ["role"],
		},
		args: { role: "admin" },
		expected: true,
	},
	{
		name: "condition arg absent",
		spec: {
			...SPEC,
			approval: ["access"] as const,
			approvalWhenArgs: ["role"],
		},
		args: {},
		expected: false,
	},
	{
		name: "condition arg undefined",
		spec: {
			...SPEC,
			approval: ["access"] as const,
			approvalWhenArgs: ["role"],
		},
		args: { role: undefined },
		expected: false,
	},
] as const;

describe("approvalApplies", () => {
	it.each(approvalRows)("$name", ({ spec, args, expected }) => {
		expect(approvalApplies(spec, { ...args })).toBe(expected);
	});

	it("needsApproval follows the approval list", () => {
		expect(needsApproval(SPEC)).toBe(false);
		expect(needsApproval({ ...SPEC, approval: ["notify"] })).toBe(true);
	});
});

describe("canonicalArgsJson", () => {
	it("sorts keys at every depth and drops the top-level approvalId", () => {
		const first = canonicalArgsJson({
			b: { y: 1, x: [{ d: 2, c: 3 }] },
			a: "one",
			approvalId: "ignored",
		});
		const second = canonicalArgsJson({
			a: "one",
			b: { x: [{ c: 3, d: 2 }], y: 1 },
		});
		expect(first).toBe(second);
		expect(first).toBe('{"a":"one","b":{"x":[{"c":3,"d":2}],"y":1}}');
	});

	it("keeps a nested approvalId: only the call's own argument is dropped", () => {
		expect(canonicalArgsJson({ nested: { approvalId: "x" } })).toBe(
			'{"nested":{"approvalId":"x"}}'
		);
	});

	it("encodes a bigint arg in the Convex wire form, with keys sorted", () => {
		expect(canonicalArgsJson({ z: 2n, a: 1n })).toBe(
			'{"a":{"$integer":"AQAAAAAAAAA="},"z":{"$integer":"AgAAAAAAAAA="}}'
		);
	});
});

describe("approval wording", () => {
	const spec: CliSpec = {
		command: "tasks.create",
		entity: "task",
		done: "created",
		action: "create",
		target: "none",
		describe: "Create a task",
		whenToUse: "Use to create a task.",
		approval: ["notify", "access"],
	};

	it("reads one sentence per category for a single approval", () => {
		expect(effectSentenceOf(spec)).toBe(
			"Approving it notifies members. Approving it changes who can get in."
		);
	});

	it("reads a short label per category for a batch section, joined", () => {
		expect(effectLabelOf(spec)).toBe("Notifies members · Changes access");
	});

	it("reads nothing for a call that needs no approval", () => {
		expect(effectSentenceOf({ ...spec, approval: [] })).toBe("");
		expect(effectLabelOf({ ...spec, approval: [] })).toBe("");
	});
});

describe("declared notified people", () => {
	const spec: CliSpec = {
		command: "tasks.create",
		entity: "task",
		done: "created",
		action: "create",
		target: "result",
		describe: "Create a task",
		whenToUse: "Use to create a task.",
		approval: ["notify"],
		notified: "the assignee",
	};

	it("reads the notified people in place of the generic notify sentence", () => {
		expect(effectSentenceOf(spec)).toBe(
			"Approving it notifies the assignee."
		);
	});

	it("reads the notified people as the batch label", () => {
		expect(effectLabelOf(spec)).toBe("Notifies the assignee");
	});

	it("keeps the other categories' wording beside it", () => {
		const both = { ...spec, approval: ["access", "notify"] as const };
		expect(effectSentenceOf(both)).toBe(
			"Approving it changes who can get in. Approving it notifies the assignee."
		);
		expect(effectLabelOf(both)).toBe(
			"Changes access · Notifies the assignee"
		);
	});

	it("passes when the call holds a notify approval and names someone", () => {
		expect(notifiedProblem(spec)).toBeUndefined();
	});

	it("refuses notified people on a call with no notify approval", () => {
		expect(notifiedProblem({ ...spec, approval: ["delete"] })).toMatch(
			/holds no notify approval/
		);
	});

	it("refuses an empty notified value", () => {
		expect(notifiedProblem({ ...spec, notified: "  " })).toMatch(
			/must name who is told/
		);
	});

	it("passes a call that declares no notified people", () => {
		const plain: CliSpec = { ...spec };
		delete plain.notified;
		expect(notifiedProblem(plain)).toBeUndefined();
	});
});
