import { convexTest, type TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActivityDetails } from "./lib/activity/details.ts";
import { entityKey } from "./lib/activity/entry.ts";
import {
	PAGE_OF,
	type ActivityKind,
	type ActivityModule,
} from "./lib/activity/kinds.ts";
import { SUBJECT_LIMIT } from "./lib/activity/read.ts";
import { searchTextFor } from "./lib/activity/searchText.ts";
import { LOG_HEAD_MAX, LOG_PAGE_SIZE } from "./lib/constants.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

type Backend = TestConvex<typeof schema>;

const BOARD = "bo@example.com";
const MEMBER = "mia@example.com";
const PAGE = { numItems: 50, cursor: null };

async function seedPerson(
	backend: Backend,
	email: string,
	firstName: string,
	tier: "board" | "member"
): Promise<Id<"people">> {
	return backend.run((context) =>
		context.db.insert("people", {
			email,
			firstName,
			lastName: "Example",
			tier,
			stage: "active",
			stageSince: 0,
		})
	);
}

/** Inserts one activity row directly, with a fixed `at`, and its search text
 *  as the writer stores it. */
async function seedRow(
	backend: Backend,
	row: {
		at: number;
		kind: ActivityKind;
		module: ActivityModule;
		actorId?: Id<"people">;
		personId?: Id<"people">;
		entity?: string;
		related?: string;
		label?: string;
		details: ActivityDetails;
	}
): Promise<Id<"activityLog">> {
	const { actorId, ...rest } = row;
	return backend.run(async (context) =>
		context.db.insert("activityLog", {
			...rest,
			page: PAGE_OF[row.module],
			actor: actorId === undefined ? "system" : "person",
			...(actorId !== undefined && { actorId }),
			searchText: await searchTextFor(context, row),
		})
	);
}

/**
 * Board member Bo, member Mia, and a deleted person. Rows, newest last:
 *   100 perk.created        perks:p1           actor Bo    "Cloud credits"
 *   150 event.created       events:e1         actor Bo    "Summer party"
 *   200 perk.updated        perks:p1           actor Bo    "Cloud credits"
 *   250 task.created        tasks:t1           actor Bo    "Ship the deck"
 *   300 perkRequest.status  perkRequests:r1, related perks:p1, person Ada,
 *                           actor Bo, "Cloud credits"
 *   400 wifi.updated        (no entity)        actor Ada   "Wi-Fi"
 */
async function setup() {
	const backend = convexTest(schema, modules);
	const boId = await seedPerson(backend, BOARD, "Bo", "board");
	await seedPerson(backend, MEMBER, "Mia", "member");
	const adaId = await seedPerson(backend, "ada@example.com", "Ada", "member");
	const goneId = await seedPerson(
		backend,
		"gone@example.com",
		"Gone",
		"member"
	);
	const perkId = await backend.run((context) =>
		context.db.insert("perks", {
			partner: "Example Cloud",
			title: "Cloud credits",
			terms: "Credits for the first year.",
			category: "cloud",
			createdAt: 0,
		})
	);
	const perkKey = entityKey("perks", perkId);
	const rows = {
		perkCreated: await seedRow(backend, {
			at: 100,
			kind: "perk.created",
			module: "perks",
			actorId: boId,
			entity: perkKey,
			label: "Cloud credits",
			details: { type: "none" },
		}),
		eventCreated: await seedRow(backend, {
			at: 150,
			kind: "event.created",
			module: "events",
			actorId: boId,
			entity: "events:e1",
			label: "Summer party",
			details: { type: "none" },
		}),
		perkUpdated: await seedRow(backend, {
			at: 200,
			kind: "perk.updated",
			module: "perks",
			actorId: boId,
			entity: perkKey,
			label: "Cloud credits",
			details: { type: "fields", fields: ["terms"] },
		}),
		taskCreated: await seedRow(backend, {
			at: 250,
			kind: "task.created",
			module: "tasks",
			actorId: boId,
			entity: "tasks:t1",
			label: "Ship the deck",
			details: { type: "none" },
		}),
		requestStatus: await seedRow(backend, {
			at: 300,
			kind: "perkRequest.status",
			module: "perks",
			actorId: boId,
			personId: adaId,
			entity: "perkRequests:r1",
			related: perkKey,
			label: "Cloud credits",
			details: { type: "perkRequest", status: "granted" },
		}),
		wifi: await seedRow(backend, {
			at: 400,
			kind: "wifi.updated",
			module: "space",
			actorId: adaId,
			label: "Wi-Fi",
			details: { type: "fields", fields: ["ssid"] },
		}),
	};
	return { backend, boId, adaId, goneId, perkId, perkKey, rows };
}

