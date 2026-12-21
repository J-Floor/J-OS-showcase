import { ok } from "neverthrow";
import { describe, expect, it, vi } from "vitest";

import type { StoredMessage } from "../store.ts";
import { unwrap } from "../test-helpers.ts";

import { extractOpinions } from "./opinions.ts";
import type { SystemOne } from "./shared.ts";

const MS_PER_MINUTE = 60_000;
const BASE = Date.UTC(2026, 10, 27, 8, 0, 0);

function message(
	id: string,
	minutes: number,
	sender: string,
	text: string
): StoredMessage {
	return {
		id,
		sentAt: BASE + minutes * MS_PER_MINUTE,
		senderHash: sender,
		senderName: `Name ${sender}`,
		text,
		phoneKey: null,
		preview: null,
		quotedId: null,
		mentions: [],
	};
}

const thread = [
	message(
		"msg-1",
		0,
		"hash-a",
		"What do you think about remote work for a young startup in general?"
	),
	message("msg-2", 1, "hash-b", "Offices help early teams a lot"),
	message("msg-3", 2, "hash-c", "I disagree, async works fine"),
	message("msg-4", 3, "hash-a", "Fair point on both"),
];

function fakeSystemOne(...levels: number[]) {
	const share = 1 / levels.length;
	return vi.fn(() =>
		Promise.resolve(
			ok({
				quality: {
					type: "score" as const,
					score: levels[0] ?? 0,
					probabilities: Object.fromEntries(
						levels.map((level) => [level, share])
					),
					confidence: 1,
				},
			})
		)
	) as unknown as SystemOne & ReturnType<typeof vi.fn>;
}

describe("extractOpinions", () => {
	it.each([
		{ levels: [1, 2], kept: 1 },
		{ levels: [1], kept: 0 },
		{ levels: [0, 3, 0], kept: 0 },
	])(
		"judges by the average level, not the likeliest: $levels keeps $kept",
		async ({ levels, kept }) => {
			const suggestions = await unwrap(
				extractOpinions(thread, { systemOne: fakeSystemOne(...levels) })
			);
			expect(suggestions).toHaveLength(kept);
		}
	);

	it("maps the score to confidence and cites the whole thread", async () => {
		const [suggestion] = await unwrap(
			extractOpinions(thread, { systemOne: fakeSystemOne(2) })
		);
		expect(suggestion).toMatchObject({
			kind: "opinion",
			sourceKey: "opinion:msg-1",
			payload: { title: thread[0]?.text.slice(0, 80) },
		});
		expect(suggestion?.confidence).toBeCloseTo(2 / 3);
		expect(
			suggestion?.citedMessages.map((cited) => cited.messageId)
		).toEqual(["msg-1", "msg-2", "msg-3", "msg-4"]);
	});

	it("shows the model pseudonyms and never sender names", async () => {
		const systemOne = fakeSystemOne(3);
		await extractOpinions(thread, { systemOne });
		const state = (systemOne.mock.calls[0] as unknown as [string])[0];
		expect(state).toContain("Member 1: What do you think");
		expect(state).toContain("Member 2: Offices help");
		expect(state).toContain("Member 3: I disagree");
		expect(state).toContain("Member 1: Fair point");
		expect(state).not.toContain("Name hash");
	});

	it("skips threads the prefilter drops", async () => {
		const systemOne = fakeSystemOne(3);
		const result = await extractOpinions(thread.slice(0, 2), { systemOne });
		expect(result._unsafeUnwrap()).toEqual([]);
		expect(systemOne).not.toHaveBeenCalled();
	});

	it("keeps the sourceKey of a thread that grew", async () => {
		const grown = [
			...thread,
			message("msg-5", 10, "hash-b", "One more thought"),
		];
		const [before] = await unwrap(
			extractOpinions(thread, { systemOne: fakeSystemOne(2) })
		);
		const [after] = await unwrap(
			extractOpinions(grown, { systemOne: fakeSystemOne(2) })
		);
		expect(after?.sourceKey).toBe(before?.sourceKey);
		expect(after?.citedMessages).toHaveLength(grown.length);
	});

	it("cuts the title at 80 code points without splitting an emoji", async () => {
		const opening = `${"🎉".repeat(79)}x and then the rest of the opening question`;
		const [suggestion] = await unwrap(
			extractOpinions(
				[{ ...thread[0]!, text: opening }, ...thread.slice(1)],
				{ systemOne: fakeSystemOne(2) }
			)
		);
		expect(suggestion?.payload).toEqual({ title: `${"🎉".repeat(79)}x` });
	});
});
