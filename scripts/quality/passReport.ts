/**
 * What a full pass found, from its journal: how well each module is tested,
 * and which tests never noticed a change.
 */
import { compareCodeUnits } from "../sort.ts";

import type { Verdict } from "./mutants.ts";

/** One judged change, as a line of the journal. */
export type Entry = {
	/** The workspace package, from the root. */
	workspace: string;
	id: string;
	/** From the workspace package. */
	file: string;
	line: number;
	/** What the change replaces, and with what. */
	change: string;
	verdict: Verdict;
	/** The tests that noticed: `<test file> > <full name>`. */
	noticedBy: string[];
};

/** A test that ran on changes to the module it belongs to. */
export type OwnTest = { name: string; workspace: string; module: string };

const PERCENT = 100;
const TABLE_ROWS = 60;

function byFile(entries: readonly Entry[]): Map<string, Entry[]> {
	return Map.groupBy(entries, (entry) => `${entry.workspace}/${entry.file}`);
}

function countOf(entries: readonly Entry[], verdict: Verdict): number {
	return entries.filter((entry) => entry.verdict === verdict).length;
}

/** The tests that noticed no change, though their module was changed. A
 *  candidate to read, not a verdict: a test may guard another module. */
export function silentTests(
	entries: readonly Entry[],
	ownTests: readonly OwnTest[]
): OwnTest[] {
	const heard = new Set(
		entries.flatMap((entry) =>
			entry.noticedBy.map((name) => `${entry.workspace} ${name}`)
		)
	);
	const judged = new Set(
		entries
			.filter((entry) => entry.verdict !== "error")
			.map((entry) => `${entry.workspace}/${entry.file}`)
	);
	return ownTests.filter(
		(test) =>
			judged.has(`${test.workspace}/${test.module}`) &&
			!heard.has(`${test.workspace} ${test.name}`)
	);
}

/** The report as Markdown. */
export function summaryOf(
	entries: readonly Entry[],
	ownTests: readonly OwnTest[],
	untested: readonly string[]
): string {
	const killed = countOf(entries, "killed");
	const survived = countOf(entries, "survived");
	const rows = [...byFile(entries)]
		.map(([file, all]) => ({
			file,
			missed: countOf(all, "survived"),
			judged: countOf(all, "survived") + countOf(all, "killed"),
		}))
		.filter((row) => row.missed > 0)
		.toSorted(
			(left, right) =>
				right.missed - left.missed ||
				compareCodeUnits(left.file, right.file)
		);
	const silent = silentTests(entries, ownTests);
	const share = Math.round(
		(killed * PERCENT) / Math.max(1, killed + survived)
	);
	return [
		"# Full mutation pass",
		"",
		`${entries.length} changes: ${killed} noticed, ${survived} missed (${share}% noticed), ${countOf(entries, "timeout")} timed out, ${countOf(entries, "error")} not valid code or not loadable.`,
		"",
		`## Modules with the most missed changes (${rows.length} in all)`,
		"",
		"| Module | Missed | Judged |",
		"| --- | --- | --- |",
		...rows
			.slice(0, TABLE_ROWS)
			.map((row) => `| ${row.file} | ${row.missed} | ${row.judged} |`),
		"",
		`## Tests that noticed nothing (${silent.length})`,
		"",
		"Read each one before you delete it: it may guard another module.",
		"",
		...silent.map((test) => `- ${test.workspace}/${test.name}`),
		"",
		`## Modules that no test names (${untested.length})`,
		"",
		...untested.map((file) => `- ${file}`),
		"",
	].join("\n");
}
