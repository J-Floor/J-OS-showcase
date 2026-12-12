import { convexTest, type TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";

import { someoneIn } from "../test-stubs/someoneIn.ts";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { TRIAGE_BATCH_MAX } from "./lib/constants.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

type Backend = TestConvex<typeof schema>;

async function insert(
	backend: Backend,
	email: string,
	fields: Partial<Doc<"people">> & Pick<Doc<"people">, "tier" | "stage">
): Promise<Id<"people">> {
	return backend.run((context) =>
		context.db.insert("people", {
			email,
			firstName: email.split("@")[0] ?? "x",
			lastName: "Example",
			stageSince: Date.now(),
			...fields,
		})
	);
}

async function tiers(backend: Backend, ids: Id<"people">[]) {
	const found: (Doc<"people">["tier"] | undefined)[] = [];
	for (const id of ids) {
		const person = await backend.run(async (context) => context.db.get(id));
		found.push(person?.tier);
	}
	return found;
}

/** The scheduled jobs by id, name and args. The system rows also carry times
 *  and states, which a comparison here should not depend on. */
async function scheduled(backend: Backend) {
	const jobs = await backend.run((context) =>
		context.db.system.query("_scheduled_functions").collect()
	);
	return jobs.map((job) => ({ id: job._id, name: job.name, args: job.args }));
}

describe("lifecycle.transitionMany", () => {
	it("kicks out every selected member in one call", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const ids = [
			await insert(backend, "a@example.com", {
				tier: "member",
				stage: "active",
			}),
			await insert(backend, "b@example.com", {
				tier: "member",
				stage: "active",
			}),
		];
		await board.mutation(api.lifecycle.transitionMany, {
			personIds: ids,
			event: { type: "KICK_OUT" },
		});
		expect(await tiers(backend, ids)).toEqual(["former", "former"]);
		const jobs = await scheduled(backend);
		for (const id of ids)
			expect(jobs).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						name: "doorRevoke:revokeUnlessBreakGlass",
						args: [
							expect.objectContaining({
								personId: id,
								detail: "KICK_OUT",
							}),
						],
					}),
				])
			);
	});

	it("moves nobody when the event is illegal for one person", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const ids = [
			await insert(backend, "a@example.com", {
				tier: "member",
				stage: "active",
			}),
			await insert(backend, "p@example.com", {
				tier: "prospect",
				stage: "queued",
			}),
		];
		const before = await scheduled(backend);
		await expect(
			board.mutation(api.lifecycle.transitionMany, {
				personIds: ids,
				event: { type: "KICK_OUT" },
			})
		).toBeRefusedAs("IllegalTransition");
		expect(await tiers(backend, ids)).toEqual(["member", "prospect"]);
		expect(await scheduled(backend)).toEqual(before);
	});

	it("refuses duplicates and more than the bound", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const ids: Id<"people">[] = [];
		for (let index = 0; index <= TRIAGE_BATCH_MAX; index++)
			ids.push(
				await insert(backend, `m${String(index)}@example.com`, {
					tier: "member",
					stage: "active",
				})
			);
		const before = await scheduled(backend);
		await expect(
			board.mutation(api.lifecycle.transitionMany, {
				personIds: [ids[0], ids[0]],
				event: { type: "KICK_OUT" },
			})
		).toBeRefusedAs("BatchDuplicateIds");
		await expect(
			board.mutation(api.lifecycle.transitionMany, {
				personIds: ids,
				event: { type: "KICK_OUT" },
			})
		).toBeRefusedAs("BatchTooLarge");
		expect(await tiers(backend, [ids[0]])).toEqual(["member"]);
		expect(await scheduled(backend)).toEqual(before);
	});

	it("accepts exactly TRIAGE_BATCH_MAX people", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const ids: Id<"people">[] = [];
		for (let index = 0; index < TRIAGE_BATCH_MAX; index++)
			ids.push(
				await insert(backend, `x${String(index)}@example.com`, {
					tier: "member",
					stage: "active",
				})
			);
		await board.mutation(api.lifecycle.transitionMany, {
			personIds: ids,
			event: { type: "KICK_OUT" },
		});
		expect(await tiers(backend, ids)).toEqual(ids.map(() => "former"));
	});

	it("refuses the whole batch when one person id does not exist", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const goneId = await insert(backend, "gone@example.com", {
			tier: "member",
			stage: "active",
		});
		await backend.run((context) => context.db.delete(goneId));
		const keptId = await insert(backend, "kept@example.com", {
			tier: "member",
			stage: "active",
		});
		const before = await scheduled(backend);
		await expect(
			board.mutation(api.lifecycle.transitionMany, {
				personIds: [keptId, goneId],
				event: { type: "KICK_OUT" },
			})
		).rejects.toThrow(/Person not found/);
		expect(await tiers(backend, [keptId])).toEqual(["member"]);
		expect(await scheduled(backend)).toEqual(before);
	});
});

