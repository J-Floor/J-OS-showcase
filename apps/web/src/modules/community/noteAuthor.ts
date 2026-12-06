import type { Doc, Id } from "../../../convex/_generated/dataModel";
import type { PersonRow } from "../../../convex/people.ts";

const BOARD = "Board";

/**
 * A board note's author for display: the name the server resolved
 * (`noteAuthorNames`), which stays after the author leaves the board. The
 * one migrated legacy note has no author, and an erased author has no name;
 * both read as "Board", as the old "[name]:" blob did when it said nothing.
 */
export function noteAuthor(
	person: Pick<PersonRow, "noteAuthorNames">,
	authorId: Id<"people"> | undefined
): string {
	return authorId === undefined
		? BOARD
		: (person.noteAuthorNames[authorId] ?? BOARD);
}

/** The most recent board note on a person, if there is one. */
export function latestNote(person: Pick<Doc<"people">, "board">) {
	return person.board?.noteLog?.at(-1);
}
