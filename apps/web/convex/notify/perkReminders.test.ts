import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { DAY_MS } from "../lib/constants.ts";
import type { PerkRequestStatus } from "../lib/perks.ts";
import schema from "../schema.ts";

import { summarizePendingRequests } from "./perkReminders.ts";

const modules = import.meta.glob("/convex/**/*.*s");

type Backend = ReturnType<typeof convexTest>;

// 00:30 in Zurich on 2026-11-02 (23:30 UTC the day before), so "today" there
// is 2026-11-02 while UTC still says 2026-11-01.
const NOW = Date.UTC(2026, 10, 1, 23, 30);

async function seedPerk(
	backend: Backend,
	title: string,
	validUntil?: string
): Promise<Id<"perks">> {
	return backend.run((context) =>
		context.db.insert("perks", {
			partner: "Example Cloud",
			title,
			terms: "Terms apply.",
			category: "cloud",
			createdAt: NOW,
			validUntil,
		})
	);
}

async function dispatches(backend: Backend) {
	const jobs = await backend.run((context) =>
		context.db.system.query("_scheduled_functions").collect()
	);
	return jobs.filter((job) => job.name === "notify/dispatch:run");
}

beforeEach(() => {
	// setTimeout keeps the queued dispatch from running; Date pins "today".
	vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
	vi.setSystemTime(NOW);
});
afterEach(() => {
	vi.useRealTimers();
});

describe("perk expiring-soon reminders", () => {
	it("tells the community about a perk whose last day is seven site days away", async () => {
		const backend = convexTest(schema, modules);
		const perkId = await seedPerk(backend, "Week left", "2026-11-09");

		await backend.mutation(internal.notify.perkReminders.expiringSoon, {});

		expect(await dispatches(backend)).toEqual([
			expect.objectContaining({
				args: [
					{
						kind: "perkExpiringSoon",
						payload: {
							perkId,
							perkTitle: "Week left",
							validUntil: "2026-11-09",
						},
					},
				],
			}),
		]);
	});

	it("skips perks ending six or eight days away, and perks with no end", async () => {
		const backend = convexTest(schema, modules);
		await seedPerk(backend, "Six days", "2026-11-08");
		await seedPerk(backend, "Eight days", "2026-11-10");
		await seedPerk(backend, "No end");

		await backend.mutation(internal.notify.perkReminders.expiringSoon, {});

		expect(await dispatches(backend)).toEqual([]);
	});

	it("ignores expired and far-off perks while telling the one that matches", async () => {
		const backend = convexTest(schema, modules);
		await seedPerk(backend, "Expired", "2026-10-01");
		await seedPerk(backend, "Far off", "2027-06-30");
		const perkId = await seedPerk(backend, "Week left", "2026-11-09");

		await backend.mutation(internal.notify.perkReminders.expiringSoon, {});

		const jobs = await dispatches(backend);
		expect(jobs).toHaveLength(1);
		expect(jobs[0]?.args).toEqual([
			{
				kind: "perkExpiringSoon",
				payload: {
					perkId,
					perkTitle: "Week left",
					validUntil: "2026-11-09",
				},
			},
		]);
	});

	// The reminder is a daily cron over live perks, not a job scheduled per
	// perk, so a deleted perk has nothing to cancel and is never reminded of.
	it("tells nobody about a perk deleted before its reminder day", async () => {
		const backend = convexTest(schema, modules);
		const perkId = await seedPerk(backend, "Week left", "2026-11-09");
		await backend.run((context) => context.db.delete(perkId));

		await backend.mutation(internal.notify.perkReminders.expiringSoon, {});

		expect(await dispatches(backend)).toEqual([]);
	});
});

async function seedPerson(
	backend: Backend,
	person: {
		email: string;
		tier: "member" | "board" | "admin" | "former";
		accessUntil?: number;
	}
): Promise<Id<"people">> {
	return backend.run((context) =>
		context.db.insert("people", {
			email: person.email,
			firstName: person.email.split("@")[0],
			lastName: "Example",
			tier: person.tier,
			stage: "active",
			stageSince: NOW,
			accessUntil: person.accessUntil,
		})
	);
}

async function seedPartnerPerk(
	backend: Backend,
	partner: string,
	contactId?: Id<"people">
): Promise<Id<"perks">> {
	return backend.run((context) =>
		context.db.insert("perks", {
			partner,
			title: `${partner} deal`,
			terms: "Terms apply.",
			category: "cloud",
			createdAt: NOW,
			contactId,
		})
	);
}

