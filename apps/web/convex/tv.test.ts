/* tsgolint-disable no-deprecated -- these tests call the legacy tvSlides mutations on purpose, to pin what they log */
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { activityShapes } from "../test-stubs/activityRows.ts";
import { boardId } from "../test-stubs/boardId.ts";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { hashTvSecret } from "./lib/tv/tokens.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

type Backend = ReturnType<typeof convexTest>;

function seedDevice(
	backend: Backend,
	fields: Partial<{ revokedAt: number; label: string }> = {}
) {
	return backend.run((context) =>
		context.db.insert("tvDevices", {
			tokenHash: "hash",
			label: "TV",
			createdAt: 1,
			...fields,
		})
	);
}

async function seedPerson(
	backend: Backend,
	email: string,
	tier: "member" | "board"
) {
	await backend.run((context) =>
		context.db.insert("people", {
			email,
			firstName: "Test",
			lastName: "Person",
			tier,
			stage: "active",
			stageSince: Date.now(),
		})
	);
	return backend.withIdentity({ email });
}

function exists(backend: Backend, id: Id<"tvDevices">): Promise<boolean> {
	return backend.run(async (context) => (await context.db.get(id)) !== null);
}

describe("tv.deleteDevice", () => {
	it("deletes a revoked device so it is no longer listed", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedPerson(backend, "b@example.com", "board");
		const gone = await seedDevice(backend, {
			revokedAt: 5,
			label: "Old TV",
		});
		const kept = await seedDevice(backend, { label: "Live TV" });
		await asBoard.mutation(api.tv.deleteDevice, { id: gone });
		const listed = await asBoard.query(api.tv.listDevices, {});
		expect(listed.map((device) => device._id)).toEqual([kept]);
		expect(await exists(backend, gone)).toBe(false);
	});

	it("refuses a live device and leaves it in place", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedPerson(backend, "b@example.com", "board");
		const id = await seedDevice(backend);
		await expect(
			asBoard.mutation(api.tv.deleteDevice, { id })
		).rejects.toThrow("TvDeviceNotRevoked");
		expect(await exists(backend, id)).toBe(true);
	});

	it("refuses a non-board caller and leaves the device in place", async () => {
		const backend = convexTest(schema, modules);
		const asMember = await seedPerson(backend, "m@example.com", "member");
		const id = await seedDevice(backend, { revokedAt: 5 });
		await expect(
			asMember.mutation(api.tv.deleteDevice, { id })
		).rejects.toThrow("Forbidden");
		expect(await exists(backend, id)).toBe(true);
	});

	it("refuses an unknown id with TvDeviceNotFound", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedPerson(backend, "b@example.com", "board");
		const id = await seedDevice(backend, { revokedAt: 5 });
		await backend.run((context) => context.db.delete(id));
		await expect(
			asBoard.mutation(api.tv.deleteDevice, { id })
		).rejects.toThrow("TvDeviceNotFound");
	});
});

