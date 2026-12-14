// The CLI approval cards of every held command, loaded on demand. Each module's loader lives in its
// `entity.ts`, the one file another module may import; the approve page loads this once.
import type { CliCards } from "../../../shared/entity/cardEntry.ts";
import { loadCommunityCliCards } from "../../community/entity.ts";
import { loadEventCliCards } from "../../events/entity.ts";
import { loadInventoryCliCards } from "../../inventory/entity.ts";
import { loadPerksCliCards } from "../../perks/entity.ts";
import { loadTasksCliCards } from "../../tasks/entity.ts";

/** Every held command's card, merged: one registry the approve page reads by command id. */
export async function loadCliCards(): Promise<CliCards> {
	const [tasks, events, perks, people, inventory, suggestions] =
		await Promise.all([
			loadTasksCliCards(),
			loadEventCliCards(),
			loadPerksCliCards(),
			loadCommunityCliCards(),
			loadInventoryCliCards(),
			import("../../../shared/chatSuggestions/cli/suggestionCliCards.tsx").then(
				(module) => module.SUGGESTION_CLI_CARDS
			),
		]);
	return {
		...tasks,
		...events,
		...perks,
		...people,
		...inventory,
		...suggestions,
	};
}
