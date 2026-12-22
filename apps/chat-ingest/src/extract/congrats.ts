import type { StoredMessage } from "../chat.ts";
import type { Parts } from "../parts.ts";
import { extractCongrats } from "../pipeline/congrats.ts";

import { stage, type Stage } from "./stage.ts";

/** The milestones of the batch, for the congrats slide. */
export function congratsIn(
	messages: StoredMessage[],
	parts: Parts
): Promise<Stage> {
	return stage("congrats", async () => {
		const found = await extractCongrats(messages, parts.models);
		return found.map((suggestions) =>
			suggestions.map((suggestion) => ({ suggestion }))
		);
	});
}