describe("log.listSince", () => {
	it("returns only perks rows, newest first, for module perks", async () => {
		const { backend, rows } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		const listed = await asBoard.query(api.log.listSince, {
			filter: { module: "perks" },
			since: null,
		});
		expect(listed.map((row) => row._id)).toEqual([
			rows.requestStatus,
			rows.perkUpdated,
			rows.perkCreated,
		]);
	});

	it("matches rows whose entity or related is the key", async () => {
		const { backend, perkKey, rows } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		const listed = await asBoard.query(api.log.listSince, {
			filter: { entity: perkKey },
			since: null,
		});
		expect(listed.map((row) => row._id)).toEqual([
			rows.requestStatus,
			rows.perkUpdated,
			rows.perkCreated,
		]);
	});

	it("filters by actor, and by person as subject", async () => {
		const { backend, boId, adaId, rows } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		const byActor = await asBoard.query(api.log.listSince, {
			filter: { actor: boId },
			since: null,
		});
		expect(byActor.map((row) => row._id)).toEqual([
			rows.requestStatus,
			rows.taskCreated,
			rows.perkUpdated,
			rows.eventCreated,
			rows.perkCreated,
		]);
		const byPerson = await asBoard.query(api.log.listSince, {
			filter: { person: adaId },
			since: null,
		});
		expect(byPerson.map((row) => row._id)).toEqual([rows.requestStatus]);
	});

	it("bounds `at` by from (inclusive) and to (exclusive)", async () => {
		const { backend, rows } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		const listed = await asBoard.query(api.log.listSince, {
			filter: { from: 150, to: 300 },
			since: null,
		});
		expect(listed.map((row) => row._id)).toEqual([
			rows.taskCreated,
			rows.perkUpdated,
			rows.eventCreated,
		]);
	});

	it("returns no rows for an entity key that is not a table key", async () => {
		const { backend } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		for (const entity of ["people:anyone", "nothing:x", "perks"]) {
			const listed = await asBoard.query(api.log.listSince, {
				filter: { entity },
				since: null,
			});
			expect(listed).toEqual([]);
		}
	});

	it("refuses a member who is not on the board", async () => {
		const { backend } = await setup();
		const asMember = backend.withIdentity({ email: MEMBER });
		await expect(
			asMember.query(api.log.listSince, { filter: {}, since: null })
		).toBeRefusedAs("Forbidden");
	});
});

describe("log.entityLabel", () => {
	it("returns the label of the entity's newest row, not an older one", async () => {
		const { backend } = await setup();
		await seedRow(backend, {
			at: 500,
			kind: "event.updated",
			module: "events",
			entity: "events:e1",
			label: "Summer party, moved",
			details: { type: "none" },
		});
		const asBoard = backend.withIdentity({ email: BOARD });
		expect(
			await asBoard.query(api.log.entityLabel, { entity: "events:e1" })
		).toBe("Summer party, moved");
	});

	it("skips newer rows that carry no label", async () => {
		const { backend } = await setup();
		await seedRow(backend, {
			at: 600,
			kind: "event.checked_in",
			module: "events",
			entity: "events:e1",
			details: { type: "none" },
		});
		const asBoard = backend.withIdentity({ email: BOARD });
		expect(
			await asBoard.query(api.log.entityLabel, { entity: "events:e1" })
		).toBe("Summer party");
	});

	it("returns null for an entity with no rows, and for a key that is not a table key", async () => {
		const { backend } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		for (const entity of ["events:nobody", "people:anyone", "perks"]) {
			expect(
				await asBoard.query(api.log.entityLabel, { entity })
			).toBeNull();
		}
	});

	it("refuses a member who is not on the board", async () => {
		const { backend } = await setup();
		const asMember = backend.withIdentity({ email: MEMBER });
		await expect(
			asMember.query(api.log.entityLabel, { entity: "events:e1" })
		).toBeRefusedAs("Forbidden");
	});
});