describe("activity log", () => {
	it("records the approver and logs nothing at approval: the claim logs the device", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedPerson(backend, "board@example.com", "board");
		const pairingId = await backend.run(async (context) =>
			context.db.insert("tvPairings", {
				codeHash: await hashTvSecret("PAIR-1"),
				pollSecretHash: "unused",
				expiresAt: Date.now() + 60_000,
			})
		);
		await asBoard.mutation(api.tv.approvePairing, {
			code: "PAIR-1",
			label: "Lobby TV",
		});
		expect(await activityShapes(backend)).toEqual([]);
		const approvedBy = await boardId(backend);
		const row = await backend.run((context) => context.db.get(pairingId));
		expect(row?.approvedBy).toBe(approvedBy);
	});

	it("logs a transition change once and nothing when it is unchanged", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedPerson(backend, "board@example.com", "board");
		const configId = await backend.run((context) =>
			context.db.insert("tvConfig", { transition: "fade", version: 1 })
		);
		await asBoard.mutation(api.tv.setTransition, { transition: "slide" });
		await asBoard.mutation(api.tv.setTransition, { transition: "slide" });
		expect(await activityShapes(backend)).toEqual([
			{
				kind: "tv.transition_set",
				actor: "person",
				actorId: await boardId(backend),
				personId: undefined,
				entity: `tvConfig:${configId}`,
				related: undefined,
				label: "Transition",
				details: {
					type: "fieldEdit",
					field: "transition",
					before: "fade",
					after: "slide",
				},
			},
		]);
	});

	it("logs a revoke once and a delete, labelled with the TV name", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedPerson(backend, "board@example.com", "board");
		const id = await seedDevice(backend, { label: "Lobby TV" });
		await asBoard.mutation(api.tv.revokeDevice, { id });
		await asBoard.mutation(api.tv.revokeDevice, { id });
		await asBoard.mutation(api.tv.deleteDevice, { id });
		const actorId = await boardId(backend);
		expect(await activityShapes(backend)).toEqual([
			{
				kind: "tv.device_revoked",
				actor: "person",
				actorId,
				personId: undefined,
				entity: `tvDevices:${id}`,
				related: undefined,
				label: "Lobby TV",
				details: { type: "none" },
			},
			{
				kind: "tv.device_deleted",
				actor: "person",
				actorId,
				personId: undefined,
				entity: `tvDevices:${id}`,
				related: undefined,
				label: "Lobby TV",
				details: { type: "none" },
			},
		]);
	});

	it("logs a schedule save once, and nothing for a clear or a re-save of the same schedule", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedPerson(backend, "board@example.com", "board");
		const id = await seedDevice(backend, { label: "Lobby TV" });
		await asBoard.mutation(api.tv.setDeviceSchedule, { id, days: [] });
		expect(await activityShapes(backend)).toEqual([]);
		const monday = [
			{ day: "mon" as const, closed: false, on: "08:00", off: "18:00" },
		];
		await asBoard.mutation(api.tv.setDeviceSchedule, { id, days: monday });
		await asBoard.mutation(api.tv.setDeviceSchedule, { id, days: monday });
		expect(await activityShapes(backend)).toEqual([
			{
				kind: "tv.device_schedule_set",
				actor: "person",
				actorId: await boardId(backend),
				personId: undefined,
				entity: `tvDevices:${id}`,
				related: undefined,
				label: "Lobby TV",
				details: { type: "none" },
			},
		]);
	});

	it("logs the legacy slide lifecycle, and no row for an edit that changes nothing", async () => {
		const backend = convexTest(schema, modules);
		const asBoard = await seedPerson(backend, "board@example.com", "board");
		const first = await asBoard.mutation(api.tv.createSlide, {
			title: "Welcome",
			kind: "html",
			htmlText: "<p>Hi</p>",
			durationSec: 10,
		});
		const second = await asBoard.mutation(api.tv.createSlide, {
			title: "Second",
			kind: "html",
			htmlText: "<p>Two</p>",
			durationSec: 10,
		});
		await asBoard.mutation(api.tv.updateSlide, {
			id: first,
			title: "Hello",
		});
		await asBoard.mutation(api.tv.updateSlide, {
			id: first,
			title: "Hello",
		});
		await asBoard.mutation(api.tv.moveSlide, {
			id: first,
			direction: "down",
		});
		await asBoard.mutation(api.tv.deleteSlide, { id: second });
		const actorId = await boardId(backend);
		function row(
			kind: string,
			entity: string,
			label: string,
			details: Record<string, unknown>
		) {
			return {
				kind,
				actor: "person",
				actorId,
				personId: undefined,
				entity,
				related: undefined,
				label,
				details,
			};
		}
		expect(await activityShapes(backend)).toEqual([
			row("tv.slide_created", `tvSlides:${first}`, "Welcome", {
				type: "none",
			}),
			row("tv.slide_created", `tvSlides:${second}`, "Second", {
				type: "none",
			}),
			row("tv.slide_updated", `tvSlides:${first}`, "Hello", {
				type: "fields",
				fields: ["title"],
			}),
			row("tv.slide_moved", `tvSlides:${first}`, "Hello", {
				type: "move",
				from: 0,
				to: 1,
			}),
			row("tv.slide_deleted", `tvSlides:${second}`, "Second", {
				type: "none",
			}),
		]);
	});
});
