// The held-card specs of the event commands. A card reads only the fields a call names (or the spec
// names), never the whole event.
import type { HeldCardSpecs } from "../heldCard.ts";

export const EVENT_CARD_SPECS: HeldCardSpecs = {
	"events.create": {},
	"events.update": {},
	"events.delete": { summary: ["startsAtLocal", "endsAtLocal"] },
	// The target is the suggestion's id, not an event: the default update path shows the event
	// fields the call passes (the suggestion holds none of them), with no before values.
	"suggestions.approve-event": {},
};
