import { describe, expect, it } from "vitest";

import { needsApproval } from "../../lib/cliSpec.ts";
import { manifest } from "../manifest.generated.ts";

import { EVENT_CARD_SPECS } from "./events.ts";
import { INVENTORY_CARD_SPECS } from "./inventory.ts";
import { PEOPLE_CARD_SPECS } from "./people.ts";
import { PERK_REQUEST_CARD_SPECS } from "./perkRequests.ts";
import { PERK_CARD_SPECS } from "./perks.ts";
import { PROJECT_CARD_SPECS } from "./projects.ts";
import { SUGGESTION_CARD_SPECS } from "./suggestions.ts";
import { TASK_CARD_SPECS } from "./tasks.ts";

import { HELD_CARD_SPECS } from "./index.ts";

/** Every command the manifest says needs an approval, sorted. */
const APPROVAL_COMMANDS = manifest.commands
	.filter((command) => needsApproval(command))
	.map((command) => command.command)
	.sort();

describe("held-card specs", () => {
	it("has exactly the approval commands as keys, and no command in two modules", () => {
		expect(Object.keys(HELD_CARD_SPECS).sort()).toEqual(APPROVAL_COMMANDS);
		const modules = [
			TASK_CARD_SPECS,
			PROJECT_CARD_SPECS,
			EVENT_CARD_SPECS,
			PERK_CARD_SPECS,
			PERK_REQUEST_CARD_SPECS,
			PEOPLE_CARD_SPECS,
			INVENTORY_CARD_SPECS,
			SUGGESTION_CARD_SPECS,
		];
		const keys = modules.flatMap((specs) => Object.keys(specs));
		expect(new Set(keys).size).toBe(keys.length);
	});
});
