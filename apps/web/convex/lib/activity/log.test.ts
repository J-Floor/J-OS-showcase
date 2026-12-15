import { convexTest } from "convex-test";
import { describe, expect, expectTypeOf, it } from "vitest";

import { withAuthComponents } from "../../../test-stubs/authComponents.ts";
import { components } from "../../_generated/api";
import schema from "../../schema.ts";
import { CLI_USER_AGENT_PREFIX } from "../cliSpec.ts";

import {
	type DetailsKeyCheck,
	type EntityKey,
	entityKey,
	subjectOf,
} from "./entry.ts";
import { logActivity } from "./log.ts";

const modules = import.meta.glob("../../**/*.*s");

describe("logActivity", () => {
	it("writes module, actor and subjects from the entry", async () => {
		const backend = convexTest(schema, modules);
		const row = await backend.run(async (context) => {
			const actorId = await context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Example",
				tier: "board",
				stage: "active",
				stageSince: 0,
			});
			const id = await logActivity(context, {
				kind: "perk.created",
				actorId,
				entity: entityKey("perks", "p1"),
				label: "Cloud credits",
				details: { type: "none" },
			});
			return context.db.get(id);
		});
		expect(row).toMatchObject({
			kind: "perk.created",
			module: "perks",
			actor: "person",
			entity: "perks:p1",
			label: "Cloud credits",
		});
	});

	it("marks a system entry as system with no actor", async () => {
		const backend = convexTest(schema, modules);
		const row = await backend.run(async (context) => {
			const id = await logActivity(context, {
				kind: "system.retention",
				system: true,
				label: "Door log",
				details: { type: "count", count: 3 },
			});
			return context.db.get(id);
		});
		expect(row).toMatchObject({ actor: "system", module: "system" });
		expect(row?.actorId).toBeUndefined();
	});

	it("marks a migrated entry with no actor as unknown", async () => {
		const backend = convexTest(schema, modules);
		const row = await backend.run(async (context) => {
			const id = await logActivity(context, {
				kind: "perk.created",
				migrated: true,
				at: 1000,
				details: { type: "none" },
			});
			return context.db.get(id);
		});
		expect(row).toMatchObject({ actor: "unknown", module: "perks" });
		expect(row?.actorId).toBeUndefined();
	});

	it("keeps an explicit at for a migrated row", async () => {
		const backend = convexTest(schema, modules);
		const row = await backend.run(async (context) => {
			const id = await logActivity(context, {
				kind: "perk.created",
				migrated: true,
				at: 1234,
				details: { type: "none" },
			});
			return context.db.get(id);
		});
		expect(row?.at).toBe(1234);
	});

	it("refuses an entry that names no actor, system or migrated flag", () => {
		// @ts-expect-error an entry must carry actorId, system: true, or migrated: true
		const none: Parameters<typeof logActivity>[1] = {
			kind: "perk.created",
			details: { type: "none" },
		};
		expect(none.kind).toBe("perk.created");
	});

	it("refuses a details shape the kind does not carry", () => {
		const actorId = "people|placeholder" as never;
		const mismatch: Parameters<typeof logActivity>[1] = {
			kind: "perk.created",
			actorId,
			// @ts-expect-error perk.created carries no fieldEdit details
			details: { type: "fieldEdit", field: "title" },
		};
		expect(mismatch.kind).toBe("perk.created");
	});

	it("refuses a raw string where an entity key is expected", () => {
		// @ts-expect-error a raw string is not an EntityKey; only entityKey() makes one
		const raw: EntityKey = "perks:p1";
		expect(entityKey("perks", "p1")).toBe(raw);
	});

	it("refuses a people entity key at compile time", () => {
		// @ts-expect-error people is not an EntityTable
		entityKey("people", "x");
		expect(entityKey("perks", "x")).toBe("perks:x");
	});

	it("keeps the compile-time details key check exact", () => {
		// Compile-time: every kind has exactly one details entry, and no extra keys.
		expectTypeOf<DetailsKeyCheck>().toEqualTypeOf<true>();
	});
});

