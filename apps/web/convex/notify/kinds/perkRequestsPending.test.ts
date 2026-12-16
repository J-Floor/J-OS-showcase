import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import schema from "../../schema.ts";
import { KINDS, type PayloadOf } from "../registry.ts";
import type { Recipient } from "../types.ts";

const modules = import.meta.glob("/convex/**/*.*s");
const DAY = 86_400_000;
const SITE = "https://app.example.com";

type Backend = ReturnType<typeof convexTest>;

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
			stageSince: Date.now(),
			accessUntil: person.accessUntil,
		})
	);
}

async function seedRequest(
	backend: Backend,
	personId: Id<"people">
): Promise<Id<"perkRequests">> {
	return backend.run(async (context) => {
		const perkId = await context.db.insert("perks", {
			partner: "Stripe",
			title: "Cloud credits",
			terms: "Terms apply.",
			category: "other",
			createdAt: Date.now(),
		});
		return context.db.insert("perkRequests", {
			perkId,
			personId,
			requestedAt: 1,
			status: "requested",
			statusAt: 1,
		});
	});
}

function recipient(personId: Id<"people">, firstName = "Anna"): Recipient {
	return {
		personId,
		email: `${firstName}@example.com`,
		firstName,
		tier: "board",
		prefs: undefined,
	};
}

beforeEach(() => {
	vi.stubEnv("SITE_URL", SITE);
});
afterEach(() => {
	vi.unstubAllEnvs();
});

describe("perkRequestsPending audience", () => {
	it("reaches the recipient while entitled and skips former or expired people", async () => {
		const backend = convexTest(schema, modules);
		const board = await seedPerson(backend, {
			email: "board@example.com",
			tier: "board",
		});
		const former = await seedPerson(backend, {
			email: "former@example.com",
			tier: "former",
		});
		const expired = await seedPerson(backend, {
			email: "expired@example.com",
			tier: "board",
			accessUntil: Date.now() - DAY,
		});

		const base = {
			total: 1,
			newCount: 1,
			oldCount: 0,
			partners: [{ partner: "Stripe", count: 1 }],
			extraPartners: 0,
		};

		expect(
			await backend.run((context) =>
				KINDS.perkRequestsPending.audience(context, {
					...base,
					recipientId: board,
				})
			)
		).toEqual([board]);
		expect(
			await backend.run((context) =>
				KINDS.perkRequestsPending.audience(context, {
					...base,
					recipientId: former,
				})
			)
		).toEqual([]);
		expect(
			await backend.run((context) =>
				KINDS.perkRequestsPending.audience(context, {
					...base,
					recipientId: expired,
				})
			)
		).toEqual([]);
	});
});

describe("perkRequestsPending messages", () => {
	it("formats a single request with a direct request link and multiple requests with the Requests tab", () => {
		const personId = "board1" as Id<"people">;
		const requestId = "request1" as Id<"perkRequests">;

		const single: PayloadOf<"perkRequestsPending"> = {
			recipientId: personId,
			total: 1,
			newCount: 1,
			oldCount: 0,
			partners: [{ partner: "Stripe", count: 1 }],
			extraPartners: 0,
			requestId,
		};
		expect(
			KINDS.perkRequestsPending.push(single, recipient(personId))
		).toEqual({
			title: "1 pending perk request",
			body: "1 new, 0 older · Stripe (1)",
			url: `${SITE}/perks?tab=requests&request=${requestId}`,
			tag: `perk-requests-pending-${personId}`,
		});

		const multi: PayloadOf<"perkRequestsPending"> = {
			recipientId: personId,
			total: 6,
			newCount: 4,
			oldCount: 2,
			partners: [
				{ partner: "Stripe", count: 2 },
				{ partner: "Notion", count: 2 },
				{ partner: "Figma", count: 1 },
			],
			extraPartners: 1,
		};
		expect(
			KINDS.perkRequestsPending.push(multi, recipient(personId))
		).toEqual({
			title: "6 pending perk requests",
			body: "4 new, 2 older · Stripe (2), Notion (2), Figma (1), +1 more",
			url: `${SITE}/perks?tab=requests`,
			tag: `perk-requests-pending-${personId}`,
		});
	});
});

describe("perkRequestsPending dispatch", () => {
	it("skips history and delivery when a single-request summary's request was deleted before dispatch", async () => {
		const backend = convexTest(schema, modules);
		const board = await seedPerson(backend, {
			email: "board@example.com",
			tier: "board",
		});
		const requester = await seedPerson(backend, {
			email: "member@example.com",
			tier: "member",
		});
		const requestId = await seedRequest(backend, requester);
		await backend.run((context) => context.db.delete(requestId));

		await backend.action(internal.notify.dispatch.run, {
			kind: "perkRequestsPending",
			payload: {
				recipientId: board,
				total: 1,
				newCount: 1,
				oldCount: 0,
				partners: [{ partner: "Stripe", count: 1 }],
				extraPartners: 0,
				requestId,
			},
		});

		const history = await backend.run((context) =>
			context.db.query("notifications").collect()
		);
		expect(history).toEqual([]);
	});
});
