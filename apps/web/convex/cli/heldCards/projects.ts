// The held-card spec of each project command. A create or update shows the fields it passed; a
// remove shows the dates the project ran between.
import type { HeldCardSpecs } from "../heldCard.ts";

export const PROJECT_CARD_SPECS: HeldCardSpecs = {
	"projects.create": {},
	"projects.update": {},
	"projects.remove": { summary: ["startDate", "endDate"] },
};
