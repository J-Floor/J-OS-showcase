import { ok } from "neverthrow";
import { describe, expect, it, vi } from "vitest";

import type { StoredMessage } from "../store.ts";
import { unwrap } from "../test-helpers.ts";

import { extractCongrats } from "./congrats.ts";
import type { Chat, SystemOne } from "./shared.ts";

const TEXT = "We just raised our seed round. Please share our announcement!";

function message(id: string, text = TEXT): StoredMessage {
	return {
		id,
		sentAt: Date.UTC(2026, 10, 27, 8, 0, 0),
		senderHash: "hash-a",
		senderName: "Ada",
		text,
		quotedId: null,
		mentions: [],
	};
}

function deps(probabilities: Record<string, number>, llm: unknown) {
	const systemOne = vi.fn(() =>
		Promise.resolve(
			ok({
				milestone: {
					type: "choice" as const,
					choice: "funding",
					probabilities,
					confidence: 1,
				},
			})
		)
	) as unknown as SystemOne;
	const chat = vi.fn(() => Promise.resolve(ok(llm))) as unknown as Chat;
	return { systemOne, chat };
}

describe("extractCongrats", () => {
	it("flags a milestone and snaps quote and ask to the message", async () => {
		const result = await unwrap(
			extractCongrats(
				[message("msg-1")],
				deps(
					{ funding: 0.8, launch: 0.1, none: 0.1 },
					{
						quote: "we just raised our seed round",
						ask: "Please share our announcement",
					}
				)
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

	it("skips a message the model calls not a milestone", async () => {
		const fakeDeps = deps({ funding: 0.2, none: 0.8 }, {});
		expect(
			await unwrap(extractCongrats([message("msg-1")], fakeDeps))
		).toEqual([]);
		expect(fakeDeps.chat).not.toHaveBeenCalled();
	});

	it("falls back to the whole text, capped, when the quote does not snap", async () => {
		const long = `We raised money. ${"x".repeat(500)}`;
		const [suggestion] = await unwrap(
			extractCongrats(
				[message("msg-1", long)],
				deps(
					{ funding: 0.9, none: 0.1 },
					{ quote: "completely different words here now", ask: null }
				)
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
				deps(
					{ funding: 0.9, none: 0.1 },
					{
						quote: TEXT,
						ask: "Come to our launch party tonight please",
					}
				)
			)
		);
		const [nullReply] = await unwrap(
			extractCongrats(
				[message("msg-1")],
				deps({ funding: 0.9, none: 0.1 }, null)
			)
		);
		expect(withAsk?.payload).toMatchObject({ ask: undefined });
		expect(nullReply?.payload).toMatchObject({ quote: TEXT });
		expect(nullReply?.payload).toMatchObject({ ask: undefined });
	});
});