describe("applications.decideMany", () => {
	it("approves every selected applicant as a member", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const ids = [
			await insert(backend, "a@example.com", {
				tier: "prospect",
				stage: "queued",
				verifiedAt: Date.now(),
			}),
			await insert(backend, "b@example.com", {
				tier: "prospect",
				stage: "verified",
				verifiedAt: Date.now(),
			}),
		];
		await board.mutation(api.applications.decideMany, {
			personIds: ids,
			decision: { kind: "member" },
		});
		expect(await tiers(backend, ids)).toEqual(["member", "member"]);
		expect(await scheduled(backend)).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					name: "notifications:sendApprovalEmail",
					args: [{ email: "a@example.com" }],
				}),
				expect.objectContaining({
					name: "notifications:sendApprovalEmail",
					args: [{ email: "b@example.com" }],
				}),
			])
		);
	});

	it("approves no one when the host is not eligible", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const memberId = await insert(backend, "max@example.com", {
			tier: "member",
			stage: "active",
		});
		const ids = [
			await insert(backend, "a@example.com", {
				tier: "prospect",
				stage: "verified",
				verifiedAt: Date.now(),
			}),
		];
		const before = await scheduled(backend);
		await expect(
			board.mutation(api.applications.decideMany, {
				personIds: ids,
				decision: { kind: "guest", hostedById: memberId },
			})
		).toBeRefusedAs("HostNotEligible");
		expect(await tiers(backend, ids)).toEqual(["prospect"]);
		expect(await scheduled(backend)).toEqual(before);
	});

	it("approves no one when one applicant cannot be approved", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const ids = [
			await insert(backend, "a@example.com", {
				tier: "prospect",
				stage: "verified",
				verifiedAt: Date.now(),
			}),
			await insert(backend, "u@example.com", {
				tier: "prospect",
				stage: "unverified",
			}),
		];
		const before = await scheduled(backend);
		await expect(
			board.mutation(api.applications.decideMany, {
				personIds: ids,
				decision: { kind: "member" },
			})
		).toBeRefusedAs("IllegalTransition");
		expect(await tiers(backend, ids)).toEqual(["prospect", "prospect"]);
		expect(await scheduled(backend)).toEqual(before);
	});

	it("refuses a guest end date in the past for the whole batch", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const ids = [
			await insert(backend, "a@example.com", {
				tier: "prospect",
				stage: "verified",
				verifiedAt: Date.now(),
			}),
		];
		const before = await scheduled(backend);
		await expect(
			board.mutation(api.applications.decideMany, {
				personIds: ids,
				decision: { kind: "guest", until: Date.now() - 1_000 },
			})
		).toBeRefusedAs("ExpiryInPast");
		expect(await tiers(backend, ids)).toEqual(["prospect"]);
		expect(await scheduled(backend)).toEqual(before);
	});

	it("withholds door access from every guest it approves with blockDoor", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const ids = [
			await insert(backend, "a@example.com", {
				tier: "prospect",
				stage: "verified",
				verifiedAt: Date.now(),
			}),
			await insert(backend, "b@example.com", {
				tier: "prospect",
				stage: "verified",
				verifiedAt: Date.now(),
			}),
		];
		await board.mutation(api.applications.decideMany, {
			personIds: ids,
			decision: { kind: "guest", blockDoor: true },
		});
		expect(await tiers(backend, ids)).toEqual(["guest", "guest"]);
		const overrides = await backend.run(async (context) =>
			Promise.all(ids.map((id) => context.db.get(id)))
		);
		expect(overrides.map((person) => person?.door?.override)).toEqual([
			"force_off",
			"force_off",
		]);
	});
});