describe("log.forSubject", () => {
	it("returns the person's rows as subject (about) and as actor (by)", async () => {
		const { backend, boId, adaId, rows } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		const about = await asBoard.query(api.log.forSubject, {
			subject: { person: adaId, side: "about" },
		});
		expect(about.map((row) => row._id)).toEqual([rows.requestStatus]);
		const by = await asBoard.query(api.log.forSubject, {
			subject: { person: boId, side: "by" },
		});
		expect(by.map((row) => row._id)).toEqual([
			rows.requestStatus,
			rows.taskCreated,
			rows.perkUpdated,
			rows.eventCreated,
			rows.perkCreated,
		]);
	});

	it("caps each subject history at SUBJECT_LIMIT, newest kept", async () => {
		const { backend, adaId } = await setup();
		await backend.run(async (context) => {
			for (let index = 0; index < SUBJECT_LIMIT + 5; index++)
				await context.db.insert("activityLog", {
					at: 1000 + index,
					kind: "wifi.updated",
					module: "space",
					page: "space",
					actor: "person",
					actorId: adaId,
					personId: adaId,
					details: { type: "fields", fields: ["ssid"] },
				});
		});
		const asBoard = backend.withIdentity({ email: BOARD });
		const about = await asBoard.query(api.log.forSubject, {
			subject: { person: adaId, side: "about" },
		});
		expect(about).toHaveLength(SUBJECT_LIMIT);
		expect(about[0].at).toBe(1000 + SUBJECT_LIMIT + 4);
	});

	it("merges entity and related rows for an entity", async () => {
		const { backend, perkKey, rows } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		const listed = await asBoard.query(api.log.forSubject, {
			subject: { entity: perkKey },
		});
		expect(listed.map((row) => row._id)).toEqual([
			rows.requestStatus,
			rows.perkUpdated,
			rows.perkCreated,
		]);
	});
});

describe("log.search", () => {
	it("finds a row by the words it shows, not only its label", async () => {
		const { backend, rows } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		const found = await asBoard.query(api.log.search, {
			text: "created",
			paginationOpts: PAGE,
		});
		const ids = found.page.map((row) => row._id);
		expect(ids).toContain(rows.perkCreated);
		expect(ids).toContain(rows.eventCreated);
	});

	it("finds a row by the name of the person who acted", async () => {
		const { backend, rows } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		const found = await asBoard.query(api.log.search, {
			text: "bo",
			paginationOpts: PAGE,
		});
		expect(found.page.map((row) => row._id)).toContain(rows.perkCreated);
	});

	it("finds a row by a part of a word it shows (a suffix of email)", async () => {
		const { backend, boId } = await setup();
		const emailed = await seedRow(backend, {
			at: 900,
			kind: "person.email",
			module: "people",
			actorId: boId,
			details: { type: "email", template: "expiry" },
		});
		const asBoard = backend.withIdentity({ email: BOARD });
		const found = await asBoard.query(api.log.search, {
			text: "mail",
			paginationOpts: PAGE,
		});
		expect(found.page.map((row) => row._id)).toContain(emailed);
	});

	it("finds a label word and never a row outside the module filter", async () => {
		const { backend, rows } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		const found = await asBoard.query(api.log.search, {
			text: "credits",
			paginationOpts: PAGE,
		});
		const ids = found.page.map((row) => row._id);
		expect(ids).toContain(rows.perkCreated);
		expect(ids).not.toContain(rows.wifi);

		const inEvents = await asBoard.query(api.log.search, {
			text: "credits",
			module: "events",
			paginationOpts: PAGE,
		});
		expect(inEvents.page).toEqual([]);
	});
});

describe("joinEntries", () => {
	it("names the actor, leaves a deleted actor unnamed, and flags a deleted entity", async () => {
		const { backend, goneId, perkKey, rows } = await setup();
		const gonePerk = await backend.run((context) =>
			context.db.insert("perks", {
				partner: "Example Cloud",
				title: "Old perk",
				terms: "Gone soon.",
				category: "cloud",
				createdAt: 0,
			})
		);
		const goneRow = await seedRow(backend, {
			at: 500,
			kind: "perk.deleted",
			module: "perks",
			actorId: goneId,
			entity: entityKey("perks", gonePerk),
			label: "Old perk",
			details: { type: "none" },
		});
		await backend.run(async (context) => {
			await context.db.delete(gonePerk);
			await context.db.delete(goneId);
		});
		const asBoard = backend.withIdentity({ email: BOARD });
		const listed = await asBoard.query(api.log.listSince, {
			filter: {},
			since: null,
		});
		const byId = new Map(listed.map((row) => [row._id, row]));
		expect(byId.get(rows.perkCreated)?.actorName).toBe("Bo Example");
		expect(byId.get(rows.perkCreated)?.subject).toEqual({
			table: "perks",
			id: perkKey.slice("perks:".length),
			exists: true,
		});
		const gone = byId.get(goneRow);
		expect(gone?.actorName).toBeUndefined();
		expect(gone?.subject).toEqual({
			table: "perks",
			id: gonePerk,
			exists: false,
		});
	});
});

