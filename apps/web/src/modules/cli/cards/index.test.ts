// @vitest-environment happy-dom
import { describe, expect, test } from "vitest";

import { manifest } from "../../../../convex/cli/manifest.generated.ts";
import { needsApproval } from "../../../../convex/lib/cliSpec.ts";
import { loadCommunityCliCards } from "../../community/entity.ts";
import { loadEventCliCards } from "../../events/entity.ts";
import { loadInventoryCliCards } from "../../inventory/entity.ts";
import { loadPerksCliCards } from "../../perks/entity.ts";
import { loadTasksCliCards } from "../../tasks/entity.ts";

import { loadCliCards } from "./index.ts";

/** Every command the manifest says needs an approval, sorted. */
const APPROVAL_COMMANDS = manifest.commands
	.filter((command) => needsApproval(command))
	.map((command) => command.command)
	.sort();

describe("CLI approval cards", () => {
	test("has exactly the approval commands as keys, each a component", async () => {
		const cards = await loadCliCards();
		expect(Object.keys(cards).sort()).toEqual(APPROVAL_COMMANDS);
		for (const command of APPROVAL_COMMANDS)
			expect(typeof cards[command]).toBe("function");
	});

	test("no command is defined by two modules, so the merge drops none", async () => {
		const modules = await Promise.all([
			loadTasksCliCards(),
			loadEventCliCards(),
			loadPerksCliCards(),
			loadCommunityCliCards(),
			loadInventoryCliCards(),
			import("../../../shared/chatSuggestions/cli/suggestionCliCards.tsx").then(
				(module) => module.SUGGESTION_CLI_CARDS
			),
		]);
		const keys = modules.flatMap((cards) => Object.keys(cards));
		expect(new Set(keys).size).toBe(keys.length);
	});
});
