import type { StoredMessage } from "../chat.ts";
import type { Parts } from "../parts.ts";
import { extractCongrats } from "../pipeline/congrats.ts";

import type { FeedbackCache } from "./feedback.ts";
import { stage, type Stage } from "./stage.ts";

/** The milestones of the batch, for the congrats slide. */
export function congratsIn(
	messages: StoredMessage[],
	parts: Parts,
	feedback?: FeedbackCache
): Promise<Stage> {
	return stage("congrats", async () => {
		const found = await extractCongrats(messages, {
			...parts.models,
			feedback: feedback?.items,
		});
		return found.map((suggestions) =>
			suggestions.map((suggestion) => ({ suggestion }))
		);
	});
}
