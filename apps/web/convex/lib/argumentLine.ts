// One argument of a held call as an approval shows it: the line the CLI prints and the approve page
// renders. The server builds it at request time and stores it on the approval item, so the page shows
// what the board member was shown in the CLI, including the value the record held then.
import { type Infer, v } from "convex/values";

/** How a value reads: a time, a date, a zoned time, an enum (with its label), a person (with
 *  its name), a referenced record's name, or plain text. The field map sets it per field name. */
export const LINE_KINDS = [
	"time",
	"date",
	"zoned",
	"enum",
	"person",
	"id",
	"text",
] as const;
export type LineKind = (typeof LINE_KINDS)[number];

const argumentLineValidator = v.object({
	/** The arg's name, as the call sent it. */
	key: v.string(),
	/** The arg's stem (`eventId` reads `event`), or the entity noun for a bare `id`. */
	label: v.string(),
	kind: v.union(...LINE_KINDS.map((kind) => v.literal(kind))),
	/** Display text: names for id args, labels for enums, formatted times, raw text otherwise. */
	value: v.string(),
	/** A person line: the name of each person the value names, for the approve page's avatar. */
	people: v.optional(v.array(v.string())),
	/** Stored by requests made before `people`; no request writes it now. Kept so rows already stored still validate. */
	initials: v.optional(v.string()),
	/** An update line: the value the record held when the request was made, in the same form. */
	before: v.optional(v.string()),
	/** A value the call did not pass, shown with the call's declared default. */
	isDefault: v.boolean(),
	/** The value is a block: over the length limit, or with a newline. */
	isLong: v.boolean(),
});
export type ArgumentLine = Infer<typeof argumentLineValidator>;
