// The held-card specs of the chat suggestion commands. A delete's card shows the kind of the
// suggestion it removes, read from the record at request time.
import type { HeldCardSpecs } from "../heldCard.ts";

export const SUGGESTION_CARD_SPECS: HeldCardSpecs = {
	"suggestions.approve": {},
	"suggestions.remove": { summary: ["kind"] },
};
