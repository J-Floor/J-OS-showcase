// The held-card spec of each command that needs an approval: every entity's specs, merged. A held
// command with no entry here is a test failure (`index.test.ts`), not a runtime default.
import type { HeldCardSpecs } from "../heldCard.ts";

import { EVENT_CARD_SPECS } from "./events.ts";
import { INVENTORY_CARD_SPECS } from "./inventory.ts";
import { PEOPLE_CARD_SPECS } from "./people.ts";
import { PERK_REQUEST_CARD_SPECS } from "./perkRequests.ts";
import { PERK_CARD_SPECS } from "./perks.ts";
import { PROJECT_CARD_SPECS } from "./projects.ts";
import { SUGGESTION_CARD_SPECS } from "./suggestions.ts";
import { TASK_CARD_SPECS } from "./tasks.ts";

export const HELD_CARD_SPECS: HeldCardSpecs = {
	...TASK_CARD_SPECS,
	...PROJECT_CARD_SPECS,
	...EVENT_CARD_SPECS,
	...PERK_CARD_SPECS,
	...PERK_REQUEST_CARD_SPECS,
	...PEOPLE_CARD_SPECS,
	...INVENTORY_CARD_SPECS,
	...SUGGESTION_CARD_SPECS,
};
