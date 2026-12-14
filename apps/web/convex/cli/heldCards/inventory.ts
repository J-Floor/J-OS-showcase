// The held-card spec of each inventory command that shows a card: a delete shows the field that
// names what it removes, read from the record at request time.
import type { HeldCardSpecs } from "../heldCard.ts";

export const INVENTORY_CARD_SPECS: HeldCardSpecs = {
	"inventory.remove-item": {
		summary: ["typeId"],
		summaryTables: { typeId: "itemTypes" },
	},
	"inventory.remove-item-type": {
		summary: ["categoryId"],
		summaryTables: { categoryId: "itemCategories" },
	},
	"inventory.remove-category": { summary: ["name"] },
};
