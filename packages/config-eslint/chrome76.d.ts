import type { Linter } from "eslint";

/** A DOM API the TV lacks, with the runtime owners the test setup removes it from. */
export const chrome76DomApis: readonly {
	object?: string;
	property: string;
	owners: readonly string[];
	message: string;
}[];

export const chrome76Config: Linter.Config[];
