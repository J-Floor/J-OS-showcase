/**
 * The pure part of the mutation scripts: which tests can see a module, and what
 * a test run says about a change to it.
 */
import path from "node:path";

import { compareCodeUnits } from "../sort.ts";

const EXTENSION = /\.tsx?$/;
const TEST_FILE = /\.test\.tsx?$/;
const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;
const CONVEX_ROOT = "convex/";

/** The stages of modules whose tests cannot be found by name: nothing names
 *  `authGuard`, which every backend function goes through, and most page tests
 *  name `ability` only to render as some role. */
export const CHOSEN_STAGES: ReadonlyMap<string, string[][]> = new Map([
	[
		"convex/lib/authGuard.ts",
		[
			["convex/functions.test.ts", "convex/permissions.test.ts"],
			[
				"convex/projects.test.ts",
				"convex/security.invariants.test.ts",
				"convex/tasks.test.ts",
			],
		],
	],
	[
		"src/lib/ability.tsx",
		[["src/lib/ability.test.tsx", "src/lib/ability.table.test.ts"]],
	],
]);

/** One planned change, as `fallow mutation --plan` lists it. Spans count bytes. */
export type Mutant = {
	mutant_id: string;
	file: string;
	line: number;
	column: number;
	operator: string;
	span: [number, number];
	change: { from: string; to: string };
	disposition: string;
};

/** What one test run says about the code it ran on. */
export type Verdict = "killed" | "survived" | "timeout" | "error";

/** The part of the runner's JSON report that a verdict needs. */
export type TestReport = {
	testResults: {
		/** The path of the test file. */
		name: string;
		status: string;
		startTime: number;
		endTime: number;
		/** Why the file failed outside its tests, such as at import. */
		message?: string;
		assertionResults: {
			ancestorTitles: string[];
			fullName: string;
			title: string;
			status: string;
			duration?: number | null;
			failureMessages: string[];
		}[];
	}[];
};

export type RunOutcome = {
	isTimedOut: boolean;
	exitCode: number | null;
	/** Undefined when the runner wrote none. */
	report: TestReport | undefined;
};

export type TestSource = { file: string; source: string };

/** The mutants to run, in an order that ignores their place in the file, so
 *  that a run cut by its time budget is still a fair sample. */
export function runnable(mutants: readonly Mutant[]): Mutant[] {
	return mutants
		.filter((mutant) => mutant.disposition === "planned")
		.toSorted((left, right) =>
			compareCodeUnits(left.mutant_id, right.mutant_id)
		);
}

/** Matches an import of the module, or a call to it through Convex's `api`. */
function mentionOf(module: string): RegExp {
	const bare = module.replace(EXTENSION, "");
	const name = path.basename(bare).replaceAll(REGEX_SPECIAL, String.raw`\$&`);
	const imported = String.raw`/${name}(?:\.[jt]sx?)?["']`;
	if (!bare.startsWith(CONVEX_ROOT)) return new RegExp(imported);
	const reference = bare
		.slice(CONVEX_ROOT.length)
		.split("/")
		.map((part) => part.replaceAll(REGEX_SPECIAL, String.raw`\$&`))
		.join(String.raw`\.`);
	return new RegExp(
		String.raw`${imported}|\b(?:api|internal)\.${reference}\b`
	);
}

/** Whether `file` is the module's own test: next to it, under its name. */
export function isOwnTest(module: string, file: string): boolean {
	const bare = module.replace(EXTENSION, "");
	return TEST_FILE.test(file) && file.startsWith(`${bare}.`);
}

/**
 * The tests that name the module, in the two stages they run in: its own test
 * file first, which kills most mutants, then the others for what is left.
 * A test that reaches the module only through other code is in neither, unless
 * `CHOSEN_STAGES` lists it.
 */
export function testStages(
	module: string,
	tests: readonly TestSource[]
): string[][] {
	const chosen = CHOSEN_STAGES.get(module);
	if (chosen !== undefined) return chosen;
	const mention = mentionOf(module);
	const own = tests.filter((test) => isOwnTest(module, test.file));
	const others = tests.filter(
		(test) => !isOwnTest(module, test.file) && mention.test(test.source)
	);
	return [own, others]
		.map((stage) => stage.map((test) => test.file))
		.filter((stage) => stage.length > 0);
}

export type TestResult =
	TestReport["testResults"][number]["assertionResults"][number];

/**
 * The tests a change made fail, by file. A file with several tests that all
 * failed is left out: that change breaks the module as a whole (a component
 * that renders nothing), so failing on it proves nothing about one test.
 */
export function provenTests(
	report: TestReport | undefined
): { file: string; test: TestResult }[] {
	return (report?.testResults ?? []).flatMap((file) => {
		const ran = file.assertionResults.filter(
			(test) => test.status === "passed" || test.status === "failed"
		);
		const failed = ran.filter((test) => test.status === "failed");
		if (ran.length > 1 && failed.length === ran.length) return [];
		return failed.map((test) => ({ file: file.name, test }));
	});
}

function hasFailure(report: TestReport | undefined): boolean {
	return (
		report?.testResults.some((file) =>
			file.assertionResults.some((test) => test.status === "failed")
		) ?? false
	);
}

/** Reads a run. Failing without a failed test means the code did not load. */
export function verdictOf(outcome: RunOutcome): Verdict {
	if (outcome.isTimedOut) return "timeout";
	if (hasFailure(outcome.report)) return "killed";
	return outcome.exitCode === 0 && outcome.report !== undefined
		? "survived"
		: "error";
}

const EXCERPT_LENGTH = 60;

/** The first line of what a change replaces, and what it puts there. */
export function describeChange(source: Buffer, mutant: Mutant): string {
	const [excerpt = ""] = source
		.subarray(...mutant.span)
		.toString()
		.trim()
		.split("\n");
	const to = mutant.change.to === "" ? "nothing" : `\`${mutant.change.to}\``;
	return `\`${excerpt.slice(0, EXCERPT_LENGTH)}\` to ${to}`;
}