describe("subjectOf", () => {
	it("splits a table key into table and id", () => {
		expect(subjectOf("perks:p1")).toEqual({ table: "perks", id: "p1" });
	});

	it("returns null for a people key", () => {
		expect(subjectOf("people:x")).toBeNull();
	});

	it("returns null for a prefix that is not a table", () => {
		expect(subjectOf("nope:x")).toBeNull();
	});

	it("returns null for a key with no table", () => {
		expect(subjectOf(":x")).toBeNull();
		expect(subjectOf("perks")).toBeNull();
	});
});

describe("logActivity under a CLI identity", () => {
	const T0 = Date.UTC(2026, 11, 12, 9, 0, 0);

	/** A live auth session for `userId`, minted for a CLI on `hostname`. */
	async function cliSession(
		backend: ReturnType<typeof convexTest>,
		userId: string,
		hostname: string
	): Promise<string> {
		const session = (await backend.mutation(
			components.betterAuth.adapter.create,
			{
				input: {
					model: "session",
					data: {
						userId,
						token: `token-${userId}`,
						expiresAt: T0 + 86_400_000,
						createdAt: T0,
						updatedAt: T0,
						userAgent: CLI_USER_AGENT_PREFIX + hostname,
					},
				},
			}
		)) as { _id: string };
		return session._id;
	}

	it("stores via, the session id and its hostname on a CLI write", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const sessionId = await cliSession(backend, "user-1", "laptop");
		const row = await backend
			.withIdentity({ subject: "user-1", client: "cli", sessionId })
			.run(async (context) => {
				const id = await logActivity(context, {
					kind: "perk.created",
					actorId: await context.db.insert("people", {
						email: "ada@example.com",
						firstName: "Ada",
						lastName: "Example",
						tier: "board",
						stage: "active",
						stageSince: 0,
					}),
					label: "Cloud credits",
					details: { type: "none" },
				});
				return context.db.get(id);
			});
		expect(row).toMatchObject({
			via: "cli",
			sessionId,
			cliHostname: "laptop",
		});
	});

	it("leaves via, sessionId and cliHostname off a web write", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		const row = await backend
			.withIdentity({ subject: "user-1", client: "web" })
			.run(async (context) => {
				const id = await logActivity(context, {
					kind: "system.retention",
					system: true,
					label: "Door log",
					details: { type: "count", count: 1 },
				});
				return context.db.get(id);
			});
		expect(row).not.toHaveProperty("via");
		expect(row).not.toHaveProperty("sessionId");
		expect(row).not.toHaveProperty("cliHostname");
	});
});

describe("logActivity search text", () => {
	it("writes the kind's words, the label, and the person's and actor's names", async () => {
		const backend = convexTest(schema, modules);
		const row = await backend.run(async (context) => {
			const personId = await context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Example",
				tier: "member",
				stage: "active",
				stageSince: 0,
			});
			const actorId = await context.db.insert("people", {
				email: "grace@example.com",
				firstName: "Grace",
				lastName: "Sample",
				tier: "board",
				stage: "active",
				stageSince: 0,
			});
			const id = await logActivity(context, {
				kind: "door.unlock",
				personId,
				actorId,
				label: "Front Door",
				details: {
					type: "door",
					trigger: "cron",
					lockNames: ["Front Door"],
				},
			});
			return context.db.get(id);
		});
		expect(row?.searchText).toBe(
			"door unlock unlocked front ada example grace sample oor or nlock lock ock ck nlocked locked ocked cked ked ed ront ont nt da xample ample mple ple le race ace ce"
		);
	});

	it("writes no actor name for a system entry", async () => {
		const backend = convexTest(schema, modules);
		const row = await backend.run(async (context) => {
			const id = await logActivity(context, {
				kind: "system.retention",
				system: true,
				label: "Door log",
				details: { type: "count", count: 3 },
			});
			return context.db.get(id);
		});
		expect(row?.searchText).toBe(
			"cleaned up old entries door log leaned eaned aned ned ed ld ntries tries ries ies es oor or og"
		);
	});
});

describe("logActivity page", () => {
	it("writes the page of the entry's module", async () => {
		const backend = convexTest(schema, modules);
		const row = await backend.run(async (context) => {
			const id = await logActivity(context, {
				kind: "door.unlock",
				system: true,
				details: {
					type: "door",
					trigger: "cron",
					lockNames: ["Front Door"],
				},
			});
			return context.db.get(id);
		});
		expect(row).toMatchObject({ module: "door", page: "space" });
	});
});
