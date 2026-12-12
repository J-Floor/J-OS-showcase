import { convexTest } from "convex-test";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	type MockInstance,
	vi,
} from "vitest";

import { api } from "../_generated/api";
import { entityKey } from "../lib/activity/entry.ts";
import { logActivity } from "../lib/activity/log.ts";
import { DOOR_LOG_PAGE_SIZE } from "../lib/constants.ts";
import schema from "../schema.ts";

const modules = import.meta.glob("../**/*.*s");

const T0 = Date.UTC(2026, 11, 12, 9, 0);
const BOARD = "board@example.com";
const MEMBER = "ada@example.com";

/** A board member, a member, a perk and a request by the member, all seeded
 *  with the activity rows the old endpoints now read from. */
async function seed() {
	const backend = convexTest(schema, modules);
	const ids = await backend.run(async (context) => {
		const boardId = await context.db.insert("people", {
			email: BOARD,
			firstName: "Bo",
			lastName: "Ard",
			tier: "board",
			stage: "active",
			stageSince: 0,
		});
		const adaId = await context.db.insert("people", {
			email: MEMBER,
			firstName: "Ada",
			lastName: "Lovelace",
			tier: "member",
			stage: "active",
			stageSince: 0,
		});
		const perkId = await context.db.insert("perks", {
			partner: "Example Cloud",
			title: "Cloud credits",
			terms: "Credits for the first year.",
			category: "cloud",
			createdAt: T0,
		});
		const requestId = await context.db.insert("perkRequests", {
			perkId,
			personId: adaId,
			requestedAt: T0,
			status: "granted",
			statusAt: T0 + 900,
			statusById: boardId,
		});
		return { boardId, adaId, perkId, requestId };
	});
	return { backend, ...ids };
}

