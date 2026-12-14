// The manifest's types. A leaf: it imports types only, and only from modules that import nothing heavy. The
// generated manifest (`manifest.generated.ts`) types itself from here, so every program that type-checks that
// file (the CLI's tests do) does not pull in the label and time modules behind `manifestBuild.ts`.

import type { CliSpec } from "../lib/cliSpec.ts";
import type { FieldKind } from "../lib/fieldPresentation.ts";

import type { CliModule } from "./modules.ts";
import type { ResolveTable, ResolveTableInfo } from "./resolveTables.ts";

export type ManifestCommand = CliSpec & {
	module: string;
	kind: "query" | "mutation" | "action";
	/** `"perks:decideRequest"`, the address ConvexHttpClient calls. */
	functionPath: string;
	/** The function's args validator, as `exportArgs()` gives it. */
	args: unknown;
};

/** How one named field reads: its kind, and for an enum field the label of each stored value. */
export type FieldPresentation = {
	kind: FieldKind;
	labels?: Readonly<Record<string, string>>;
};

export type Manifest = {
	version: string;
	minCliVersion: string;
	modules: CliModule[];
	commands: ManifestCommand[];
	/** Per resolve table: its noun and plural, sample names for help, and its list command. */
	tables: Record<ResolveTable, ResolveTableInfo>;
	/** The site's time zone (the server's SITE_TIMEZONE). The CLI prints and parses times in it. */
	siteTimeZone: string;
	/** How each named field reads, by field name. The CLI formats every value through it. */
	fields: Record<string, FieldPresentation>;
	/** What each approval tag means, for the CLI's help legend. */
	approvalTags: Record<string, string>;
};
