// @vitest-environment happy-dom
import { getFunctionName } from "convex/server";
import { describe, expect, test, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import { PERMISSION_ENTRIES } from "../../convex/lib/permissions.ts";
import { ACCESS_TIERS } from "../../convex/lib/roles.ts";
import {
	someoneIn,
	type CanSentence,
	type Permission,
	type Role,
} from "../lib/ability.tsx";
import type { ModuleManifest } from "../shared/moduleManifest.ts";

const warm = vi.hoisted(() => ({
	requests: [] as { name: string; args: unknown }[],
	pending: new Map<string, () => void>(),
}));
vi.mock("../shared/data/queryKeeper.ts", () => ({
	prefetch: (query: Parameters<typeof getFunctionName>[0], args: unknown) => {
		warm.requests.push({ name: getFunctionName(query), args });
	},
	whenAnswered: (query: Parameters<typeof getFunctionName>[0]) =>
		new Promise<void>((resolve) => {
			warm.pending.set(getFunctionName(query), resolve);
		}),
}));

import {
	descriptorModule,
	prefetchModule,
	whenModuleReady,
} from "./prefetchModule.ts";
import { modules } from "./registry.ts";

/** The viewer's `can` for a tier, as a page or caller receives it. */
function sentence(role: Role): CanSentence {
	return { I: someoneIn(role).can };
}

const BOARD_ONLY: Permission = { action: "view", subject: "Applications" };

function fake(
	preload: () => Promise<unknown>,
	listQueries?: ModuleManifest["listQueries"]
): ModuleManifest {
	const view = Object.assign(() => null, { preload });
	return {
		id: "x",
		label: "X",
		icon: "x",
		path: "/x",
		subject: "Tasks",
		view,
		listQueries,
	} as unknown as ModuleManifest;
}

function resetWarm(): void {
	warm.requests.length = 0;
	warm.pending.clear();
}

test("preloads the chunk and prefetches each list query with no args", () => {
	resetWarm();
	const preload = vi.fn(() => Promise.resolve(() => null));
	const manifest = fake(preload, [
		{ query: api.events.listEvents },
		{ query: api.tasks.list },
	]);
	prefetchModule(manifest, sentence("member"));
	expect(preload).toHaveBeenCalledOnce();
	expect(warm.requests).toEqual([
		{ name: "events:listEvents", args: {} },
		{ name: "tasks:list", args: {} },
	]);
});

test("a query whose needs the viewer lacks is neither prefetched nor awaited", () => {
	resetWarm();
	const manifest = fake(
		() => Promise.resolve(),
		[
			{ query: api.events.listEvents },
			{ query: api.tasks.list, needs: BOARD_ONLY },
		]
	);
	prefetchModule(manifest, sentence("member"));
	expect(warm.requests.map(({ name }) => name)).toEqual([
		"events:listEvents",
	]);
	void whenModuleReady(manifest, sentence("member"));
	expect([...warm.pending.keys()]).toEqual(["events:listEvents"]);

	resetWarm();
	prefetchModule(manifest, sentence("board"));
	expect(warm.requests.map(({ name }) => name)).toEqual([
		"events:listEvents",
		"tasks:list",
	]);
});

test.each(["chunk", "events:listEvents", "tasks:list"])(
	"whenModuleReady waits for %s to settle last",
	async (last) => {
		resetWarm();
		const manifest = fake(
			() =>
				new Promise<void>((resolve) => {
					warm.pending.set("chunk", resolve);
				}),
			[{ query: api.events.listEvents }, { query: api.tasks.list }]
		);
		const ready = vi.fn();
		const chunk = vi.fn();
		const done = whenModuleReady(manifest, sentence("member"), chunk).then(
			ready
		);
		for (const [name, finish] of warm.pending) {
			if (name !== last) finish();
		}
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
		expect(ready).not.toHaveBeenCalled();
		expect(chunk).toHaveBeenCalledTimes(last === "chunk" ? 0 : 1);
		warm.pending.get(last)?.();
		await done;
		expect(ready).toHaveBeenCalledOnce();
		expect(chunk).toHaveBeenCalledOnce();
	}
);

test("whenModuleReady resolves when the chunk load rejects", async () => {
	const manifest = fake(() => Promise.reject(new Error("offline")));
	const chunk = vi.fn();
	await expect(
		whenModuleReady(manifest, sentence("member"), chunk)
	).resolves.toBeUndefined();
	expect(chunk).toHaveBeenCalledOnce();
});

function readsUnder(
	tier: (typeof ACCESS_TIERS)[number],
	permission: Permission
) {
	return PERMISSION_ENTRIES.some(
		(entry) =>
			entry.action === permission.action &&
			entry.subject === permission.subject &&
			(entry.tiers as readonly string[]).includes(tier)
	);
}

function warmedFor(
	module: ModuleManifest,
	tier: (typeof ACCESS_TIERS)[number]
): string[] {
	resetWarm();
	prefetchModule(
		{ ...module, view: fake(() => Promise.resolve()).view },
		sentence(tier)
	);
	return warm.requests.map(({ name }) => name);
}

describe("the real registry, per tier", () => {
	/** The backend permission each list query reads under. `door.doorContacts`
	 *  has no tier set: its handler answers null unless the viewer holds a
	 *  door, so it is pinned to view Space like its page. */
	const BACKEND: Partial<Record<string, Permission>> = {
		"people:getCurrentPerson": { action: "view", subject: "App" },
		"applications:list": { action: "view", subject: "Applications" },
		"people:listMembers": { action: "view", subject: "Members" },
		"people:listGuests": { action: "view", subject: "Guests" },
		"door:doorContacts": { action: "view", subject: "Space" },
		"door:notRespondingDoors": { action: "view", subject: "Space" },
		"wifi:get": { action: "view", subject: "SpaceInfo" },
		"occupancy:current": { action: "view", subject: "SpaceInfo" },
		"events:listEvents": { action: "view", subject: "Events" },
		"inventory:listItems": { action: "view", subject: "Inventory" },
		"inventory:listItemTypes": { action: "view", subject: "Inventory" },
		"inventory:listCategories": { action: "view", subject: "Inventory" },
		"perks:listPerks": { action: "view", subject: "Perks" },
		"perkRequests:myOpenPerkRequests": { action: "view", subject: "Perks" },
		"tasks:list": { action: "view", subject: "Tasks" },
		"projects:list": { action: "view", subject: "Tasks" },
	};

	test("every list query is warmed only for tiers the backend lets read it", () => {
		for (const module of modules) {
			for (const tier of ACCESS_TIERS) {
				if (!sentence(tier).I("view").the(module.subject)) continue;
				const expected = (module.listQueries ?? [])
					.filter(({ query }) => {
						const permission = BACKEND[getFunctionName(query)];
						if (!permission)
							throw new Error(
								`no permission for ${getFunctionName(query)}`
							);
						return readsUnder(tier, permission);
					})
					.map(({ query }) => getFunctionName(query));
				expect(
					warmedFor(module, tier),
					`${module.id} as ${tier}`
				).toEqual(expected);
			}
		}
	});

	const COMMUNITY_ROSTERS = [
		"applications:list",
		"people:listMembers",
		"people:listGuests",
	];
	const SPACE_INFO = ["wifi:get", "occupancy:current"];

	test("Community warms the roster only for board level", () => {
		const community = modules.find((entry) => entry.id === "community");
		if (!community) throw new Error("no community module");
		for (const tier of ["guest", "member", "core", "staff"] as const)
			expect(warmedFor(community, tier)).toEqual([
				"people:getCurrentPerson",
			]);
		for (const tier of ["board", "admin"] as const)
			expect(warmedFor(community, tier)).toEqual([
				"people:getCurrentPerson",
				...COMMUNITY_ROSTERS,
			]);
	});

	test("Space warms Wi-Fi and occupancy only where view SpaceInfo holds", () => {
		const space = modules.find((entry) => entry.id === "space");
		if (!space) throw new Error("no space module");
		expect(warmedFor(space, "staff")).toEqual([
			"people:getCurrentPerson",
			"door:doorContacts",
			"door:notRespondingDoors",
		]);
		for (const tier of [
			"guest",
			"member",
			"core",
			"board",
			"admin",
		] as const)
			expect(warmedFor(space, tier)).toEqual([
				"people:getCurrentPerson",
				"door:doorContacts",
				"door:notRespondingDoors",
				...SPACE_INFO,
			]);
	});
});

test("descriptorModule finds the module by route", () => {
	expect(descriptorModule({ route: "/events" })).toBe(
		modules.find((entry) => entry.id === "events")
	);
	expect(descriptorModule({ route: "/nope" })).toBeUndefined();
});