describe("legacy log endpoints", () => {
	let log: MockInstance<typeof console.log>;

	beforeEach(() => {
		log = vi.spyOn(console, "log").mockImplementation(() => null);
	});

	afterEach(() => {
		log.mockRestore();
	});

	it("listForPerson drops a field edit that carries no before or after", async () => {
		const { backend, boardId, adaId } = await seed();
		await backend.run(async (context) => {
			await logActivity(context, {
				kind: "person.field_edit",
				actorId: boardId,
				personId: adaId,
				at: T0 + 150,
				details: { type: "fieldEdit", field: "venture" },
			});
		});

		const history = await backend
			.withIdentity({ email: BOARD })
			.query(api.personEvents.listForPerson, { personId: adaId });

		expect(history.map((entry) => entry.kind)).not.toContain("field_edit");
	});

	it("listForPerson returns the old history shapes, newest first, and logs its line", async () => {
		const { backend, boardId, adaId, perkId, requestId } = await seed();
		await backend.run(async (context) => {
			const perkEntity = entityKey("perkRequests", requestId);
			const perkRelated = entityKey("perks", perkId);
			await logActivity(context, {
				kind: "perkRequest.requested",
				actorId: adaId,
				personId: adaId,
				at: T0 + 10,
				entity: perkEntity,
				related: perkRelated,
				label: "Cloud credits",
				details: { type: "perkRequest", status: "requested" },
			});
			await logActivity(context, {
				kind: "person.transition",
				actorId: boardId,
				personId: adaId,
				at: T0 + 100,
				details: {
					type: "transition",
					event: "APPROVE",
					from: "prospect",
					to: "member",
				},
			});
			await logActivity(context, {
				kind: "person.field_edit",
				actorId: boardId,
				personId: adaId,
				at: T0 + 200,
				details: {
					type: "fieldEdit",
					field: "board.notes",
					before: "old",
					after: "new",
				},
			});
			await logActivity(context, {
				kind: "person.step",
				actorId: adaId,
				personId: adaId,
				at: T0 + 300,
				details: { type: "step", stepId: "rules" },
			});
			await logActivity(context, {
				kind: "person.email",
				system: true,
				personId: adaId,
				at: T0 + 400,
				details: { type: "email", template: "welcome" },
			});
			await logActivity(context, {
				kind: "person.wifi_open",
				actorId: adaId,
				personId: adaId,
				at: T0 + 500,
				details: { type: "none" },
			});
			await logActivity(context, {
				kind: "person.merge",
				actorId: boardId,
				personId: adaId,
				at: T0 + 600,
				details: { type: "merge", droppedEmail: "old@example.com" },
			});
			await logActivity(context, {
				kind: "door.unlock",
				actorId: adaId,
				personId: adaId,
				at: T0 + 700,
				label: "Front",
				slot: "downstairs",
				outcome: "ok",
				details: {
					type: "door",
					trigger: "app",
					lockNames: ["Front"],
					durationMs: 3000,
				},
			});
			await logActivity(context, {
				kind: "door.override",
				actorId: boardId,
				personId: adaId,
				at: T0 + 800,
				details: { type: "doorOverride", state: "force_on" },
			});
			await logActivity(context, {
				kind: "perkRequest.status",
				actorId: boardId,
				personId: adaId,
				at: T0 + 900,
				entity: perkEntity,
				related: perkRelated,
				label: "Cloud credits",
				details: { type: "perkRequest", status: "granted" },
			});
			// Kinds the old readers do not know: left out, never sent.
			await logActivity(context, {
				kind: "person.note_added",
				actorId: boardId,
				personId: adaId,
				at: T0 + 950,
				details: { type: "none" },
			});
			await logActivity(context, {
				kind: "perk.created",
				actorId: boardId,
				personId: adaId,
				at: T0 + 960,
				entity: entityKey("perks", perkId),
				details: { type: "none" },
			});
			// A door grant belongs to the door log, not to a person's history.
			await logActivity(context, {
				kind: "door.grant",
				system: true,
				personId: adaId,
				at: T0 + 970,
				outcome: "ok",
				details: {
					type: "door",
					trigger: "lifecycle",
					lockNames: ["Front"],
				},
			});
		});

		const history = await backend
			.withIdentity({ email: BOARD })
			.query(api.personEvents.listForPerson, { personId: adaId });

		expect(history.map((entry) => entry.kind)).toEqual([
			"perk",
			"door",
			"door_action",
			"merge",
			"wifi",
			"email",
			"step",
			"field_edit",
			"transition",
			"perk",
		]);
		expect(history[0]).toMatchObject({
			kind: "perk",
			event: "granted",
			perkId,
			perkRequestId: requestId,
			perkTitle: "Cloud credits",
			partner: "Example Cloud",
			actorName: "Bo Ard",
		});
		expect(history[1]).toMatchObject({ kind: "door", after: "force_on" });
		expect(history[2]).toMatchObject({
			kind: "door_action",
			action: "unlock",
			slot: "downstairs",
			outcome: "ok",
			actorName: "Ada Lovelace",
		});
		expect(history[3]).toMatchObject({
			kind: "merge",
			personId: adaId,
			meta: { droppedEmail: "old@example.com" },
		});
		expect(history[4]).toMatchObject({ kind: "wifi" });
		expect(history[5]).toMatchObject({ kind: "email", meta: "welcome" });
		expect(history[6]).toMatchObject({ kind: "step", meta: "rules" });
		expect(history[7]).toMatchObject({
			kind: "field_edit",
			field: "board.notes",
			before: "old",
			after: "new",
		});
		expect(history[8]).toMatchObject({
			kind: "transition",
			event: "APPROVE",
			from: "prospect",
			to: "member",
			actorName: "Bo Ard",
		});
		expect(history[9]).toMatchObject({
			kind: "perk",
			event: "requested",
		});
		expect(log).toHaveBeenCalledWith(
			"legacy endpoint called: personEvents.listForPerson"
		);
	});

	it("perkRequestHistory returns only the request's own events, newest first, and logs its line", async () => {
		const { backend, boardId, adaId, perkId, requestId } = await seed();
		await backend.run(async (context) => {
			const otherId = await context.db.insert("perkRequests", {
				perkId,
				personId: adaId,
				requestedAt: T0,
				status: "requested",
				statusAt: T0,
			});
			await logActivity(context, {
				kind: "perkRequest.requested",
				actorId: adaId,
				personId: adaId,
				at: T0 + 10,
				entity: entityKey("perkRequests", requestId),
				related: entityKey("perks", perkId),
				details: { type: "perkRequest", status: "requested" },
			});
			await logActivity(context, {
				kind: "perkRequest.status",
				actorId: boardId,
				personId: adaId,
				at: T0 + 900,
				entity: entityKey("perkRequests", requestId),
				related: entityKey("perks", perkId),
				details: { type: "perkRequest", status: "granted" },
			});
			await logActivity(context, {
				kind: "perkRequest.requested",
				actorId: adaId,
				personId: adaId,
				at: T0 + 950,
				entity: entityKey("perkRequests", otherId),
				related: entityKey("perks", perkId),
				details: { type: "perkRequest", status: "requested" },
			});
		});

		const history = await backend
			.withIdentity({ email: BOARD })
			.query(api.perkRequests.perkRequestHistory, { requestId });

		expect(
			history.map((entry) => [
				entry.kind,
				entry.kind === "perk" ? entry.event : undefined,
				entry.actorId,
			])
		).toEqual([
			["perk", "granted", boardId],
			["perk", "requested", adaId],
		]);
		expect(log).toHaveBeenCalledWith(
			"legacy endpoint called: perkRequests.perkRequestHistory"
		);
	});

	it("the door log queries return the old door rows, with names joined, and log their lines", async () => {
		const { backend, boardId, adaId } = await seed();
		await backend.run(async (context) => {
			for (let index = 1; index <= DOOR_LOG_PAGE_SIZE + 1; index++)
				await logActivity(context, {
					kind: "door.unlock",
					actorId: adaId,
					personId: adaId,
					at: T0 + index,
					label: "Front",
					slot: "downstairs",
					outcome: "ok",
					details: {
						type: "door",
						trigger: "app",
						lockNames: ["Front"],
					},
				});
			await logActivity(context, {
				kind: "door.override",
				actorId: boardId,
				personId: adaId,
				at: T0 + 5000,
				details: { type: "doorOverride", state: "none" },
			});
			await logActivity(context, {
				kind: "person.transition",
				actorId: boardId,
				personId: adaId,
				at: T0 + 5001,
				details: { type: "transition", event: "APPROVE" },
			});
		});
		const board = backend.withIdentity({ email: BOARD });

		// The override and the transition are not door rows: the floor is the
		// DOOR_LOG_PAGE_SIZE-th newest of the door rows alone.
		const { since } = await board.query(api.doorLog.firstPageFloor, {});
		expect(since).toBe(T0 + 2);
		expect(log).toHaveBeenCalledWith(
			"legacy endpoint called: doorLog.firstPageFloor"
		);

		const head = await board.query(api.doorLog.listSince, {
			since: since ?? null,
		});
		expect(head).toHaveLength(DOOR_LOG_PAGE_SIZE);
		expect(head[0]).toMatchObject({
			operation: "unlock",
			trigger: "app",
			outcome: "ok",
			slot: "downstairs",
			lockNames: ["Front"],
			email: MEMBER,
			name: "Ada Lovelace",
			actorName: "Ada Lovelace",
			at: T0 + DOOR_LOG_PAGE_SIZE + 1,
		});
		expect(log).toHaveBeenCalledWith(
			"legacy endpoint called: doorLog.listSince"
		);

		const chunk = await board.query(api.doorLog.listBefore, {
			before: T0 + 1000,
			paginationOpts: { numItems: 2, cursor: null },
		});
		expect(chunk.page.map((row) => row.at)).toEqual([
			T0 + DOOR_LOG_PAGE_SIZE + 1,
			T0 + DOOR_LOG_PAGE_SIZE,
		]);
		expect(log).toHaveBeenCalledWith(
			"legacy endpoint called: doorLog.listBefore"
		);
	});

	it("keeps each gate: a member is refused on the board-only queries", async () => {
		const { backend, adaId, requestId } = await seed();
		const member = backend.withIdentity({ email: MEMBER });
		await expect(
			member.query(api.personEvents.listForPerson, { personId: adaId })
		).rejects.toThrow(/Forbidden/);
		await expect(
			member.query(api.perkRequests.perkRequestHistory, { requestId })
		).rejects.toThrow(/Forbidden/);
		await expect(
			member.query(api.doorLog.firstPageFloor, {})
		).rejects.toThrow(/Forbidden/);
	});

	it("attempt returns the caller's own activity attempt and null for someone else's", async () => {
		const { backend, adaId } = await seed();
		const id = await backend.run((context) =>
			logActivity(context, {
				kind: "door.unlock",
				actorId: adaId,
				personId: adaId,
				at: T0 + 200,
				label: "Front",
				slot: "downstairs",
				outcome: "ok",
				details: {
					type: "door",
					trigger: "app",
					lockNames: ["Front"],
					durationMs: 3000,
					actuation: "actuated",
					requestedAt: T0 + 200,
					actuatedAt: T0 + 300,
				},
			})
		);

		expect(
			await backend
				.withIdentity({ email: MEMBER })
				.query(api.doorLog.attempt, { id })
		).toEqual({
			actuation: "actuated",
			durationMs: 3000,
			requestedAt: T0 + 200,
			actuatedAt: T0 + 300,
		});
		expect(
			await backend
				.withIdentity({ email: BOARD })
				.query(api.doorLog.attempt, { id })
		).toBeNull();
		expect(log).toHaveBeenCalledWith(
			"legacy endpoint called: doorLog.attempt"
		);
	});
});

