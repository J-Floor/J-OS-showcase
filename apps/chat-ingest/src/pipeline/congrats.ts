import { err, ok, type Result } from "neverthrow";

import type { ChatSuggestion } from "../contract.ts";
import type { ModelError } from "../models/errors.ts";
import type { Answer, Question } from "../models/systemOne.ts";
import type { StoredMessage } from "../store.ts";

import {
	citedMessage,
	firstCodePoints,
	stringField,
	type Chat,
	type SystemOne,
} from "./shared.ts";
import { snapFirst } from "./snap.ts";
import { sourceKey } from "./sourceKey.ts";

const MILESTONE: Record<string, Question> = {
	milestone: {
		type: "choice",
		instructions:
			"Is a founder in the community announcing their own company's milestone?",
		criteria: {
			funding: "Raised money",
			launch: "Launched a product or feature, or asks for support on a launch",
			hire: "Hired someone",
			award: "Won an award or got selected",
			revenue: "Reached a revenue or customer milestone",
			none: "Not a founder milestone",
		},
	},
};
const MAX_NONE = 0.5;
const QUOTE_FALLBACK_LENGTH = 400;
const LLM_SYSTEM =
	"Copy the founder's announcement sentence and their ask exactly from the message. Use null when there is no ask.";
const LLM_SCHEMA = {
	type: "object",
	properties: {
		quote: { type: ["string", "null"] },
		ask: { type: ["string", "null"] },
	},
	required: ["quote", "ask"],
};

/** The likeliest milestone type and how sure the model is that there is one; null when it is not a milestone. */
function milestoneOf(
	answer: Answer | undefined
): { type: string; confidence: number } | null {
	if (answer?.type !== "choice") return null;
	const none = answer.probabilities.none;
	if (none === undefined || none >= MAX_NONE) return null;
	const ranked = Object.entries(answer.probabilities)
		.filter(([key]) => key !== "none")
		.sort((left, right) => right[1] - left[1]);
	const top = ranked[0];
	return top ? { type: top[0], confidence: 1 - none } : null;
}

/** Founder milestones for the congrats slide. The quote is the member's own words; an ask is kept only when the message has it. */
export async function extractCongrats(
	messages: StoredMessage[],
	deps: { systemOne: SystemOne; chat: Chat }
): Promise<Result<ChatSuggestion[], ModelError>> {
	const suggestions: ChatSuggestion[] = [];
	for (const message of messages) {
		const asked = await deps.systemOne(message.text, MILESTONE);
		if (asked.isErr()) return err(asked.error);
		const milestone = milestoneOf(asked.value.milestone);
		if (!milestone) continue;
		const chatted = await deps.chat<unknown>(
			LLM_SYSTEM,
			message.text,
			LLM_SCHEMA
		);
		if (chatted.isErr()) return err(chatted.error);
		const extracted = chatted.value;
		const quote =
			snapFirst(message.text, stringField(extracted, "quote")) ??
			firstCodePoints(message.text, QUOTE_FALLBACK_LENGTH);
		const ask = snapFirst(message.text, stringField(extracted, "ask"));
		suggestions.push({
			kind: "congrats",
			sourceKey: sourceKey("congrats", [message.id]),
			confidence: milestone.confidence,
			citedMessages: [citedMessage(message)],
			payload: {
				founderName: message.senderName,
				quote,
				...(ask !== undefined && { ask }),
				milestoneType: milestone.type,
			},
		});
	}
	return ok(suggestions);
}