describe("log.attempt", () => {
	it("returns the caller's own door attempt and null for another person's row", async () => {
		const { backend, adaId } = await setup();
		const doorRow = await seedRow(backend, {
			at: 600,
			kind: "door.unlock",
			module: "door",
			actorId: adaId,
			personId: adaId,
			details: {
				type: "door",
				trigger: "app",
				lockNames: ["Front"],
				durationMs: 3000,
				actuation: "accepted",
				requestedAt: 590,
			},
		});
		const asAda = backend.withIdentity({ email: "ada@example.com" });
		expect(await asAda.query(api.log.attempt, { id: doorRow })).toEqual({
			actuation: "accepted",
			durationMs: 3000,
			requestedAt: 590,
		});
		const asBoard = backend.withIdentity({ email: BOARD });
		expect(
			await asBoard.query(api.log.attempt, { id: doorRow })
		).toBeNull();
	});

	it("returns null for the caller's own row that is not a door row", async () => {
		const { backend, adaId } = await setup();
		const asAda = backend.withIdentity({ email: "ada@example.com" });
		const own = await seedRow(backend, {
			at: 610,
			kind: "wifi.updated",
			module: "space",
			actorId: adaId,
			personId: adaId,
			details: { type: "fields", fields: ["ssid"] },
		});
		expect(await asAda.query(api.log.attempt, { id: own })).toBeNull();
	});

	it("returns null for the caller's own door row with no actuation", async () => {
		const { backend, adaId } = await setup();
		const asAda = backend.withIdentity({ email: "ada@example.com" });
		const bare = await seedRow(backend, {
			at: 620,
			kind: "door.unlock",
			module: "door",
			actorId: adaId,
			personId: adaId,
			details: {
				type: "door",
				trigger: "app",
				lockNames: ["Front"],
			},
		});
		expect(await asAda.query(api.log.attempt, { id: bare })).toBeNull();
	});
});

/** `count` wifi rows, `at` from `start` upward, the same person throughout. */
async function seedRun(
	backend: Backend,
	count: number,
	start: number,
	fields: {
		actorId?: Id<"people">;
		personId?: Id<"people">;
		entity?: string;
	} = {}
): Promise<void> {
	await backend.run(async (context) => {
		for (let index = 0; index < count; index++)
			await context.db.insert("activityLog", {
				at: start + index,
				kind: "wifi.updated",
				module: "space",
				page: "space",
				actor: fields.actorId ? "person" : "system",
				...fields,
				details: { type: "fields", fields: ["ssid"] },
			});
	});
}

/** Pages a listBefore cursor to the end with `numberItems` rows a page. */
async function allPages(
	asBoard: ReturnType<Backend["withIdentity"]>,
	filter: Record<string, unknown>,
	before: number,
	numberItems: number
): Promise<string[]> {
	const ids: string[] = [];
	let cursor: string | null = null;
	for (let pages = 0; pages < 1000; pages++) {
		const result: {
			page: { _id: string }[];
			isDone: boolean;
			continueCursor: string;
		} = await asBoard.query(api.log.listBefore, {
			filter,
			before,
			paginationOpts: { numItems: numberItems, cursor },
		});
		ids.push(...result.page.map((row) => row._id));
		if (result.isDone) return ids;
		cursor = result.continueCursor;
	}
	throw new Error("paging did not finish");
}

describe("paging contract", () => {
	it("firstPageFloor is the PAGE-th newest at, or null when one page holds all", async () => {
		const { backend } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		const few = await asBoard.query(api.log.firstPageFloor, { filter: {} });
		expect(few.since).toBeNull();

		await seedRun(backend, LOG_PAGE_SIZE + 5, 1000);
		const many = await asBoard.query(api.log.firstPageFloor, {
			filter: {},
		});
		// Rows at 1000..(1004 + 100); the 100th newest is at 1005 + 4 - 99.
		expect(many.since).toBe(1000 + LOG_PAGE_SIZE + 4 - (LOG_PAGE_SIZE - 1));
	});

	it("listBefore is exclusive of `before` and listSince covers the rest with no overlap", async () => {
		const { backend } = await setup();
		await seedRun(backend, LOG_PAGE_SIZE + 5, 1000);
		const asBoard = backend.withIdentity({ email: BOARD });
		const { since } = await asBoard.query(api.log.firstPageFloor, {
			filter: {},
		});
		expect(since).not.toBeNull();
		const head = await asBoard.query(api.log.listSince, {
			filter: {},
			since,
		});
		const older = await allPages(asBoard, {}, since!, 30);
		const headIds: string[] = head.map((row) => row._id);
		expect(older.some((id) => headIds.includes(id))).toBe(false);
		const headAts = head.map((row) => row.at);
		expect(Math.min(...headAts)).toBe(since);
		const everything = await allPages(asBoard, {}, 10_000, 30);
		const combined = [...headIds, ...older];
		expect(combined).toEqual(everything);
		expect(new Set(combined).size).toBe(combined.length);
	});
});

