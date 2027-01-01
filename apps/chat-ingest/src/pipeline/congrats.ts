import { err, ok, type Result } from "neverthrow";

import type { StoredMessage } from "../chat.ts";
import type { ChatSuggestion, FeedbackItem } from "../contract.ts";
import {
	formatFeedbackContext,
	withCalibrationQuestion,
} from "../extract/feedback.ts";
import type { Models } from "../models.ts";
import type { ModelError } from "../models/errors.ts";
import type { Answer, Question } from "../models/systemOne.ts";

import { citedMessage, firstCodePoints, stringField } from "./shared.ts";
import { snapFirst } from "./snap.ts";
import { sourceKey } from "./sourceKey.ts";

/**
 * Whether it is a milestone is its own yes/no question: as one option among the
 * types, "not a milestone" lost to their sum and most small talk passed.
 */
const MILESTONE: Record<string, Question> = {
	announces: {
		type: "noul",
		instructions:
			"Does the writer announce good news about their own company: money raised, a launch, a new hire, an award, or a revenue or customer goal reached?",
		criteria: {
			false: "A question, a reply, small talk, a job search, a link without news, or news about someone else",
			true: "The writer tells the group what their own company just achieved or launched",
		},
	},
	milestone: {
		type: "choice",
		instructions: "What does the writer announce?",
		criteria: {
			funding: "Raised money",
			launch: "Launched a product or feature, or asks for support on a launch",
			hire: "Hired someone",
			award: "Won an award or got selected",
			revenue: "Reached a revenue or customer milestone",
		},
	},
};
const ANNOUNCES_THRESHOLD = 0.5;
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

/** The milestone's type and how sure the model is that there is one; null when it is not a milestone. */
function milestoneOf(
	answers: Record<string, Answer>
): { type: string; confidence: number } | null {
	const { announces, milestone } = answers;
	if (announces?.type !== "noul" || milestone?.type !== "choice") return null;
	return announces.noul >= ANNOUNCES_THRESHOLD
		? { type: milestone.choice, confidence: announces.noul }
		: null;
}

/** Founder milestones for the congrats slide. The quote is the member's own words; an ask is kept only when the message has it. */
export async function extractCongrats(
	messages: StoredMessage[],
	deps: Pick<Models, "decide" | "extract"> & {
		feedback?: readonly FeedbackItem[] | undefined;
	}
): Promise<Result<ChatSuggestion[], ModelError>> {
	const calibration = formatFeedbackContext(deps.feedback ?? [], "congrats");
	const questions = withCalibrationQuestion(
		MILESTONE,
		"announces",
		calibration
	);
	const llmSystem =
		calibration === "" ? LLM_SYSTEM : `${LLM_SYSTEM}\n\n${calibration}`;
	const suggestions: ChatSuggestion[] = [];
	for (const message of messages) {
		const asked = await deps.decide(message.text, questions);
		if (asked.isErr()) return err(asked.error);
		const milestone = milestoneOf(asked.value);
		if (!milestone) continue;
		const chatted = await deps.extract<unknown>(
			llmSystem,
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
