/**
 * Rewrites a test file so that one load of it serves many changes: its tests
 * stand in a loop, one turn per change. Imports, mocks, helpers and hooks stay
 * where they are and run once; only the tests repeat.
 */
import { parseSync } from "vite";

type Statement = { type: string; start: number; end: number };

/** A statement that makes tests: `test(…)`, `describe.each(…)(…)`, or a loop
 *  or a condition around one. */
const MAKES_TESTS = /^(?:test|it|describe)\b/;
const HOLDS_TESTS = /\b(?:test|it|describe)(?:\.\w+)*\s*\(/;
const AROUND_TESTS = new Set([
	"BlockStatement",
	"ForInStatement",
	"ForOfStatement",
	"ForStatement",
	"IfStatement",
]);
const MARK = "@@";

/** A turn with no change on, before the others: code that loads in the first
 *  test must load unchanged. */
export const WARM_UP = "warm";
/** The same after the others: it tells whether they left something behind. */
export const CONTROL = "none";
/** The last test of a turn: it fails when no test ran the change. */
export const HIT = "@@hit";

/** A turn of the loop: a change, and the full names of the tests to run. */
export type Turn = {
	id: string;
	tests: string[];
	/** One failed test is enough: the rest of the turn is skipped. */
	isStoppingEarly?: boolean;
};

function isLooped(source: string, statement: Statement): boolean {
	const text = source.slice(statement.start, statement.end);
	return (
		(statement.type === "ExpressionStatement" && MAKES_TESTS.test(text)) ||
		(AROUND_TESTS.has(statement.type) && HOLDS_TESTS.test(text))
	);
}

/** The file with its tests in a loop over the turns, or nothing when it does
 *  not parse. The rest keeps its place, so that stack lines stay close. */
export function looped(
	file: string,
	source: string,
	turns: readonly Turn[]
): string | undefined {
	const { program, errors } = parseSync(file, source);
	if (errors.length > 0) return undefined;
	const statements = program.body as Statement[];
	const tests = statements.filter((one) => isLooped(source, one));
	let rest = "";
	let position = 0;
	for (const { start, end } of tests) {
		rest += source.slice(position, start);
		position = end;
	}
	rest += source.slice(position);
	const body = tests
		.map(({ start, end }) => source.slice(start, end))
		.join("\n");
	const ids = JSON.stringify(turns.map(({ id }) => id));
	return `${rest}
import { describe as __turn, test as __lastOfTurn } from "vitest";
for (const __id of ${ids}) __turn("${MARK}" + __id, () => {
${body}
__lastOfTurn("${HIT}", () => {
	if (!globalThis.__hits?.has(__id)) throw new Error("not run");
});
});
`;
}

/** The module such a copy imports first: before each test it switches the
 *  turn's change on, and skips the tests that the turn does not name. */
export function turnSwitch(turns: readonly Turn[]): string {
	const wanted = Object.fromEntries(
		turns.map(({ id, tests }) => [id, tests])
	);
	const stopping = turns
		.filter(({ isStoppingEarly }) => isStoppingEarly === true)
		.map(({ id }) => id);
	return `
import { beforeEach } from "vitest";
const stopping = new Set(${JSON.stringify(stopping)});
const failed = new Set();
const wanted = new Map(
	Object.entries(${JSON.stringify(wanted)}).map(([id, tests]) => [id, new Set(tests)])
);
beforeEach(({ task, skip, onTestFailed }) => {
	const name = task.fullTestName;
	const end = name.indexOf(" > ");
	const id = name.slice(${MARK.length}, end);
	const test = name.slice(end + 3);
	if (test !== "${HIT}" && !wanted.get(id)?.has(test)) skip();
	if (test !== "${HIT}" && stopping.has(id) && failed.has(id)) skip();
	onTestFailed(() => {
		failed.add(id);
	});
	globalThis.__mutant = id;
});
`;
}

/** Splits the titles around a test into its turn and its name in the file. */
export function turnOf(
	titles: readonly string[]
): { id: string; name: string } | undefined {
	const [first = "", ...names] = titles;
	return first.startsWith(MARK)
		? { id: first.slice(MARK.length), name: names.join(" > ") }
		: undefined;
}
