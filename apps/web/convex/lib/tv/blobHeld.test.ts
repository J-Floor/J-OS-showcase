import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import type { Id } from "../../_generated/dataModel";
import schema from "../../schema.ts";

import { isBlobHeld } from "./blobHeld.ts";
import { discardUnheldUpload } from "./boardUpload.ts";

const PNG = "image/png";
const modules = import.meta.glob("../../**/*.*s");

async function storeFile(backend: ReturnType<typeof convexTest>) {
	return backend.run((context) =>
		context.storage.store(new Blob(["x"], { type: PNG }))
	);
}

async function seedPerson(backend: ReturnType<typeof convexTest>) {
	return backend.run((context) =>
		context.db.insert("people", {
			email: "ada@example.com",
			firstName: "Ada",
			lastName: "Lovelace",
			tier: "member",
			stage: "active",
			stageSince: Date.now(),
		})
	);
}

async function isStored(
	backend: ReturnType<typeof convexTest>,
	fileId: Id<"_storage">
) {
	return backend.run(async (context) =>
		context.db.system.get("_storage", fileId).then((file) => file !== null)
	);
}

describe("isBlobHeld", () => {
	it("holds a file that an in-app agreement signature references", async () => {
		const backend = convexTest(schema, modules);
		const personId = await seedPerson(backend);
		const fileId = await storeFile(backend);
		await backend.run((context) =>
			context.db.insert("signatures", {
				personId,
				email: "ada@example.com",
				variant: "member",
				signedName: "Ada Lovelace",
				agreementVersion: "1",
				agreementHash: "hash",
				signedAt: Date.now(),
				fileId,
			})
		);
		expect(
			await backend.run((context) => isBlobHeld(context, fileId))
		).toBe(true);
	});

	it("holds a file that a board signature references", async () => {
		const backend = convexTest(schema, modules);
		const fileId = await storeFile(backend);
		await backend.run((context) =>
			context.db.insert("boardSignatures", {
				slug: "board-terms",
				fileId,
			})
		);
		expect(
			await backend.run((context) => isBlobHeld(context, fileId))
		).toBe(true);
	});

	it("does not hold a file that nothing references", async () => {
		const backend = convexTest(schema, modules);
		const fileId = await storeFile(backend);
		expect(
			await backend.run((context) => isBlobHeld(context, fileId))
		).toBe(false);
	});
});

describe("discardUnheldUpload", () => {
	it("keeps a file that a signature references", async () => {
		const backend = convexTest(schema, modules);
		const personId = await seedPerson(backend);
		const fileId = await storeFile(backend);
		await backend.run((context) =>
			context.db.insert("signatures", {
				personId,
				email: "ada@example.com",
				variant: "member",
				signedName: "Ada Lovelace",
				agreementVersion: "1",
				agreementHash: "hash",
				signedAt: Date.now(),
				fileId,
			})
		);
		await backend.run((context) => discardUnheldUpload(context, fileId));
		expect(await isStored(backend, fileId)).toBe(true);
	});

	it("deletes a file that nothing references", async () => {
		const backend = convexTest(schema, modules);
		const fileId = await storeFile(backend);
		await backend.run((context) => discardUnheldUpload(context, fileId));
		expect(await isStored(backend, fileId)).toBe(false);
	});
});
