import { invariant } from "@j-os/result";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import type { PerkRequestStatus } from "./lib/perks.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

function createTester() {
	return convexTest(schema, modules);
}
type Tester = ReturnType<typeof createTester>;

function byTitle(first: string, second: string): number {
	return first.localeCompare(second);
}

async function seed(backend: Tester) {
	await backend.run(async (context) => {
		for (const [email, tier] of [
			["boss@example.com", "board"],
			["max@example.com", "member"],
		] as const)
			await context.db.insert("people", {
				email,
				firstName: "F",
				lastName: "L",
				tier,
				stage: "active",
				stageSince: Date.now(),
			});
		for (const [title, validUntil] of [
			["Current", "2999-12-31"],
			["Expired", "2000-01-01"],
			["Open-ended", undefined],
			["Requested", "2000-01-01"],
			["Granted", "2000-01-01"],
			["Contacted", "2000-01-01"],
		] as const)
			await context.db.insert("perks", {
				partner: "Acme",
				title,
				terms: "Terms",
				category: "other",
				...(validUntil !== undefined && { validUntil }),
				createdAt: Date.now(),
			});
	});
}

/** The member makes one request per `[perk title, status]` pair. Both the
 *  member and each named perk must exist, or the seed is wrong. */
async function seedRequests(
	backend: Tester,
	requests: [string, PerkRequestStatus][]
) {
	await backend.run(async (context) => {
		const member = await context.db
			.query("people")
			.withIndex("by_email", (range) =>
				range.eq("email", "max@example.com")
			)
			.unique();
		invariant(member, "seed: member max@example.com is missing");
		const perks = await context.db.query("perks").collect();
		for (const [title, status] of requests) {
			const perk = perks.find((candidate) => candidate.title === title);
			invariant(perk, `seed: perk "${title}" is missing`);
			await context.db.insert("perkRequests", {
				perkId: perk._id,
				personId: member._id,
				requestedAt: 1,
				status,
				statusAt: 1,
			});
		}
	});
}

describe("listPerks", () => {
	it("hides expired perks from a member", async () => {
		const backend = createTester();
		await seed(backend);
		const rows = await backend
			.withIdentity({ email: "max@example.com" })
			.query(api.perks.listPerks, {});
		expect(rows.map((row) => row.title).sort(byTitle)).toEqual([
			"Current",
			"Open-ended",
		]);
	});

	it("keeps an expired perk for a member with an open request on it", async () => {
		const backend = createTester();
		await seed(backend);
		// One request still open, one already answered.
		await seedRequests(backend, [
			["Requested", "requested"],
			["Granted", "granted"],
		]);
		const rows = await backend
			.withIdentity({ email: "max@example.com" })
			.query(api.perks.listPerks, {});
		expect(rows.map((row) => row.title).sort(byTitle)).toEqual([
			"Current",
			"Open-ended",
			"Requested",
		]);
	});

	it("keeps an expired perk for a member whose request the board is contacting about", async () => {
		const backend = createTester();
		await seed(backend);
		await seedRequests(backend, [["Contacted", "contacted"]]);
		const rows = await backend
			.withIdentity({ email: "max@example.com" })
			.query(api.perks.listPerks, {});
		expect(rows.map((row) => row.title).sort(byTitle)).toEqual([
			"Contacted",
			"Current",
			"Open-ended",
		]);
	});

	it("keeps expired perks for the board", async () => {
		const backend = createTester();
		await seed(backend);
		const rows = await backend
			.withIdentity({ email: "boss@example.com" })
			.query(api.perks.listPerks, {});
		expect(rows.map((row) => row.title).sort(byTitle)).toEqual([
			"Contacted",
			"Current",
			"Expired",
			"Granted",
			"Open-ended",
			"Requested",
		]);
	});
});
