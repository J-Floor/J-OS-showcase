// The held-card spec of each task command. A create or an update shows the fields its call names,
// and a delete shows the due date of each task it removes.
import type { HeldCardSpecs } from "../heldCard.ts";

export const TASK_CARD_SPECS: HeldCardSpecs = {
	"tasks.create": {},
	"tasks.update": {},
	"tasks.remove": { summary: ["dueDate"] },
	"tasks.remove-many": { summary: ["dueDate"] },
};