/** `count` wifi rows all at the same `at`, optionally on an entity. */
async function seedTie(
	backend: Backend,
	count: number,
	at: number,
	fields: { entity?: string; related?: string } = {}
): Promise<void> {
	await backend.run(async (context) => {
		for (let index = 0; index < count; index++)
			await context.db.insert("activityLog", {
				at,
				kind: "wifi.updated",
				module: "space",
				page: "space",
				actor: "system",
				...fields,
				details: { type: "fields", fields: ["ssid"] },
			});
	});
}

describe("paging across equal timestamps", () => {
	it("a cut inside a run of five rows at one `at` resumes with no gap or repeat", async () => {
		const { backend } = await setup();
		await seedRun(backend, 2, 400);
		await seedTie(backend, 5, 500);
		await seedRun(backend, 2, 600);
		const asBoard = backend.withIdentity({ email: BOARD });
		const everything = await allPages(
			asBoard,
			{ module: "space" },
			10_000,
			100
		);
		const paged = await allPages(asBoard, { module: "space" }, 10_000, 2);
		expect(paged).toEqual(everything);
		expect(new Set(paged).size).toBe(paged.length);
		const everyRow = await backend.run((context) =>
			context.db.query("activityLog").collect()
		);
		const spaceIds = everyRow
			.filter((row) => row.module === "space")
			.map((row) => row._id);
		expect([...paged].toSorted()).toEqual([...spaceIds].toSorted());
	});

	it("a cut inside the tie lands mid-tie: the second page holds tied rows", async () => {
		const { backend } = await setup();
		await seedRun(backend, 2, 400);
		await seedTie(backend, 5, 500);
		const asBoard = backend.withIdentity({ email: BOARD });
		const first = await asBoard.query(api.log.listBefore, {
			filter: { module: "space" },
			before: 10_000,
			paginationOpts: { numItems: 2, cursor: null },
		});
		expect(first.page.map((row) => row.at)).toEqual([500, 500]);
		const second = await asBoard.query(api.log.listBefore, {
			filter: { module: "space" },
			before: 10_000,
			paginationOpts: { numItems: 2, cursor: first.continueCursor },
		});
		expect(second.page.map((row) => row.at)).toEqual([500, 500]);
		expect(second.isDone).toBe(false);
	});

	it("a tie that spans entity and related rows resumes across a cut", async () => {
		const { backend, perkKey, rows } = await setup();
		await seedRun(backend, 1, 690, { entity: perkKey });
		await seedTie(backend, 3, 700, { entity: perkKey });
		await seedTie(backend, 1, 700, {
			entity: "perkRequests:r9",
			related: perkKey,
		});
		await seedRun(backend, 1, 710, { entity: perkKey });
		const asBoard = backend.withIdentity({ email: BOARD });
		const paged = await allPages(asBoard, { entity: perkKey }, 10_000, 2);
		const whole = await allPages(asBoard, { entity: perkKey }, 10_000, 100);
		expect(paged).toEqual(whole);
		expect(new Set(paged).size).toBe(paged.length);
		expect(paged).toContain(rows.requestStatus);
		expect(paged).toHaveLength(whole.length);
	});

	it("a malformed cursor returns an empty finished page, without throwing", async () => {
		const { backend } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		const result = await asBoard.query(api.log.listBefore, {
			filter: {},
			before: 10_000,
			paginationOpts: { numItems: 2, cursor: "not-a-cursor" },
		});
		expect(result).toEqual({ page: [], isDone: true, continueCursor: "" });
	});
});

describe("module with actor or person narrowing", () => {
	it("module + actor returns only that module's rows by that actor", async () => {
		const { backend, boId, rows } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		const listed = await asBoard.query(api.log.listSince, {
			filter: { module: "perks", actor: boId },
			since: null,
		});
		expect(listed.map((row) => row._id)).toEqual([
			rows.requestStatus,
			rows.perkUpdated,
			rows.perkCreated,
		]);
	});

	it("module + person returns only that module's rows about that person", async () => {
		const { backend, adaId, rows } = await setup();
		await seedRow(backend, {
			at: 350,
			kind: "task.created",
			module: "tasks",
			personId: adaId,
			actorId: adaId,
			entity: "tasks:t9",
			label: "Ada's task",
			details: { type: "none" },
		});
		const asBoard = backend.withIdentity({ email: BOARD });
		const listed = await asBoard.query(api.log.listSince, {
			filter: { module: "perks", person: adaId },
			since: null,
		});
		expect(listed.map((row) => row._id)).toEqual([rows.requestStatus]);
	});
});

/** Adds a door row and a tv row, both on the space page. */
async function withSpaceRows(
	backend: Backend,
	boId: Id<"people">,
	adaId: Id<"people">
) {
	const door = await seedRow(backend, {
		at: 500,
		kind: "door.unlock",
		module: "door",
		actorId: boId,
		personId: adaId,
		label: "Front door",
		details: { type: "none" },
	});
	const tv = await seedRow(backend, {
		at: 510,
		kind: "tv.slide_created",
		module: "tv",
		actorId: boId,
		label: "Welcome slide",
		details: { type: "none" },
	});
	return { door, tv };
}

