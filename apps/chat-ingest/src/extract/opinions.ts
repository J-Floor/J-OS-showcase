import type { StoredMessage } from "../chat.ts";
import { log } from "../log.ts";
import type { Parts } from "../parts.ts";
import { extractOpinions } from "../pipeline/opinions.ts";
import { MS_PER_DAY } from "../pipeline/shared.ts";
import { buildThreads } from "../pipeline/threads.ts";

import type { FeedbackCache } from "./feedback.ts";
import { stage, type Stage } from "./stage.ts";

/** Opinion days look back this far before the oldest new message, so a backlog is read whole. */
const OPINION_WINDOW_DAYS = 3;
const OPINION_WINDOW_MS = OPINION_WINDOW_DAYS * MS_PER_DAY;

/** Threads whose newest message is new tonight: older threads were posted before. */
function opinionMessages(
	parts: Parts,
	pending: Set<string>,
	oldestPendingAt: number
): StoredMessage[] {
	return buildThreads(parts.chat.since(oldestPendingAt - OPINION_WINDOW_MS))
		.filter((thread) => {
			const last = thread.at(-1);
			return last !== undefined && pending.has(last.id);
		})
		.flat();
}

/** The opinions whose thread got a new message tonight. */
export function opinionsIn(
	messages: StoredMessage[],
	parts: Parts,
	now: number,
	feedback?: FeedbackCache
): Promise<Stage> {
	const pending = new Set(messages.map((message) => message.id));
	return stage("opinions", async () => {
		const found = await extractOpinions(
			opinionMessages(parts, pending, messages[0]?.sentAt ?? now),
			{ decide: parts.models.decide, log, feedback: feedback?.items }
		);
		return found.map((suggestions) =>
			suggestions
				.filter((suggestion) => {
					const last = suggestion.citedMessages.at(-1);
					return last !== undefined && pending.has(last.messageId);
				})
				.map((suggestion) => ({ suggestion }))
		);
	});
}
