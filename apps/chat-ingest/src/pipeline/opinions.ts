import { err, ok, type Result } from "neverthrow";

import type { StoredMessage } from "../chat.ts";
import type { ChatSuggestion, FeedbackItem } from "../contract.ts";
import {
	formatFeedbackContext,
	withCalibrationQuestion,
} from "../extract/feedback.ts";
import type { Models } from "../models.ts";
import type { ModelError } from "../models/errors.ts";
import type { Question } from "../models/systemOne.ts";

import { citedMessage, firstCodePoints } from "./shared.ts";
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
const SAME_TOPIC: Record<string, Question> = {
	same_topic: {
		type: "noul",
		instructions: "Is the reply about the same topic as the first message?",
	},
};
const MAX_SCORE = 3;
/** Between "some opinions" and "a real discussion": lets about one thread a week through. */
const MIN_SCORE = 1.25;
const KEEP_MIN = 0.5;
/** A discussion needs this many replies from others that are not doubted. */
const ANSWERS_MIN = 2;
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

/** The first message and one reply, labelled: the model sees no names. */
function renderPair(first: StoredMessage, reply: StoredMessage): string {
	return `First message: ${first.text}\nReply: ${reply.text}`;
}

/** The model's word on one reply. An unusable answer doubts nothing. */
async function askOffTopic(
	first: StoredMessage,
	reply: StoredMessage,
	decide: Models["decide"]
): Promise<Result<boolean, ModelError>> {
	const asked = await decide(renderPair(first, reply), SAME_TOPIC);
	return asked.map(
		({ same_topic: answer }) =>
			answer?.type === "noul" && answer.noul < KEEP_MIN
	);
}

/**
 * The ids of the replies that look off the first message's topic. The first
 * sender's own replies are never doubted, a reply that quotes a message of the
 * thread shares that message's fate, and the model judges the others.
 */
async function doubtedReplies(
	thread: StoredMessage[],
	decide: Models["decide"]
): Promise<Result<Set<string>, ModelError>> {
	const doubted = new Set<string>();
	const first = thread[0];
	if (!first) return ok(doubted);
	const threadIds = new Set(thread.map((message) => message.id));
	for (const reply of thread.slice(1)) {
		if (reply.senderHash === first.senderHash) continue;
		if (reply.quotedId !== null && threadIds.has(reply.quotedId)) {
			if (doubted.has(reply.quotedId)) doubted.add(reply.id);
			continue;
		}
		const offTopic = await askOffTopic(first, reply, decide);
		if (offTopic.isErr()) return err(offTopic.error);
		if (offTopic.value) doubted.add(reply.id);
	}
	return ok(doubted);
}

/** Whether enough replies from others are kept: the first sender's own do not count. */
function isAnswered(thread: StoredMessage[], doubted: Set<string>): boolean {
	const answers = thread.filter(
		(message) =>
			message.senderHash !== thread[0]?.senderHash &&
			!doubted.has(message.id)
	);
	return answers.length >= ANSWERS_MIN;
}

/** Says how many discussions `isAnswered` left out, so a night that drops many is visible. */
function reportUnanswered(
	count: number,
	log?: (message: string) => void
): void {
	if (count > 0)
		log?.(`${count} discussions without enough answers left out`);
}

/** The sender's index among the thread's senders, by first appearance. */
function speakerOf(speakers: Map<string, number>, senderHash: string): number {
	const known = speakers.get(senderHash);
	if (known !== undefined) return known;
	const next = speakers.size;
	speakers.set(senderHash, next);
	return next;
}

/** A thread is keyed by its first message, so a thread that grows overnight updates its suggestion; the caller posts only threads whose last message is new. */
export async function extractOpinions(
	messages: StoredMessage[],
	deps: {
		decide: Models["decide"];
		log?: (message: string) => void;
		feedback?: readonly FeedbackItem[] | undefined;
	}
): Promise<Result<ChatSuggestion[], ModelError>> {
	const calibration = formatFeedbackContext(deps.feedback ?? [], "opinion");
	const questions = withCalibrationQuestion(QUALITY, "quality", calibration);
	const suggestions: ChatSuggestion[] = [];
	let unanswered = 0;
	const threads = prefilterThreads(buildThreads(messages));
	for (const thread of threads) {
		const asked = await deps.decide(renderThread(thread), questions);
		if (asked.isErr()) return err(asked.error);
		const answer = asked.value.quality;
		const first = thread[0];
		if (answer?.type !== "score" || !first) continue;
		const score = expectedScore(answer.probabilities);
		if (score < MIN_SCORE) continue;
		const doubted = await doubtedReplies(thread, deps.decide);
		if (doubted.isErr()) return err(doubted.error);
		if (!isAnswered(thread, doubted.value)) {
			unanswered += 1;
			continue;
		}
		const speakers = new Map<string, number>();
		suggestions.push({
			kind: "opinion",
			sourceKey: sourceKey("opinion", [first.id]),
			confidence: Math.min(1, score / MAX_SCORE),
			citedMessages: thread.map((message) => ({
				...citedMessage(message),
				speaker: speakerOf(speakers, message.senderHash),
				...(doubted.value.has(message.id) && { isDoubted: true }),
			})),
			payload: {
				title: firstCodePoints(first.text, TITLE_LENGTH),
			},
		});
	}
	reportUnanswered(unanswered, deps.log);
	return ok(suggestions);
}
