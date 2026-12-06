import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");
const DAY = 86_400_000;

type Backend = ReturnType<typeof convexTest>;

async function insertPerson(
	backend: Backend,
	fields: Partial<Doc<"people">> & Pick<Doc<"people">, "email" | "tier">
): Promise<Id<"people">> {
	return backend.run((context) =>
		context.db.insert("people", {
			firstName: fields.email.split("@")[0] ?? "x",
			lastName: "Example",
			stage: "active",
			stageSince: Date.now(),
			...fields,
		})
	);
}

async function seed(backend: Backend) {
	await insertPerson(backend, { email: "boss@example.com", tier: "board" });
	const adminId = await insertPerson(backend, {
		email: "ada@example.com",
		tier: "admin",
	});
	const guestId = await insertPerson(backend, {
		email: "gus@example.com",
		tier: "guest",
		accessUntil: Date.now() + 30 * DAY,
	});
	return {
		asBoard: backend.withIdentity({ email: "boss@example.com" }),
		adminId,
		guestId,
	};
}

describe("people.setHost", () => {
	it("accepts an admin as host", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard, adminId, guestId } = await seed(backend);
		await asBoard.mutation(api.people.setHost, {
			id: guestId,
			hostedById: adminId,
		});
		const guest = await backend.run((context) => context.db.get(guestId));
		expect(guest?.hostedById).toBe(adminId);
	});

	it.each([
		{ tier: "member" as const, stage: "active" as const },
		{ tier: "core" as const, stage: "active" as const },
		{ tier: "staff" as const, stage: "active" as const },
		{ tier: "former" as const, stage: "active" as const },
		{ tier: "guest" as const, stage: "active" as const },
	])("rejects a $tier host", async ({ tier, stage }) => {
		const backend = convexTest(schema, modules);
		const { asBoard, guestId } = await seed(backend);
		const hostId = await insertPerson(backend, {
			email: `${tier}@example.com`,
			tier,
			stage,
		});
		await expect(
			asBoard.mutation(api.people.setHost, {
				id: guestId,
				hostedById: hostId,
			})
		).rejects.toThrow(/HostNotEligible/);
		const guest = await backend.run((context) => context.db.get(guestId));
		expect(guest?.hostedById).toBeUndefined();
	});

	it("rejects an admin whose access has ended", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard, guestId } = await seed(backend);
		const pastAdmin = await insertPerson(backend, {
			email: "old@example.com",
			tier: "admin",
			accessUntil: Date.now() - DAY,
		});
		await expect(
			asBoard.mutation(api.people.setHost, {
				id: guestId,
				hostedById: pastAdmin,
			})
		).rejects.toThrow(/HostNotEligible/);
	});

	it("clears a host on someone who is not a guest", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard, adminId } = await seed(backend);
		const memberId = await insertPerson(backend, {
			email: "max@example.com",
			tier: "member",
			hostedById: adminId,
		});
		await asBoard.mutation(api.people.setHost, {
			id: memberId,
			hostedById: null,
		});
		const member = await backend.run((context) => context.db.get(memberId));
		expect(member?.hostedById).toBeUndefined();
	});

	it("clears a host", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard, adminId, guestId } = await seed(backend);
		await asBoard.mutation(api.people.setHost, {
			id: guestId,
			hostedById: adminId,
		});
		await asBoard.mutation(api.people.setHost, {
			id: guestId,
			hostedById: null,
		});
		const guest = await backend.run((context) => context.db.get(guestId));
		expect(guest?.hostedById).toBeUndefined();
	});

	it("rejects a host on someone who is not a guest", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard, adminId } = await seed(backend);
		const memberId = await insertPerson(backend, {
			email: "max@example.com",
			tier: "member",
		});
		await expect(
			asBoard.mutation(api.people.setHost, {
				id: memberId,
				hostedById: adminId,
			})
		).rejects.toThrow(/NotAGuest/);
	});
});

