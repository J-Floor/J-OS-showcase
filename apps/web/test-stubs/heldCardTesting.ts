// The backend and manifest lookup the held-card tests share (convex/cli/heldCards, convex/cli/approvals).
// It lives outside convex/ so no test helper ships in the Convex bundle.
import { convexTest, type TestConvex } from "convex-test";

import {
	type ApprovalCommand,
	commandEntry,
} from "../convex/cli/commandRegistry.ts";
import schema from "../convex/schema.ts";

// convex-test wants module paths from convex/. The glob from here reaches every file of convex/ as "./x.ts".
const modules = Object.fromEntries(
	Object.entries(import.meta.glob("../convex/**/*.*s")).map(([path, load]) => [
		path.replace(/^\.\.\/convex\//, "./"),
		load,
	])
);

type HeldCardBackend = TestConvex<typeof schema>;

/** A fresh convex-test backend with the whole of convex/ loaded. */
export function asBackend(): HeldCardBackend {
	return convexTest(schema, modules);
}

/** The real manifest entry of a command; a missing entry fails the test at once. */
export function entryOf(command: string): ApprovalCommand {
	const entry = commandEntry(command);
	if (entry === undefined)
		throw new Error(`no manifest entry for ${command}`);
	return entry;
}

/** The declared args of a hand-built entry: each name, with no validator. */
export function declaring(...names: string[]): Record<string, undefined> {
	return Object.fromEntries(names.map((name) => [name, undefined]));
}
