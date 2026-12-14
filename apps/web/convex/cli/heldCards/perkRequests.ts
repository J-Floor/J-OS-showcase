// The held-card spec of the perk request commands. Both use the defaults: a request is a create
// (its perk and note), and a decision is an update of the record's status.
import type { HeldCardSpecs } from "../heldCard.ts";

export const PERK_REQUEST_CARD_SPECS: HeldCardSpecs = {
	"perks.request": {},
	"perks.decide": {},
};
