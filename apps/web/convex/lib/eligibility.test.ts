import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import type { Doc } from "../_generated/dataModel";
import schema from "../schema.ts";

import { canHaveHost, canHost, isActiveBoardLevel } from "./derive.ts";
import { messageFor } from "./errors/index.ts";
import { checkPersonReference } from "./peopleRefs.ts";
import { isMembershipTier, MEMBERSHIP_TIERS } from "./roles.ts";

const modules = import.meta.glob("../**/*.*s");
const NOW = Date.UTC(2026, 11, 6);
const DAY = 86_400_000;

function person(
	tier: Doc<"people">["tier"],
	stage: Doc<"people">["stage"],
	accessUntil?: number
) {
	return {
		tier,
		stage,
		stageSince: 0,
		...(accessUntil !== undefined && { accessUntil }),
	};
}

describe("canHost", () => {
	it("accepts board and admin with access now", () => {
		expect(canHost(person("board", "active"), NOW)).toBe(true);
		expect(canHost(person("admin", "active"), NOW)).toBe(true);
	});

	it("rejects every other tier", () => {
		for (const tier of [
			"member",
			"core",
			"staff",
			"guest",
			"former",
			"prospect",
		] as const)
			expect(canHost(person(tier, "active"), NOW)).toBe(false);
	});

	it("rejects board level whose access window has closed", () => {
		expect(canHost(person("admin", "active", NOW - DAY), NOW)).toBe(false);
	});

	it("rejects board level whose stage is not live", () => {
		expect(canHost(person("board", "expired", NOW + DAY), NOW)).toBe(false);
	});

	it("is the active board-level rule", () => {
		expect(isActiveBoardLevel(person("board", "active"), NOW)).toBe(true);
		expect(isActiveBoardLevel(person("core", "active"), NOW)).toBe(false);
	});
});

describe("canHaveHost", () => {
	it("is true for a guest only", () => {
		expect(canHaveHost({ tier: "guest" })).toBe(true);
		for (const tier of ["former", "member", "board", "prospect"] as const)
			expect(canHaveHost({ tier })).toBe(false);
	});
});

describe("isMembershipTier", () => {
	it("is member, core, board and admin", () => {
		expect(MEMBERSHIP_TIERS).toEqual(["member", "core", "board", "admin"]);
		for (const tier of MEMBERSHIP_TIERS)
			expect(isMembershipTier(tier)).toBe(true);
		for (const tier of ["guest", "staff", "former", "prospect", undefined])
			expect(isMembershipTier(tier)).toBe(false);
	});
});

describe("checkPersonReference", () => {
	const NOW = Date.UTC(2026, 10, 10, 12);

	it("returns the person when eligible and the error otherwise", async () => {
		const backend = convexTest(schema, modules);
		const [adminId, memberId] = await backend.run(async (context) => [
			await context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Admin",
				tier: "admin",
				stage: "active",
				stageSince: 0,
			}),
			await context.db.insert("people", {
				email: "max@example.com",
				firstName: "Max",
				lastName: "Member",
				tier: "member",
				stage: "active",
				stageSince: 0,
			}),
		]);
		const outcomes = await backend.run(async (context) => {
			const admin = await checkPersonReference(
				context,
				adminId,
				{ now: NOW, isEligible: canHost },
				{
					type: "HostNotEligible",
				} as const
			);
			const member = await checkPersonReference(
				context,
				memberId,
				{ now: NOW, isEligible: canHost },
				{
					type: "HostNotEligible",
				} as const
			);
			return {
				admin: admin.isOk() ? admin.value._id : null,
				member: member.isErr() ? member.error.type : null,
			};
		});
		expect(outcomes).toEqual({ admin: adminId, member: "HostNotEligible" });
	});

	it("rejects an id whose person is gone", async () => {
		const backend = convexTest(schema, modules);
		const goneId = await backend.run(async (context) => {
			const id = await context.db.insert("people", {
				email: "gone@example.com",
				firstName: "Gone",
				lastName: "Person",
				tier: "board",
				stage: "active",
				stageSince: 0,
			});
			await context.db.delete(id);
			return id;
		});
		const isRefused = await backend.run(async (context) => {
			const result = await checkPersonReference(
				context,
				goneId,
				{ now: NOW, isEligible: canHost },
				{
					type: "HostNotEligible",
				} as const
			);
			return result.isErr();
		});
		expect(isRefused).toBe(true);
	});
});

describe("new error messages", () => {
	it("has a message for each new refusal", () => {
		for (const type of [
			"HostNotEligible",
			"NotAGuest",
			"ExpiryInPast",
			"BatchTooLarge",
			"BatchDuplicateIds",
			"AssigneeNotEligible",
			"LeaderNotEligible",
			"TaskNotFound",
		] as const)
			expect(messageFor({ type })).toMatch(/\S/);
	});
});