describe("page narrowing", () => {
	it("page space returns door, wifi and tv rows and no people row", async () => {
		const { backend, boId, adaId, rows } = await setup();
		const { door, tv } = await withSpaceRows(backend, boId, adaId);
		await seedRow(backend, {
			at: 520,
			kind: "person.note_added",
			module: "people",
			actorId: boId,
			personId: adaId,
			label: "Ada note",
			details: { type: "none" },
		});
		const asBoard = backend.withIdentity({ email: BOARD });
		const listed = await asBoard.query(api.log.listSince, {
			filter: { page: "space" },
			since: null,
		});
		expect(listed.map((row) => row._id)).toEqual([tv, door, rows.wifi]);
	});

	it("page space with actor returns only that actor's space rows", async () => {
		const { backend, boId, adaId } = await setup();
		const { door, tv } = await withSpaceRows(backend, boId, adaId);
		const asBoard = backend.withIdentity({ email: BOARD });
		const listed = await asBoard.query(api.log.listSince, {
			filter: { page: "space", actor: boId },
			since: null,
		});
		expect(listed.map((row) => row._id)).toEqual([tv, door]);
	});

	it("page space with person returns only that person's space rows", async () => {
		const { backend, boId, adaId } = await setup();
		const { door } = await withSpaceRows(backend, boId, adaId);
		const asBoard = backend.withIdentity({ email: BOARD });
		const listed = await asBoard.query(api.log.listSince, {
			filter: { page: "space", person: adaId },
			since: null,
		});
		expect(listed.map((row) => row._id)).toEqual([door]);
	});

	it("page space with actor and person returns only that pair's space rows", async () => {
		const { backend, boId, adaId, goneId } = await setup();
		const { door } = await withSpaceRows(backend, boId, adaId);
		await seedRow(backend, {
			at: 505,
			kind: "door.unlock",
			module: "door",
			actorId: boId,
			personId: goneId,
			label: "Back door",
			details: { type: "none" },
		});
		const asBoard = backend.withIdentity({ email: BOARD });
		const listed = await asBoard.query(api.log.listSince, {
			filter: { page: "space", actor: boId, person: adaId },
			since: null,
		});
		expect(listed.map((row) => row._id)).toEqual([door]);
	});

	it("entity with page returns only the entity's rows on that page", async () => {
		const { backend, boId, perkKey, rows } = await setup();
		await seedRow(backend, {
			at: 505,
			kind: "door.unlock",
			module: "door",
			actorId: boId,
			entity: perkKey,
			label: "Cloud credits",
			details: { type: "none" },
		});
		const asBoard = backend.withIdentity({ email: BOARD });
		const listed = await asBoard.query(api.log.listSince, {
			filter: { entity: perkKey, page: "perks" },
			since: null,
		});
		expect(listed.map((row) => row._id)).toEqual([
			rows.requestStatus,
			rows.perkUpdated,
			rows.perkCreated,
		]);
	});

	it("search with a module and a page that disagree returns an empty page", async () => {
		const { backend, boId, adaId } = await setup();
		await withSpaceRows(backend, boId, adaId);
		const asBoard = backend.withIdentity({ email: BOARD });
		const found = await asBoard.query(api.log.search, {
			text: "front",
			module: "door",
			page: "community",
			paginationOpts: PAGE,
		});
		expect(found.page).toEqual([]);
	});

	it("page space with module door returns only door rows", async () => {
		const { backend, boId, adaId } = await setup();
		const { door } = await withSpaceRows(backend, boId, adaId);
		const asBoard = backend.withIdentity({ email: BOARD });
		const listed = await asBoard.query(api.log.listSince, {
			filter: { page: "space", module: "door" },
			since: null,
		});
		expect(listed.map((row) => row._id)).toEqual([door]);
	});

	it("page community with module door returns no rows", async () => {
		const { backend, boId, adaId } = await setup();
		await withSpaceRows(backend, boId, adaId);
		const asBoard = backend.withIdentity({ email: BOARD });
		const listed = await asBoard.query(api.log.listSince, {
			filter: { page: "community", module: "door" },
			since: null,
		});
		expect(listed).toEqual([]);
	});

	it("search with page space matches only rows on that page", async () => {
		const { backend, boId, adaId, rows } = await setup();
		const { tv } = await withSpaceRows(backend, boId, adaId);
		const asBoard = backend.withIdentity({ email: BOARD });
		const onSpace = await asBoard.query(api.log.search, {
			text: "welcome",
			page: "space",
			paginationOpts: PAGE,
		});
		expect(onSpace.page.map((row) => row._id)).toEqual([tv]);

		const credits = await asBoard.query(api.log.search, {
			text: "credits",
			page: "space",
			paginationOpts: PAGE,
		});
		expect(credits.page).toEqual([]);
		const onPerks = await asBoard.query(api.log.search, {
			text: "credits",
			page: "perks",
			paginationOpts: PAGE,
		});
		expect(onPerks.page.map((row) => row._id)).toContain(rows.perkCreated);
	});
});