describe("people.listHosts", () => {
	it("lists board members and admins with access, nobody else", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard } = await seed(backend);
		await insertPerson(backend, {
			email: "max@example.com",
			tier: "member",
		});
		await insertPerson(backend, {
			email: "old@example.com",
			tier: "admin",
			accessUntil: Date.now() - DAY,
		});
		const hosts = await asBoard.query(api.people.listHosts, {});
		expect(
			hosts
				.map((host) => host.firstName)
				.sort((first, second) => first.localeCompare(second))
		).toEqual(["ada", "boss"]);
	});
});

async function prospect(backend: Backend) {
	return insertPerson(backend, {
		email: "pat@example.com",
		tier: "prospect",
		stage: "verified",
		verifiedAt: Date.now(),
	});
}

describe("guest approval and expiry on public paths", () => {
	it("approves a guest with an admin host", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard, adminId } = await seed(backend);
		const id = await prospect(backend);
		await asBoard.mutation(api.applications.decide, {
			personId: id,
			decision: {
				kind: "guest",
				until: Date.now() + 30 * DAY,
				hostedById: adminId,
			},
		});
		const person = await backend.run((context) => context.db.get(id));
		expect(person?.hostedById).toBe(adminId);
	});

	it("rejects a guest approval naming a member as host", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard } = await seed(backend);
		const memberId = await insertPerson(backend, {
			email: "max@example.com",
			tier: "member",
		});
		const id = await prospect(backend);
		await expect(
			asBoard.mutation(api.applications.decide, {
				personId: id,
				decision: { kind: "guest", hostedById: memberId },
			})
		).rejects.toThrow(/HostNotEligible/);
		const person = await backend.run((context) => context.db.get(id));
		expect(person?.tier).toBe("prospect");
	});

	it("rejects a guest approval that ends in the past", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard } = await seed(backend);
		const id = await prospect(backend);
		await expect(
			asBoard.mutation(api.applications.decide, {
				personId: id,
				decision: { kind: "guest", until: Date.now() - DAY },
			})
		).rejects.toThrow(/ExpiryInPast/);
	});

	it("rejects a guest approval through the lifecycle naming a member as host", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard } = await seed(backend);
		const memberId = await insertPerson(backend, {
			email: "max@example.com",
			tier: "member",
		});
		const id = await prospect(backend);
		await expect(
			asBoard.mutation(api.lifecycle.transition, {
				personId: id,
				event: { type: "APPROVE_GUEST", hostedById: memberId },
			})
		).rejects.toThrow(/HostNotEligible/);
		const person = await backend.run((context) => context.db.get(id));
		expect(person?.tier).toBe("prospect");
	});

	it("refuses an approval that ends at the current instant", async () => {
		const now = Date.UTC(2026, 10, 10, 12);
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(now);
		try {
			const backend = convexTest(schema, modules);
			const { asBoard } = await seed(backend);
			const id = await prospect(backend);
			await expect(
				asBoard.mutation(api.applications.decide, {
					personId: id,
					decision: { kind: "guest", until: now },
				})
			).rejects.toThrow(/ExpiryInPast/);
		} finally {
			vi.useRealTimers();
		}
	});

	it("still approves an open-ended guest", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard } = await seed(backend);
		const id = await prospect(backend);
		await asBoard.mutation(api.applications.decide, {
			personId: id,
			decision: { kind: "guest" },
		});
		const person = await backend.run((context) => context.db.get(id));
		expect(person?.tier).toBe("guest");
	});

	it("rejects a past expiry through transition and setGuestAccess", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard, guestId } = await seed(backend);
		const past = Date.now() - DAY;
		await expect(
			asBoard.mutation(api.lifecycle.transition, {
				personId: guestId,
				event: { type: "EXTEND_WINDOW", until: past },
			})
		).rejects.toThrow(/ExpiryInPast/);
		await expect(
			asBoard.mutation(api.people.setGuestAccess, {
				id: guestId,
				expiresAt: past,
			})
		).rejects.toThrow(/ExpiryInPast/);
		const id = await prospect(backend);
		await expect(
			asBoard.mutation(api.lifecycle.transition, {
				personId: id,
				event: { type: "APPROVE_GUEST", until: past },
			})
		).rejects.toThrow(/ExpiryInPast/);
	});
});
