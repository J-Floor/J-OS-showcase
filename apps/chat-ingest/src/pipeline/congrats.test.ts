import { ok } from "neverthrow";
import { describe, expect, it, vi } from "vitest";

import type { StoredMessage } from "../chat.ts";
import type { Models } from "../models.ts";
import { unwrap } from "../test-helpers.ts";

import { extractCongrats } from "./congrats.ts";

const TEXT = "We just raised our seed round. Please share our announcement!";

function message(id: string, text = TEXT): StoredMessage {
	return {
		id,
		sentAt: Date.UTC(2026, 10, 27, 8, 0, 0),
		chatId: "chat-1",
		senderHash: "hash-a",
		senderName: "Ada",
		text,
		phoneKey: null,
		preview: null,
		quotedId: null,
		mentions: [],
	};
}

function deps(announces: number, llm: unknown) {
	const decide = vi.fn(() =>
		Promise.resolve(
			ok({
				announces: { type: "noul" as const, noul: announces },
				milestone: {
					type: "choice" as const,
					choice: "funding",
					probabilities: { funding: 1 },
					confidence: 1,
				},
			})
		)
	) as unknown as Models["decide"];
	const extract = vi.fn(() =>
		Promise.resolve(ok(llm))
	) as unknown as Models["extract"];
	return { decide, extract };
}

describe("extractCongrats", () => {
	it("flags a milestone and snaps quote and ask to the message", async () => {
		const result = await unwrap(
			extractCongrats(
				[message("msg-1")],
				deps(0.9, {
					quote: "we just raised our seed round",
					ask: "Please share our announcement",
				})
			)
		);
		expect(result).toEqual([
			{
				kind: "congrats",
				sourceKey: "congrats:msg-1",
				confidence: 0.9,
				citedMessages: [
					{
						messageId: "msg-1",
						sentAt: Date.UTC(2026, 10, 27, 8, 0, 0),
						senderName: "Ada",
						text: TEXT,
					},
				],
				payload: {
					founderName: "Ada",
					quote: "We just raised our seed round.",
					ask: "Please share our announcement",
					milestoneType: "funding",
				},
			},
		]);
	});

	it("skips small talk, whatever type the model would pick for it", async () => {
		const fakeDeps = deps(0.21, {});
		expect(
			await unwrap(extractCongrats([message("msg-1")], fakeDeps))
		).toEqual([]);
		expect(fakeDeps.extract).not.toHaveBeenCalled();
	});

	it("falls back to the whole text, capped, when the quote does not snap", async () => {
		const long = `We raised money. ${"x".repeat(500)}`;
		const [suggestion] = await unwrap(
			extractCongrats(
				[message("msg-1", long)],
				deps(0.9, {
					quote: "completely different words here now",
					ask: null,
				})
			)
		);
		expect(
			suggestion?.kind === "congrats" && suggestion.payload.quote
		).toBe(long.slice(0, 400));
	});

	it("drops an ask that is not in the message and survives a null reply", async () => {
		const [withAsk] = await unwrap(
			extractCongrats(
				[message("msg-1")],
				deps(0.9, {
					quote: TEXT,
					ask: "Come to our launch party tonight please",
				})
			)
		);
		const [nullReply] = await unwrap(
			extractCongrats([message("msg-1")], deps(0.9, null))
		);
		expect(withAsk?.payload).not.toHaveProperty("ask");
		expect(nullReply?.payload).toMatchObject({ quote: TEXT });
		expect(nullReply?.payload).not.toHaveProperty("ask");
	});
});