describe("log.forSubject with side both", () => {
	it("merges a person's subject and actor rows newest first, each marked with its sides", async () => {
		const { backend, adaId, rows } = await setup();
		const self = await seedRow(backend, {
			at: 350,
			kind: "wifi.updated",
			module: "space",
			actorId: adaId,
			personId: adaId,
			details: { type: "fields", fields: ["ssid"] },
		});
		const asBoard = backend.withIdentity({ email: BOARD });
		const both = await asBoard.query(api.log.forSubject, {
			subject: { person: adaId, side: "both" },
		});
		expect(both.map((row) => row._id)).toEqual([
			rows.wifi,
			self,
			rows.requestStatus,
		]);
		expect(both.map((row) => row.sides)).toEqual([
			["by"],
			["about", "by"],
			["about"],
		]);
	});

	it("lists a row on both sides once", async () => {
		const { backend, adaId } = await setup();
		const self = await seedRow(backend, {
			at: 350,
			kind: "wifi.updated",
			module: "space",
			actorId: adaId,
			personId: adaId,
			details: { type: "fields", fields: ["ssid"] },
		});
		const asBoard = backend.withIdentity({ email: BOARD });
		const both = await asBoard.query(api.log.forSubject, {
			subject: { person: adaId, side: "both" },
		});
		expect(both.filter((row) => row._id === self)).toHaveLength(1);
	});

	it("reads each side's SUBJECT_LIMIT newest, then keeps the newest SUBJECT_LIMIT of both together", async () => {
		const { backend, adaId, boId } = await setup();
		await backend.run(async (context) => {
			for (let index = 0; index < SUBJECT_LIMIT + 5; index++) {
				await context.db.insert("activityLog", {
					at: 1000 + index,
					kind: "wifi.updated",
					module: "space",
					page: "space",
					actor: "person",
					actorId: adaId,
					personId: boId,
					details: { type: "fields", fields: ["ssid"] },
				});
				await context.db.insert("activityLog", {
					at: 10_000 + index,
					kind: "wifi.updated",
					module: "space",
					page: "space",
					actor: "person",
					actorId: boId,
					personId: adaId,
					details: { type: "fields", fields: ["ssid"] },
				});
			}
		});
		const asBoard = backend.withIdentity({ email: BOARD });
		const both = await asBoard.query(api.log.forSubject, {
			subject: { person: adaId, side: "both" },
		});
		// The `about` side holds the newest rows of both, so the cap keeps them.
		expect(both).toHaveLength(SUBJECT_LIMIT);
		expect(both[0].at).toBe(10_000 + SUBJECT_LIMIT + 4);
		expect(both.at(-1)?.at).toBe(10_000 + 5);
		expect(both.every((row) => row.sides?.join() === "about")).toBe(true);
		const ats = both.map((row) => row.at);
		expect(ats).toEqual(ats.toSorted((first, second) => second - first));
	});

	it("returns only the newest SUBJECT_LIMIT rows of both sides together", async () => {
		const { backend, adaId, boId } = await setup();
		const newerBy = await backend.run(async (context) => {
			const ids: Id<"activityLog">[] = [];
			for (let index = 0; index < SUBJECT_LIMIT; index++)
				ids.push(
					await context.db.insert("activityLog", {
						at: 50_000 + index,
						kind: "wifi.updated",
						module: "space",
						page: "space",
						actor: "person",
						actorId: adaId,
						personId: boId,
						details: { type: "fields", fields: ["ssid"] },
					})
				);
			for (let index = 0; index < 5; index++)
				await context.db.insert("activityLog", {
					at: 1000 + index,
					kind: "wifi.updated",
					module: "space",
					page: "space",
					actor: "person",
					actorId: boId,
					personId: adaId,
					details: { type: "fields", fields: ["ssid"] },
				});
			return ids;
		});
		const asBoard = backend.withIdentity({ email: BOARD });
		const both = await asBoard.query(api.log.forSubject, {
			subject: { person: adaId, side: "both" },
		});
		expect(both).toHaveLength(SUBJECT_LIMIT);
		expect(new Set(both.map((row) => row._id))).toEqual(new Set(newerBy));
		expect(both.every((row) => row.sides?.join() === "by")).toBe(true);
	});

	it("marks a one-side history with the side it was read by", async () => {
		const { backend, adaId, rows } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		const about = await asBoard.query(api.log.forSubject, {
			subject: { person: adaId, side: "about" },
		});
		expect(about.map((row) => row.sides)).toEqual([["about"]]);
		expect(about[0]._id).toBe(rows.requestStatus);
	});
});

