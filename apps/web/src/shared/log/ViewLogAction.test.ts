// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";

import { activityModule } from "../../../convex/lib/activity/kinds.ts";
import {
	defineAbilityFor,
	sentenceFor,
	type Role,
} from "../../lib/ability.tsx";
import { PAGE_TARGET } from "../actions/shortcuts.ts";

import { viewLogAction, viewLogPaletteItems } from "./ViewLogAction.ts";

function optionsFor(role: Role) {
	const navigate = vi.fn();
	return {
		navigate,
		options: { can: sentenceFor(() => defineAbilityFor(role)), navigate },
	};
}

describe("viewLogAction", () => {
	it("is hidden from a member", () => {
		const { options } = optionsFor("member");
		const action = viewLogAction("events", options);
		expect(action.can(PAGE_TARGET)).toBe(false);
	});

	it("is shown to a board member", () => {
		const { options } = optionsFor("board");
		const action = viewLogAction("events", options);
		expect(action.can(PAGE_TARGET)).toBe(true);
		expect(action.label).toBe("View log");
	});

	it("navigates to the module's log", async () => {
		const { navigate, options } = optionsFor("board");
		await viewLogAction("events", options).run(PAGE_TARGET);
		expect(navigate).toHaveBeenCalledWith("/log?module=events");
	});

	it("reads the ability on each answer, so a role change applies", () => {
		let role: Role = "member";
		const navigate = vi.fn();
		const action = viewLogAction("tasks", {
			can: sentenceFor(() => defineAbilityFor(role)),
			navigate,
		});
		expect(action.can(PAGE_TARGET)).toBe(false);
		role = "board";
		expect(action.can(PAGE_TARGET)).toBe(true);
	});
});

describe("viewLogPaletteItems", () => {
	it("has no entries for a member", () => {
		const { options } = optionsFor("member");
		expect(viewLogPaletteItems(options)).toEqual([]);
	});

	it("has one entry per module, named '<Module> log'", () => {
		const { options } = optionsFor("board");
		const items = viewLogPaletteItems(options);
		expect(items).toHaveLength(activityModule.members.length);
		const labels = items.map((item) => item.label);
		expect(labels).toContain("Events log");
		expect(labels).toContain("TV log");
	});

	it("navigates to the module's log when picked", () => {
		const { navigate, options } = optionsFor("board");
		const item = viewLogPaletteItems(options).find(
			(entry) => entry.value === "log:space"
		);
		expect(item).toBeDefined();
		item?.onSelect();
		expect(navigate).toHaveBeenCalledWith("/log?module=space");
	});
});
