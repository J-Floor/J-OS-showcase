import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import type { Id } from "../../_generated/dataModel";
import schema from "../../schema.ts";
import { CONGRATS_TV_MS } from "../chat/constants.ts";

import { chatSlideSource } from "./chatSlideSource.ts";

const modules = import.meta.glob("../../**/*.*s");
const NOW = 1_800_000_000_000;

async function seedCongrats(
	backend: ReturnType<typeof convexTest>,
	fields: {
		status?: "approved" | "pending";
		tvUntil?: number;
		pictureId?: Id<"_storage">;
	} = {}
): Promise<Id<"chatSuggestions">> {
	return backend.run((context) =>
		context.db.insert("chatSuggestions", {
			sourceKey: "congrats:slide",
			kind: "congrats",
			status: fields.status ?? "approved",
			payload: {
				kind: "congrats",
				congrats: {
					founderName: "Ada Example",
					quote: "We closed our first round",
					milestoneType: "funding",
					link: "https://example.com/news",
				},
			},
			citedMessages: [],
			confidence: 0.8,
			firstSeenAt: NOW,
			decidedAt: NOW,
			tvUntil: fields.tvUntil,
			pictureId: fields.pictureId,
		})
	);
}

async function storePng(backend: ReturnType<typeof convexTest>) {
	return backend.run((context) =>
		context.storage.store(new Blob(["png"], { type: "image/png" }))
	);
}

describe("chatSlideSource for a congrats", () => {
	it("builds the congrats page, with its link and a copy of its picture", async () => {
		const backend = convexTest(schema, modules);
		const pictureId = await storePng(backend);
		const id = await seedCongrats(backend, {
			tvUntil: NOW + CONGRATS_TV_MS,
			pictureId,
		});
		const source = await backend.run((context) =>
			chatSlideSource(context, id, NOW)
		);
		expect(source.kind).toBe("on");
		if (source.kind !== "on") return;
		expect(source.html).toContain("Congrats from J floor");
		expect(source.html).toContain("Ada Example");
		expect(source.html).toContain("See it");
		expect(source.files).toContainEqual(
			expect.objectContaining({ origin: { copyOf: pictureId } })
		);
		expect(source.isPictureDropped).toBe(false);
	});
	it("is off once its two weeks are over", async () => {
		const backend = convexTest(schema, modules);
		const id = await seedCongrats(backend, {
			tvUntil: NOW + CONGRATS_TV_MS,
		});
		const source = await backend.run((context) =>
			chatSlideSource(context, id, NOW + CONGRATS_TV_MS)
		);
		expect(source.kind).toBe("off");
	});
	it("is off when it was never put on the TV", async () => {
		const backend = convexTest(schema, modules);
		const id = await seedCongrats(backend);
		const source = await backend.run((context) =>
			chatSlideSource(context, id, NOW)
		);
		expect(source.kind).toBe("off");
	});
	it("is off while still pending, even with a tvUntil", async () => {
		const backend = convexTest(schema, modules);
		const id = await seedCongrats(backend, {
			status: "pending",
			tvUntil: NOW + CONGRATS_TV_MS,
		});
		const source = await backend.run((context) =>
			chatSlideSource(context, id, NOW)
		);
		expect(source.kind).toBe("off");
	});
});