/** Door unlocks by `personId` at each `at`, as the app writes them. */
async function unlocks(
	backend: Awaited<ReturnType<typeof seed>>["backend"],
	personId: Awaited<ReturnType<typeof seed>>["adaId"],
	ats: number[]
): Promise<void> {
	await backend.run(async (context) => {
		for (const at of ats)
			await logActivity(context, {
				kind: "door.unlock",
				actorId: personId,
				personId,
				at,
				label: "Front",
				slot: "downstairs",
				outcome: "ok",
				details: { type: "door", trigger: "app", lockNames: ["Front"] },
			});
	});
}

describe("legacy log endpoints: floor, paging and scoping", () => {
	let log: MockInstance<typeof console.log>;

	beforeEach(() => {
		log = vi.spyOn(console, "log").mockImplementation(() => null);
	});

	afterEach(() => {
		log.mockRestore();
	});

	it("splits the door log at the floor with no gap or overlap", async () => {
		const { backend, adaId } = await seed();
		const total = DOOR_LOG_PAGE_SIZE + 25;
		await unlocks(
			backend,
			adaId,
			Array.from({ length: total }, (_, index) => index + 1)
		);
		const board = backend.withIdentity({ email: BOARD });

		const { since } = await board.query(api.doorLog.firstPageFloor, {});
		expect(since).toBe(total - DOOR_LOG_PAGE_SIZE + 1);

		const head = await board.query(api.doorLog.listSince, { since });
		expect(head).toHaveLength(DOOR_LOG_PAGE_SIZE);
		expect(head.map((row) => row.at)).toEqual(
			Array.from(
				{ length: DOOR_LOG_PAGE_SIZE },
				(_, index) => total - index
			)
		);

		const older = await board.query(api.doorLog.listBefore, {
			before: since ?? 0,
			paginationOpts: { numItems: DOOR_LOG_PAGE_SIZE, cursor: null },
		});
		expect(older.page).toHaveLength(25);
		expect(older.isDone).toBe(true);

		const ids = [...head, ...older.page].map((row) => row._id);
		expect(new Set(ids).size).toBe(total);
	});

	it("keeps rows tied with the floor in the head only", async () => {
		const { backend, adaId } = await seed();
		await unlocks(backend, adaId, [
			...Array.from({ length: 10 }, (_, index) => index + 1),
			500,
			500,
			500,
			...Array.from(
				{ length: DOOR_LOG_PAGE_SIZE - 2 },
				(_, index) => 1000 + index
			),
		]);
		const board = backend.withIdentity({ email: BOARD });

		const { since } = await board.query(api.doorLog.firstPageFloor, {});
		expect(since).toBe(500);
		const head = await board.query(api.doorLog.listSince, { since });
		expect(head.filter((row) => row.at === 500)).toHaveLength(3);

		const older = await board.query(api.doorLog.listBefore, {
			before: since ?? 0,
			paginationOpts: { numItems: DOOR_LOG_PAGE_SIZE, cursor: null },
		});
		expect(older.page.some((row) => row.at === 500)).toBe(false);
		expect(older.page).toHaveLength(10);
	});

	it("returns a null floor and the whole log when it fits one page", async () => {
		const { backend, adaId } = await seed();
		await unlocks(
			backend,
			adaId,
			Array.from({ length: DOOR_LOG_PAGE_SIZE }, (_, index) => index + 1)
		);
		const board = backend.withIdentity({ email: BOARD });

		const { since } = await board.query(api.doorLog.firstPageFloor, {});
		expect(since).toBeNull();
		const rows = await board.query(api.doorLog.listSince, { since });
		expect(rows).toHaveLength(DOOR_LOG_PAGE_SIZE);
	});

	it("shows a row inserted after the floor in the head", async () => {
		const { backend, adaId } = await seed();
		await unlocks(
			backend,
			adaId,
			Array.from(
				{ length: DOOR_LOG_PAGE_SIZE + 5 },
				(_, index) => index + 1
			)
		);
		const board = backend.withIdentity({ email: BOARD });
		const { since } = await board.query(api.doorLog.firstPageFloor, {});

		await unlocks(backend, adaId, [9999]);

		const head = await board.query(api.doorLog.listSince, { since });
		expect(head).toHaveLength(DOOR_LOG_PAGE_SIZE + 1);
		expect(head[0]?.at).toBe(9999);
	});

	it("resolves actorName in the head and in older chunks, and pages strictly before the bound", async () => {
		const { backend, adaId, boardId } = await seed();
		await backend.run(async (context) => {
			await logActivity(context, {
				kind: "door.unlock",
				actorId: boardId,
				personId: adaId,
				at: 1,
				label: "Front",
				slot: "downstairs",
				outcome: "ok",
				details: { type: "door", trigger: "app", lockNames: ["Front"] },
			});
			await logActivity(context, {
				kind: "door.unlock",
				system: true,
				personId: adaId,
				at: 2,
				label: "Front",
				slot: "downstairs",
				outcome: "ok",
				details: { type: "door", trigger: "app", lockNames: ["Front"] },
			});
		});
		const board = backend.withIdentity({ email: BOARD });

		const head = await board.query(api.doorLog.listSince, { since: null });
		expect(head.map((row) => row.actorName)).toEqual([undefined, "Bo Ard"]);

		// `before` is exclusive: the row at 2 is not in the chunk before 2.
		const older = await board.query(api.doorLog.listBefore, {
			before: 2,
			paginationOpts: { numItems: DOOR_LOG_PAGE_SIZE, cursor: null },
		});
		expect(older.page.map((row) => row.at)).toEqual([1]);
		expect(older.page.map((row) => row.actorName)).toEqual(["Bo Ard"]);
	});

	it("refuses a member on the door log queries", async () => {
		const { backend } = await seed();
		const member = backend.withIdentity({ email: MEMBER });
		await expect(
			member.query(api.doorLog.listSince, { since: null })
		).rejects.toThrow(/Forbidden/);
		await expect(
			member.query(api.doorLog.listBefore, {
				before: 1,
				paginationOpts: { numItems: 1, cursor: null },
			})
		).rejects.toThrow(/Forbidden/);
	});

	it("lists only the person's own rows, and an empty list for a person with none", async () => {
		const { backend, boardId, adaId } = await seed();
		const { cyId, emptyId } = await backend.run(async (context) => ({
			cyId: await context.db.insert("people", {
				email: "cy@example.com",
				firstName: "Cy",
				lastName: "Borg",
				tier: "member",
				stage: "active",
				stageSince: 0,
			}),
			emptyId: await context.db.insert("people", {
				email: "em@example.com",
				firstName: "Em",
				lastName: "Pty",
				tier: "member",
				stage: "active",
				stageSince: 0,
			}),
		}));
		await backend.run(async (context) => {
			await logActivity(context, {
				kind: "person.transition",
				actorId: boardId,
				personId: adaId,
				at: 10,
				details: { type: "transition", event: "APPROVE" },
			});
			await logActivity(context, {
				kind: "person.transition",
				actorId: boardId,
				personId: cyId,
				at: 50,
				details: { type: "transition", event: "APPROVE" },
			});
			await logActivity(context, {
				kind: "door.unlock",
				actorId: cyId,
				personId: cyId,
				at: 60,
				label: "Front",
				slot: "downstairs",
				outcome: "ok",
				details: { type: "door", trigger: "app", lockNames: ["Front"] },
			});
		});
		const board = backend.withIdentity({ email: BOARD });

		const ada = await board.query(api.personEvents.listForPerson, {
			personId: adaId,
		});
		expect(ada.map((entry) => entry.kind)).toEqual(["transition"]);

		const cy = await board.query(api.personEvents.listForPerson, {
			personId: cyId,
		});
		expect(cy.map((entry) => entry.kind)).toEqual([
			"door_action",
			"transition",
		]);

		expect(
			await board.query(api.personEvents.listForPerson, {
				personId: emptyId,
			})
		).toEqual([]);
	});
});