describe("forSubject and head limits", () => {
	it("caps a `by` history at SUBJECT_LIMIT, newest kept", async () => {
		const { backend, boId } = await setup();
		await seedRun(backend, SUBJECT_LIMIT + 1, 2000, { actorId: boId });
		const asBoard = backend.withIdentity({ email: BOARD });
		const by = await asBoard.query(api.log.forSubject, {
			subject: { person: boId, side: "by" },
		});
		expect(by).toHaveLength(SUBJECT_LIMIT);
		expect(by[0].at).toBe(2000 + SUBJECT_LIMIT);
	});

	it("listSince reads at most LOG_HEAD_MAX rows, newest first", async () => {
		const { backend } = await setup();
		await seedRun(backend, LOG_HEAD_MAX + 1, 5000);
		const asBoard = backend.withIdentity({ email: BOARD });
		const head = await asBoard.query(api.log.listSince, {
			filter: {},
			since: 5000,
		});
		expect(head).toHaveLength(LOG_HEAD_MAX);
		expect(head[0].at).toBe(5000 + LOG_HEAD_MAX);
	});
});

describe("filter clauses the index does not pin", () => {
	it("module + actor + person keeps the person clause", async () => {
		const { backend, boId, adaId, rows } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		const listed = await asBoard.query(api.log.listSince, {
			filter: { module: "perks", actor: boId, person: adaId },
			since: null,
		});
		expect(listed.map((row) => row._id)).toEqual([rows.requestStatus]);
	});

	it("entity + actor + person applies the actor and person clauses", async () => {
		const { backend, boId, adaId, perkKey, rows } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		const listed = await asBoard.query(api.log.listSince, {
			filter: { entity: perkKey, actor: boId, person: adaId },
			since: null,
		});
		expect(listed.map((row) => row._id)).toEqual([rows.requestStatus]);
	});
});

describe("actor and person without a module", () => {
	it("reads the rows by that actor about that person", async () => {
		const { backend, boId, adaId, rows } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		const listed = await asBoard.query(api.log.listSince, {
			filter: { actor: boId, person: adaId },
			since: null,
		});
		expect(listed.map((row) => row._id)).toEqual([rows.requestStatus]);
	});
});

describe("malformed people ids", () => {
	it("every read answers empty for an id that names no person, and never throws", async () => {
		const { backend } = await setup();
		const asBoard = backend.withIdentity({ email: BOARD });
		const bad = "not-an-id";
		expect(
			await asBoard.query(api.log.listSince, {
				filter: { actor: bad },
				since: null,
			})
		).toEqual([]);
		expect(
			await asBoard.query(api.log.listSince, {
				filter: { person: bad },
				since: null,
			})
		).toEqual([]);
		expect(
			await asBoard.query(api.log.firstPageFloor, {
				filter: { actor: bad },
			})
		).toEqual({ since: null });
		expect(
			await asBoard.query(api.log.listBefore, {
				filter: { person: bad },
				before: Date.now(),
				paginationOpts: PAGE,
			})
		).toEqual({ page: [], isDone: true, continueCursor: "" });
		expect(
			await asBoard.query(api.log.search, {
				text: "perk",
				actor: bad,
				paginationOpts: PAGE,
			})
		).toEqual({ page: [], isDone: true, continueCursor: "" });
		expect(
			await asBoard.query(api.log.forSubject, {
				subject: { person: bad, side: "about" },
			})
		).toEqual([]);
	});
});

describe("log constants", () => {
	it("the live head holds more rows than one page, so headMax can exceed pageSize", () => {
		expect(LOG_HEAD_MAX).toBeGreaterThan(LOG_PAGE_SIZE);
	});
});

describe("log queries and the search text", () => {
	it("never returns searchText, which only the search index reads", async () => {
		const { backend, boId, adaId } = await setup();
		await backend.run((context) =>
			context.db.insert("activityLog", {
				at: 100,
				kind: "person.note_added",
				module: "people",
				page: "community",
				actor: "person",
				actorId: boId,
				personId: adaId,
				details: { type: "none" },
				searchText: "added note bo example",
			})
		);
		const asBoard = backend.withIdentity({ email: BOARD });
		const rows = await asBoard.query(api.log.forSubject, {
			subject: { person: adaId, side: "about" },
		});
		expect(rows.some((row) => row.at === 100)).toBe(true);
		for (const row of rows) expect(row).not.toHaveProperty("searchText");
	});
});