async function seedPerkRequest(
	backend: Backend,
	{
		perkId,
		personId,
		requestedAt,
		status = "requested",
	}: {
		perkId: Id<"perks">;
		personId: Id<"people">;
		requestedAt: number;
		status?: PerkRequestStatus;
	}
): Promise<Id<"perkRequests">> {
	return backend.run((context) =>
		context.db.insert("perkRequests", {
			perkId,
			personId,
			requestedAt,
			status,
			statusAt: requestedAt,
		})
	);
}

describe("weekly pending perk request reminders", () => {
	it("dispatches nothing when there are no requested perk requests", async () => {
		const backend = convexTest(schema, modules);
		const board = await seedPerson(backend, {
			email: "board@example.com",
			tier: "board",
		});
		const member = await seedPerson(backend, {
			email: "member@example.com",
			tier: "member",
		});
		const perkId = await seedPartnerPerk(backend, "Stripe", board);
		await seedPerkRequest(backend, {
			perkId,
			personId: member,
			requestedAt: NOW - DAY_MS,
			status: "contacted",
		});
		await seedPerkRequest(backend, {
			perkId,
			personId: member,
			requestedAt: NOW - 2 * DAY_MS,
			status: "granted",
		});
		await seedPerkRequest(backend, {
			perkId,
			personId: member,
			requestedAt: NOW - 3 * DAY_MS,
			status: "declined",
		});

		await backend.mutation(
			internal.notify.perkReminders.pendingSummary,
			{}
		);

		expect(await dispatches(backend)).toEqual([]);
	});

	it("notifies only the active contact with total, new/old split at 7 days, and requestId for a single request", async () => {
		const backend = convexTest(schema, modules);
		const contact = await seedPerson(backend, {
			email: "contact@example.com",
			tier: "board",
		});
		await seedPerson(backend, {
			email: "other-board@example.com",
			tier: "admin",
		});
		const member = await seedPerson(backend, {
			email: "member@example.com",
			tier: "member",
		});
		const perkId = await seedPartnerPerk(backend, "Stripe", contact);
		const requestId = await seedPerkRequest(backend, {
			perkId,
			personId: member,
			requestedAt: NOW - 7 * DAY_MS + 60_000,
		});

		await backend.mutation(
			internal.notify.perkReminders.pendingSummary,
			{}
		);

		expect(await dispatches(backend)).toEqual([
			expect.objectContaining({
				args: [
					{
						kind: "perkRequestsPending",
						payload: {
							recipientId: contact,
							total: 1,
							newCount: 1,
							oldCount: 0,
							partners: [{ partner: "Stripe", count: 1 }],
							extraPartners: 0,
							requestId,
						},
					},
				],
			}),
		]);
	});

	it("falls back to all active board/admin members when contact is missing or inactive, and combines per-person totals", async () => {
		const backend = convexTest(schema, modules);
		const board = await seedPerson(backend, {
			email: "board@example.com",
			tier: "board",
		});
		const admin = await seedPerson(backend, {
			email: "admin@example.com",
			tier: "admin",
		});
		const demoted = await seedPerson(backend, {
			email: "demoted@example.com",
			tier: "member",
		});
		const expiredBoard = await seedPerson(backend, {
			email: "expired@example.com",
			tier: "board",
			accessUntil: NOW - 1,
		});
		const member = await seedPerson(backend, {
			email: "member@example.com",
			tier: "member",
		});

		const ownedByBoard = await seedPartnerPerk(backend, "Stripe", board);
		const unowned = await seedPartnerPerk(backend, "Notion");
		const demotedOwned = await seedPartnerPerk(backend, "Figma", demoted);
		const expiredOwned = await seedPartnerPerk(
			backend,
			"Linear",
			expiredBoard
		);
		const erasedOwned = await seedPartnerPerk(backend, "Vercel", board);
		const erasedContact = await seedPerson(backend, {
			email: "gone@example.com",
			tier: "board",
		});
		const goneOwned = await seedPartnerPerk(backend, "Loom", erasedContact);
		await backend.run((context) => context.db.delete(erasedContact));

		// Board owns 2 on Stripe (1 new, 1 at exact 7-day boundary = older)
		await seedPerkRequest(backend, {
			perkId: ownedByBoard,
			personId: member,
			requestedAt: NOW - DAY_MS,
		});
		await seedPerkRequest(backend, {
			perkId: ownedByBoard,
			personId: member,
			requestedAt: NOW - 7 * DAY_MS,
		});
		// Fallback perks shared by board + admin (1 each, >3 distinct partners for board)
		await seedPerkRequest(backend, {
			perkId: unowned,
			personId: member,
			requestedAt: NOW - 10 * DAY_MS,
		});
		await seedPerkRequest(backend, {
			perkId: demotedOwned,
			personId: member,
			requestedAt: NOW - 2 * DAY_MS,
		});
		await seedPerkRequest(backend, {
			perkId: expiredOwned,
			personId: member,
			requestedAt: NOW - 12 * DAY_MS,
		});
		await seedPerkRequest(backend, {
			perkId: goneOwned,
			personId: member,
			requestedAt: NOW - 3 * DAY_MS,
		});
		// Non-requested row on ownedByBoard is ignored
		await seedPerkRequest(backend, {
			perkId: erasedOwned,
			personId: member,
			requestedAt: NOW - DAY_MS,
			status: "contacted",
		});

		await backend.mutation(
			internal.notify.perkReminders.pendingSummary,
			{}
		);

		const jobs = await dispatches(backend);
		expect(jobs).toHaveLength(2);
		const byRecipient = new Map(
			jobs.map((job) => {
				const payload = (
					job.args[0] as {
						payload: {
							recipientId: Id<"people">;
						};
					}
				).payload;
				return [payload.recipientId, payload];
			})
		);

		expect(byRecipient.get(board)).toEqual({
			recipientId: board,
			total: 6,
			newCount: 3,
			oldCount: 3,
			partners: [
				{ partner: "Stripe", count: 2 },
				{ partner: "Figma", count: 1 },
				{ partner: "Linear", count: 1 },
			],
			extraPartners: 2,
		});
		expect(byRecipient.get(admin)).toEqual({
			recipientId: admin,
			total: 4,
			newCount: 2,
			oldCount: 2,
			partners: [
				{ partner: "Figma", count: 1 },
				{ partner: "Linear", count: 1 },
				{ partner: "Loom", count: 1 },
			],
			extraPartners: 1,
		});
	});

	it("skips requests whose perk or requester no longer exists", async () => {
		const backend = convexTest(schema, modules);
		const board = await seedPerson(backend, {
			email: "board@example.com",
			tier: "board",
		});
		const requesterA = await seedPerson(backend, {
			email: "a@example.com",
			tier: "member",
		});
		const requesterB = await seedPerson(backend, {
			email: "b@example.com",
			tier: "member",
		});
		const deletedPerk = await seedPartnerPerk(
			backend,
			"DeletedPerk",
			board
		);
		const livePerk = await seedPartnerPerk(backend, "LivePerk", board);

		await seedPerkRequest(backend, {
			perkId: deletedPerk,
			personId: requesterA,
			requestedAt: NOW - DAY_MS,
		});
		await seedPerkRequest(backend, {
			perkId: livePerk,
			personId: requesterB,
			requestedAt: NOW - DAY_MS,
		});
		await backend.run(async (context) => {
			await context.db.delete(deletedPerk);
			await context.db.delete(requesterB);
		});

		await backend.mutation(
			internal.notify.perkReminders.pendingSummary,
			{}
		);

		expect(await dispatches(backend)).toEqual([]);
	});

	it("splits new vs older requests at the exact 7-day millisecond boundary", () => {
		const recipientId = "board1" as Id<"people">;
		const summaries = summarizePendingRequests(
			[
				{
					requestId: "r1" as Id<"perkRequests">,
					partner: "Stripe",
					requestedAt: NOW - 7 * DAY_MS + 1,
					recipientIds: [recipientId],
				},
				{
					requestId: "r2" as Id<"perkRequests">,
					partner: "Stripe",
					requestedAt: NOW - 7 * DAY_MS,
					recipientIds: [recipientId],
				},
			],
			NOW
		);
		expect(summaries).toEqual([
			{
				recipientId,
				total: 2,
				newCount: 1,
				oldCount: 1,
				partners: [{ partner: "Stripe", count: 2 }],
				extraPartners: 0,
			},
		]);
	});
});
