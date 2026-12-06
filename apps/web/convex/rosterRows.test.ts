import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");
const DAY = 86_400_000;

describe("roster rows", () => {
	it("carry names, actions and the group from the backend", async () => {
		const backend = convexTest(schema, modules);
		const { authorId } = await backend.run(async (context) => {
			await context.db.insert("people", {
				email: "boss@example.com",
				firstName: "Boss",
				lastName: "Example",
				tier: "board",
				stage: "active",
				stageSince: Date.now(),
			});
			const hostId = await context.db.insert("people", {
				email: "ada@example.com",
				firstName: "Ada",
				lastName: "Admin",
				tier: "admin",
				stage: "active",
				stageSince: Date.now(),
			});
			// A note author who has since left the board keeps their name.
			const formerAuthor = await context.db.insert("people", {
				email: "old@example.com",
				firstName: "Olga",
				lastName: "Former",
				tier: "former",
				stage: "active",
				formerReason: "left",
				stageSince: Date.now(),
			});
			await context.db.insert("people", {
				email: "gus@example.com",
				firstName: "Gus",
				lastName: "Guest",
				tier: "guest",
				stage: "expired",
				accessUntil: Date.now() - DAY,
				stageSince: Date.now(),
				hostedById: hostId,
				board: {
					noteLog: [{ authorId: formerAuthor, text: "Hi", at: 1 }],
				},
			});
			return { authorId: formerAuthor };
		});
		const rows = await backend
			.withIdentity({ email: "boss@example.com" })
			.query(api.people.listGuests, {});
		const gus = rows.find((row) => row.firstName === "Gus");
		expect(gus?.hostName).toBe("Ada Admin");
		expect(gus?.noteAuthorNames).toEqual({ [authorId]: "Olga Former" });
		expect(gus?.group).toBe("expired");
		expect(gus?.actions.kickOut).toEqual({ allowed: true });
		expect(gus?.actions.upgradeToMember).toEqual({ allowed: true });
		expect(gus?.canSetHost).toBe(true);
	});

	it("does not let the board set a host on a former guest", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			await context.db.insert("people", {
				email: "boss@example.com",
				firstName: "Boss",
				lastName: "Example",
				tier: "board",
				stage: "active",
				stageSince: Date.now(),
			});
			await context.db.insert("people", {
				email: "fay@example.com",
				firstName: "Fay",
				lastName: "Former",
				tier: "former",
				formerOf: "guest",
				formerReason: "left",
				stage: "active",
				stageSince: Date.now(),
			});
		});
		const rows = await backend
			.withIdentity({ email: "boss@example.com" })
			.query(api.people.listGuests, {});
		const fay = rows.find((row) => row.firstName === "Fay");
		expect(fay?.canSetHost).toBe(false);
	});

	it("names the legacy host text where no host id resolves to a person", async () => {
		const backend = convexTest(schema, modules);
		await backend.run(async (context) => {
			await context.db.insert("people", {
				email: "boss@example.com",
				firstName: "Boss",
				lastName: "Example",
				tier: "board",
				stage: "active",
				stageSince: Date.now(),
			});
			await context.db.insert("people", {
				email: "imp@example.com",
				firstName: "Imp",
				lastName: "Orted",
				tier: "guest",
				stage: "active",
				stageSince: Date.now(),
				hostedBy: "Legacy Name",
			});
		});
		const rows = await backend
			.withIdentity({ email: "boss@example.com" })
			.query(api.people.listGuests, {});
		const imported = rows.find((row) => row.firstName === "Imp");
		expect(imported?.hostName).toBe("Legacy Name");
	});
});
