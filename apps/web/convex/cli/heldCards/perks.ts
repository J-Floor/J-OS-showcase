// The held-card spec of the perk commands. A create shows every field it passes; a delete shows the
// summary the board needs to know which perk goes.
import type { HeldCardSpecs } from "../heldCard.ts";

export const PERK_CARD_SPECS: HeldCardSpecs = {
	"perks.create": {},
	"perks.delete": { summary: ["validUntil"] },
};