describe("legacy log endpoints: caps, ids and fallbacks", () => {
	let log: MockInstance<typeof console.log>;

	beforeEach(() => {
		log = vi.spyOn(console, "log").mockImplementation(() => null);
	});

	afterEach(() => {
		log.mockRestore();
	});

	it("keeps a person's events when their door rows outnumber the door cap", async () => {
		const { backend, boardId, adaId } = await seed();
		const DOOR_ACTION_CAP = 100;
		await backend.run(async (context) => {
			await logActivity(context, {
				kind: "person.transition",
				actorId: boardId,
				personId: adaId,
				at: 1,
				details: { type: "transition", event: "APPROVE" },
			});
		});
		await unlocks(
			backend,
			adaId,
			Array.from(
				{ length: DOOR_ACTION_CAP + 20 },
				(_, index) => 1000 + index
			)
		);

		const history = await backend
			.withIdentity({ email: BOARD })
			.query(api.personEvents.listForPerson, { personId: adaId });
		const kinds = history.map((entry) => entry.kind);
		expect(kinds.filter((kind) => kind === "door_action")).toHaveLength(
			DOOR_ACTION_CAP
		);
		expect(kinds).toContain("transition");
	});

	it("attempt accepts a doorLog-table id queued before the move", async () => {
		const { backend, adaId } = await seed();
		const id = await backend.run((context) =>
			context.db.insert("doorLog", {
				at: T0,
				operation: "unlock",
				trigger: "app",
				email: MEMBER,
				name: "Ada Lovelace",
				lockNames: ["Front"],
				outcome: "ok",
				personId: adaId,
				slot: "downstairs",
				durationMs: 3000,
				actuation: "unconfirmed",
				requestedAt: T0,
			})
		);

		expect(
			await backend
				.withIdentity({ email: MEMBER })
				.query(api.doorLog.attempt, { id })
		).toEqual({
			actuation: "unconfirmed",
			durationMs: 3000,
			requestedAt: T0,
		});
		expect(
			await backend
				.withIdentity({ email: BOARD })
				.query(api.doorLog.attempt, { id })
		).toBeNull();
	});

	it("actorName is undefined for a row with no actor", async () => {
		const { backend, adaId } = await seed();
		await backend.run(async (context) => {
			await logActivity(context, {
				kind: "door.unlock",
				system: true,
				personId: adaId,
				at: 7,
				label: "Front",
				slot: "downstairs",
				outcome: "ok",
				details: { type: "door", trigger: "app", lockNames: ["Front"] },
			});
		});

		const rows = await backend
			.withIdentity({ email: BOARD })
			.query(api.doorLog.listSince, { since: null });
		expect(rows).toHaveLength(1);
		expect(rows[0]?.actorName).toBeUndefined();
	});

	it("the door log queries include grant and revoke rows, and leave out overrides", async () => {
		const { backend, boardId, adaId } = await seed();
		await backend.run(async (context) => {
			await logActivity(context, {
				kind: "door.grant",
				system: true,
				personId: adaId,
				at: 5,
				outcome: "ok",
				details: { type: "door", trigger: "lifecycle", lockNames: [] },
			});
			await logActivity(context, {
				kind: "door.revoke",
				system: true,
				personId: adaId,
				at: 6,
				outcome: "ok",
				details: { type: "door", trigger: "lifecycle", lockNames: [] },
			});
			await logActivity(context, {
				kind: "door.override",
				actorId: boardId,
				personId: adaId,
				at: 8,
				details: { type: "doorOverride", state: "force_on" },
			});
			await logActivity(context, {
				kind: "door.unlock",
				actorId: boardId,
				personId: adaId,
				at: 7,
				label: "Front",
				slot: "downstairs",
				outcome: "ok",
				details: { type: "door", trigger: "app", lockNames: ["Front"] },
			});
		});
		const board = backend.withIdentity({ email: BOARD });

		const head = await board.query(api.doorLog.listSince, { since: null });
		expect(head.map((row) => row.operation)).toEqual([
			"unlock",
			"revoke",
			"grant",
		]);
		const older = await board.query(api.doorLog.listBefore, {
			before: 100,
			paginationOpts: { numItems: DOOR_LOG_PAGE_SIZE, cursor: null },
		});
		expect(older.page.map((row) => row.operation)).toEqual([
			"unlock",
			"revoke",
			"grant",
		]);
	});

	it("a door row with no person shows its own email as the email and the name", async () => {
		const { backend } = await seed();
		await backend.run(async (context) => {
			await logActivity(context, {
				kind: "door.unlock",
				system: true,
				email: "walkin@example.com",
				at: 3,
				label: "Front",
				slot: "downstairs",
				outcome: "ok",
				details: { type: "door", trigger: "app", lockNames: ["Front"] },
			});
		});

		const rows = await backend
			.withIdentity({ email: BOARD })
			.query(api.doorLog.listSince, { since: null });
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			email: "walkin@example.com",
			name: "walkin@example.com",
		});
		expect(rows[0]?.personId).toBeUndefined();
	});
});
