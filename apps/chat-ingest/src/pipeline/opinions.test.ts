import { err, ok } from "neverthrow";
import { describe, expect, it, vi } from "vitest";

import type { CitedMessage } from "../contract.ts";
import type { Question } from "../models/systemOne.ts";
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

/** Scores every thread well, and answers each "same topic" question with `yes`. */
function judgingSystemOne(yes: number) {
	return vi.fn((_state: string, questions: Record<string, Question>) =>
		Promise.resolve(
			"same_topic" in questions
				? ok({ same_topic: { type: "noul" as const, noul: yes } })
				: ok({
						quality: {
							type: "score" as const,
							score: 3,
							probabilities: { 3: 1 },
							confidence: 1,
						},
					})
		)
	) as unknown as SystemOne & ReturnType<typeof vi.fn>;
}

function askedAboutTopic(systemOne: ReturnType<typeof judgingSystemOne>) {
	return systemOne.mock.calls.filter(
		([, questions]) => "same_topic" in questions
	);
}

function doubtedIds(citedMessages: CitedMessage[]): string[] {
	return citedMessages
		.filter((cited) => cited.isDoubted === true)
		.map((cited) => cited.messageId);
}

/** The thread with two replies that quote the question, so they are never doubted. */
const answered = [
	...thread,
	{ ...message("msg-5", 4, "hash-d", "Remote"), quotedId: "msg-1" },
	{ ...message("msg-6", 5, "hash-e", "Office"), quotedId: "msg-1" },
];

describe("extractOpinions: doubted replies", () => {
	it("drops a thread that keeps fewer than two replies from others", async () => {
		const oneAnswer = answered.slice(0, -1);
		const log = vi.fn();
		expect(
			await unwrap(
				extractOpinions(oneAnswer, {
					systemOne: judgingSystemOne(0),
					log,
				})
			)
		).toEqual([]);
		expect(log).toHaveBeenCalledWith(
			"1 discussions without enough answers left out"
		);
		expect(
			await unwrap(
				extractOpinions(answered, { systemOne: judgingSystemOne(0) })
			)
		).toHaveLength(1);
	});

	it("doubts a reply below 0.5 and keeps a reply at exactly 0.5", async () => {
		const doubted = await unwrap(
			extractOpinions(answered, { systemOne: judgingSystemOne(0.49) })
		);
		expect(doubtedIds(doubted[0]!.citedMessages)).toEqual([
			"msg-2",
			"msg-3",
		]);

		const kept = await unwrap(
			extractOpinions(answered, { systemOne: judgingSystemOne(0.5) })
		);
		expect(doubtedIds(kept[0]!.citedMessages)).toEqual([]);
	});

	it("never asks about the first message or a reply from the first sender", async () => {
		const systemOne = judgingSystemOne(0);
		const [suggestion] = await unwrap(
			extractOpinions(answered, { systemOne })
		);
		expect(askedAboutTopic(systemOne)).toHaveLength(2);
		const flags = suggestion!.citedMessages.map((cited) => cited.isDoubted);
		expect(flags).toEqual([
			undefined,
			true,
			true,
			undefined,
			undefined,
			undefined,
		]);
	});

	it("keeps or doubts a quoting reply with the message it quotes, without asking", async () => {
		const quoting = [
			...answered,
			{ ...message("msg-7", 4, "hash-d", "Yes!"), quotedId: "msg-2" },
			{ ...message("msg-8", 5, "hash-e", "Same"), quotedId: "msg-1" },
		];
		const systemOne = judgingSystemOne(0);
		const [suggestion] = await unwrap(
			extractOpinions(quoting, { systemOne })
		);
		expect(askedAboutTopic(systemOne)).toHaveLength(2);
		expect(doubtedIds(suggestion!.citedMessages)).toEqual([
			"msg-2",
			"msg-3",
			"msg-7",
		]);
	});

	it("shows the model the first message and the reply, labelled, with no names", async () => {
		const systemOne = judgingSystemOne(1);
		await extractOpinions(answered, { systemOne });
		expect(askedAboutTopic(systemOne)).not.toHaveLength(0);
		const [state] = askedAboutTopic(systemOne)[0] as unknown as [string];
		expect(state).toContain("First message: What do you think");
		expect(state).toContain("Reply: Offices help early teams a lot");
		expect(state).not.toContain("Name hash");
	});

	it("gives each cited message its sender's index by first appearance", async () => {
		const nameless = answered.map((message) => ({
			...message,
			senderName: "",
		}));
		const [suggestion] = await unwrap(
			extractOpinions(nameless, { systemOne: judgingSystemOne(1) })
		);
		expect(suggestion!.citedMessages.map((cited) => cited.speaker)).toEqual(
			[0, 1, 2, 0, 3, 4]
		);
	});

	it("stops the stage with the model's error when a reply question fails", async () => {
		const failure = {
			kind: "systemone-status" as const,
			status: 503,
			reason: "busy",
		};
		const systemOne = vi.fn(
			(_state: string, questions: Record<string, Question>) =>
				Promise.resolve(
					"same_topic" in questions
						? err(failure)
						: ok({
								quality: {
									type: "score" as const,
									score: 3,
									probabilities: { 3: 1 },
									confidence: 1,
								},
							})
				)
		) as unknown as SystemOne & ReturnType<typeof vi.fn>;
		const result = await extractOpinions(answered, { systemOne });
		expect(result._unsafeUnwrapErr()).toEqual(failure);
	});
});
