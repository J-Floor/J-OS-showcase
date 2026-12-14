// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";

import { ACTIVITY_PAGES } from "../../../convex/lib/activity/kinds.ts";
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

	it("names its action after its page", () => {
		const { options } = optionsFor("board");
		expect(viewLogAction("events", options).id).toBe("view-log-events");
		expect(viewLogAction("space", options).id).toBe("view-log-space");
	});

	it("navigates to the page's log", async () => {
		const { navigate, options } = optionsFor("board");
		await viewLogAction("events", options).run(PAGE_TARGET);
		expect(navigate).toHaveBeenCalledWith("/log?page=events");
	});

	it("names the module too when the module accessor gives one", async () => {
		const { navigate, options } = optionsFor("board");
		await viewLogAction("space", options, () => "door").run(PAGE_TARGET);
		expect(navigate).toHaveBeenCalledWith("/log?page=space&module=door");
	});

	it("reads the module when it runs, so it follows the active tab", async () => {
		const { navigate, options } = optionsFor("board");
		let tab: "rules" | "diagnostics" = "rules";
		const action = viewLogAction("space", options, () =>
			tab === "diagnostics" ? "door" : undefined
		);
		await action.run(PAGE_TARGET);
		expect(navigate).toHaveBeenLastCalledWith("/log?page=space");
		tab = "diagnostics";
		await action.run(PAGE_TARGET);
		expect(navigate).toHaveBeenLastCalledWith(
			"/log?page=space&module=door"
		);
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

	it("has one entry per page, named '<Page> log'", () => {
		const { options } = optionsFor("board");
		const items = viewLogPaletteItems(options);
		expect(items).toHaveLength(ACTIVITY_PAGES.length);
		expect(items).toHaveLength(7);
		const labels = items.map((item) => item.label);
		expect(labels).toEqual([
			"Community log",
			"Space log",
			"Events log",
			"Perks log",
			"Inventory log",
			"Tasks log",
			"System log",
		]);
	});

	it("navigates to the page's log when picked", () => {
		const { navigate, options } = optionsFor("board");
		const item = viewLogPaletteItems(options).find(
			(entry) => entry.value === "log:space"
		);
		expect(item).toBeDefined();
		item?.onSelect();
		expect(navigate).toHaveBeenCalledWith("/log?page=space");
	});
});
