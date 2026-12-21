import { err, ok, type Result } from "neverthrow";

import type { ChatSuggestion } from "../contract.ts";
import type { ModelError } from "../models/errors.ts";
import type { Question } from "../models/systemOne.ts";
import type { StoredMessage } from "../store.ts";

import { citedMessage, firstCodePoints, type SystemOne } from "./shared.ts";
import { sourceKey } from "./sourceKey.ts";
import { buildThreads, prefilterThreads } from "./threads.ts";

const QUALITY: Record<string, Question> = {
	quality: {
		type: "score",
		instructions:
			"How good is this discussion as a slide about what the community thinks?",
		criteria: [
			"Small talk or logistics",
			"Some opinions, little back-and-forth",
			"A real discussion with several views",
			"A great discussion with useful tools or advice",
		],
	},
};
const MAX_SCORE = 3;
/** Between "some opinions" and "a real discussion": lets about one thread a week through. */
const MIN_SCORE = 1.25;
const TITLE_LENGTH = 80;

/** Members appear as `Member 1`, `Member 2`, by first appearance: the model never sees a name. */
function renderThread(thread: StoredMessage[]): string {
	const pseudonyms = new Map<string, string>();
	return thread
		.map((message) => {
			if (!pseudonyms.has(message.senderHash))
				pseudonyms.set(
					message.senderHash,
					`Member ${pseudonyms.size + 1}`
				);
			return `${pseudonyms.get(message.senderHash)}: ${message.text}`;
		})
		.join("\n");
}

/** The average of the levels, weighed by how likely each is. The top level alone is 1 for nearly every thread. */
function expectedScore(probabilities: Record<string, number>): number {
	return Object.entries(probabilities).reduce(
		(sum, [level, probability]) => sum + Number(level) * probability,
		0
	);
}

/** A thread is keyed by its first message, so a thread that grows overnight updates its suggestion; the caller posts only threads whose last message is new. */
export async function extractOpinions(
	messages: StoredMessage[],
	deps: { systemOne: SystemOne }
): Promise<Result<ChatSuggestion[], ModelError>> {
	const suggestions: ChatSuggestion[] = [];
	const threads = prefilterThreads(buildThreads(messages));
	for (const thread of threads) {
		const asked = await deps.systemOne(renderThread(thread), QUALITY);
		if (asked.isErr()) return err(asked.error);
		const answer = asked.value.quality;
		const first = thread[0];
		if (answer?.type !== "score" || !first) continue;
		const score = expectedScore(answer.probabilities);
		if (score < MIN_SCORE) continue;
		suggestions.push({
			kind: "opinion",
			sourceKey: sourceKey("opinion", [first.id]),
			confidence: Math.min(1, score / MAX_SCORE),
			citedMessages: thread.map((message) => citedMessage(message)),
			payload: {
				title: firstCodePoints(first.text, TITLE_LENGTH),
			},
		});
	}
	return ok(suggestions);
}
