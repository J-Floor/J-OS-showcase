import { expect, test } from "vitest";

import type { Id } from "../../../convex/_generated/dataModel";

import { noteAuthor } from "./noteAuthor.ts";

const OLGA = "p1" as Id<"people">;

test("names the author the server resolved, even after they left", () => {
	expect(
		noteAuthor({ noteAuthorNames: { [OLGA]: "Olga Former" } }, OLGA)
	).toBe("Olga Former");
});

test("reads as Board for an authorless or erased author", () => {
	expect(noteAuthor({ noteAuthorNames: {} }, undefined)).toBe("Board");
	expect(noteAuthor({ noteAuthorNames: {} }, OLGA)).toBe("Board");
});
