// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

import type { Id } from "../../../convex/_generated/dataModel";
import type { EntityTable } from "../../../convex/lib/activity/entry.ts";
import { eventsEntity } from "../../modules/events/entity.ts";
import {
	categoryEntity,
	itemTypeEntity,
} from "../../modules/inventory/entity.ts";
import { perksEntity, requestEntity } from "../../modules/perks/entity.ts";
import { projectEntity, taskEntity } from "../../modules/tasks/entity.ts";
import { entityDescriptors } from "../../shell/entity/entityDescriptors.ts";
import { descriptorForLink, entityPathOf } from "../entity/entityDescriptor.ts";

import {
	ENTITY_LINK,
	subjectHref,
	logUrl,
	parseLogUrl,
	personHref,
} from "./logLinks.ts";

describe("logUrl", () => {
	it("writes the page before the module", () => {
		expect(logUrl({ page: "space", module: "tv" })).toBe(
			"/log?page=space&module=tv"
		);
	});

	it("writes the module as module and the entity key escaped", () => {
		expect(logUrl({ module: "perks", entity: "perks:p1" })).toBe(
			"/log?module=perks&entity=perks%3Ap1"
		);
	});

	it("is the bare log path for an empty filter", () => {
		expect(logUrl({})).toBe("/log");
	});

	it("leaves out an empty search text", () => {
		expect(logUrl({ q: "" })).toBe("/log");
	});
});

describe("parseLogUrl", () => {
	it("reads back what logUrl wrote, field for field", () => {
		const filter = {
			page: "space" as const,
			module: "door" as const,
			actor: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as Id<"people">,
			person: "pppppppppppppppppppppppppppppppp" as Id<"people">,
			from: 1_700_000_000_000,
			to: 1_800_000_000_000,
			q: "unlock",
			entry: "row1",
			entity: "events:e1",
		};
		expect(
			parseLogUrl(new URLSearchParams(logUrl(filter).split("?")[1]))
		).toEqual(filter);
	});

	it("reads a page and its module", () => {
		expect(
			parseLogUrl(new URLSearchParams("page=space&module=door"))
		).toEqual({ page: "space", module: "door" });
	});

	it("takes the page of a module-only link, so old links still work", () => {
		expect(parseLogUrl(new URLSearchParams("module=door"))).toEqual({
			page: "space",
			module: "door",
		});
	});

	it("drops a module that belongs to another page than the one given", () => {
		expect(
			parseLogUrl(new URLSearchParams("page=community&module=door"))
		).toEqual({ page: "community" });
	});

	it("drops an unknown page rather than failing", () => {
		expect(parseLogUrl(new URLSearchParams("page=nope"))).toEqual({});
	});

	it("drops an unknown module rather than failing", () => {
		expect(parseLogUrl(new URLSearchParams("module=nope"))).toEqual({});
	});

	it("ignores a number param that is not one", () => {
		expect(parseLogUrl(new URLSearchParams("from=soon&to="))).toEqual({});
	});
});

describe("subjectHref", () => {
	it("links an event to its sheet", () => {
		expect(subjectHref({ table: "events", id: "e1" })).toBe(
			"/events?event=e1"
		);
	});

	it("links a perk request to the requests tab", () => {
		expect(subjectHref({ table: "perkRequests", id: "r1" })).toBe(
			"/perks?tab=requests&request=r1"
		);
	});

	it("links a category to the categories tab of inventory", () => {
		expect(subjectHref({ table: "itemCategories", id: "c1" })).toBe(
			"/inventory?tab=categories&category=c1"
		);
	});

	it("has no link for items, whose sheet key is the asset tag", () => {
		expect(subjectHref({ table: "items", id: "i1" })).toBeUndefined();
	});

	it("has no link for a TV slide, which has no sheet", () => {
		expect(subjectHref({ table: "tvSlides", id: "s1" })).toBeUndefined();
	});
});

describe("ENTITY_LINK against the module descriptors", () => {
	/** Each table's path as its module's own sheet descriptor builds it. */
	const DESCRIPTOR_PATH = {
		perks: () => entityPathOf(perksEntity, "x1"),
		perkRequests: () => entityPathOf(requestEntity, "x1"),
		events: () => entityPathOf(eventsEntity, "x1"),
		itemTypes: () => entityPathOf(itemTypeEntity, "x1"),
		itemCategories: () => entityPathOf(categoryEntity, "x1"),
		tasks: () => entityPathOf(taskEntity, "x1"),
		projects: () => entityPathOf(projectEntity, "x1"),
	};

	it("links every table to the path its module's descriptor builds", () => {
		for (const [table, path] of Object.entries(DESCRIPTOR_PATH)) {
			expect(
				subjectHref({ table: table as EntityTable, id: "x1" }),
				table
			).toBe(path());
		}
	});

	it("resolves each link to the peek of the descriptor with the same route, param and tab", () => {
		for (const [table, link] of Object.entries(ENTITY_LINK)) {
			const href = subjectHref({ table: table as EntityTable, id: "x1" });
			const found = descriptorForLink(href ?? "", entityDescriptors);
			expect(found?.slug, table).toBe("x1");
			expect(found?.desc.param, table).toBe(link.param);
			expect(found?.desc.tab, table).toBe(link.tab);
		}
	});

	it("covers every table with a link, so a new one cannot skip the check", () => {
		expect(Object.keys(DESCRIPTOR_PATH).sort()).toEqual(
			Object.keys(ENTITY_LINK).sort()
		);
	});
});

describe("personHref", () => {
	it("links a person to the community page", () => {
		expect(
			personHref("pppppppppppppppppppppppppppppppp" as Id<"people">)
		).toBe("/community?person=pppppppppppppppppppppppppppppppp");
	});
});

describe("parseLogUrl: a malformed person id", () => {
	it("is dropped, so the server is never sent a string it refuses", () => {
		const filter = parseLogUrl(
			new URLSearchParams(
				"actor=not-an-id&person=pppppppppppppppppppppppppppppppp"
			)
		);
		expect(filter.actor).toBeUndefined();
		expect(filter.person).toBe("pppppppppppppppppppppppppppppppp");
	});
});
