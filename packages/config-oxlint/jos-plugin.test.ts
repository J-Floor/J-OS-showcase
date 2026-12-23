/**
 * Tests the `jos` oxlint plugin's rules. Each fixture
 * is written to a temporary folder, linted by the installed oxlint with a
 * config that loads jos-plugin.ts, and the JSON findings are checked.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { oxlintCommand } from "../lint-typed/src/oxlint.ts";

const PLUGIN_PATH = join(import.meta.dir, "jos-plugin.ts");
const RULE_CODE = "jos(no-hand-rolled-machine)";

/** One oxlint JSON diagnostic, reduced to the fields the tests read. */
type Finding = { code: string; message: string; filename: string };

const EVENTS = `export type DemoEvent<Row = unknown> =
	| { type: "open"; row: Row }
	| { type: "close" };
`;

/** Each positive fixture holds exactly one hand-rolled dispatch. */
const POSITIVE: Record<string, string> = {
	"switch.ts": `import type { DemoEvent } from "./events.ts";

export function label(event: DemoEvent): string {
	switch (event.type) {
		case "open":
			return "open";
		default:
			return "closed";
	}
}
`,
	"equality.ts": `import type { DemoEvent } from "./events.ts";

export const isOpen = (event: DemoEvent): boolean => event.type === "open";
`,
	"inequality.ts": `import type { DemoEvent } from "./events.ts";

export const isClosed = (event: DemoEvent): boolean => event.type !== "open";
`,
	"table.ts": `import type { DemoEvent } from "./events.ts";

const LABELS = { open: "Open", close: "Closed" } as const;

export function text(event: DemoEvent): string {
	return LABELS[event.type];
}
`,
	"extract.ts": `import type { DemoEvent } from "./events.ts";

export function isOpen(event: Extract<DemoEvent, { type: "open" }>): boolean {
	return event.type === "open";
}
`,
	"generic.ts": `import type { DemoEvent } from "./events.ts";

export function isOpen(event: DemoEvent<string>): boolean {
	return event.type === "open";
}
`,
	"readonly.ts": `import type { DemoEvent } from "./events.ts";

export function label(event: Readonly<DemoEvent>): string {
	switch (event.type) {
		case "open":
			return "open";
		default:
			return "closed";
	}
}
`,
	"defaulted.ts": `import type { DemoEvent } from "./events.ts";

export function isOpen(event: DemoEvent = { type: "close" }): boolean {
	return event.type === "open";
}
`,
	"nullable.ts": `import type { DemoEvent } from "./events.ts";

export function isOpen(event: DemoEvent | undefined): boolean {
	return event?.type === "open";
}
`,
	"optional-switch.ts": `import type { DemoEvent } from "./events.ts";

export function label(event: DemoEvent | undefined): string {
	switch (event?.type) {
		case "open":
			return "open";
		default:
			return "closed";
	}
}
`,
	"optional-equality.ts": `import type { DemoEvent } from "./events.ts";

export function isOpen(event: DemoEvent): boolean {
	return event?.type === "open";
}
`,
	"namespace.ts": `import type * as door from "./door.ts";

export function isOpen(event: door.DemoEvent): boolean {
	return event.type === "open";
}
`,
	"destructured-param.ts": `import type { DemoEvent } from "./events.ts";

export function label({ type }: DemoEvent): string {
	switch (type) {
		case "open":
			return "open";
		default:
			return "closed";
	}
}
`,
	"destructured-const.ts": `import type { DemoEvent } from "./events.ts";

export function isOpen(event: DemoEvent): boolean {
	const { type } = event;
	return type === "open";
}
`,
	"renamed-destructure.ts": `import type { DemoEvent } from "./events.ts";

export function isOpen(event: DemoEvent): boolean {
	const { type: kind } = event;
	return kind === "open";
}
`,
	"derived-const.ts": `import type { DemoEvent } from "./events.ts";

export function label(event: DemoEvent): string {
	const kind = event.type;
	switch (kind) {
		case "open":
			return "open";
		default:
			return "closed";
	}
}
`,
	"interface.ts": `interface DemoEvent {
	type: "open" | "close";
}

export function isOpen(event: DemoEvent): boolean {
	return event.type === "open";
}
`,
	"local-alias.ts": `type DemoEvent = { type: "open" } | { type: "close" };

export function isOpen(event: DemoEvent): boolean {
	return event.type === "open";
}
`,
	"closure.ts": `import type { DemoEvent } from "./events.ts";

export function watch(event: DemoEvent): () => string {
	return () => {
		switch (event.type) {
			case "open":
				return "open";
			default:
				return "closed";
		}
	};
}
`,
	"view.tsx": `import type { DemoEvent } from "./events.ts";

export function Label(event: DemoEvent) {
	return <span>{event.type === "open" ? "Open" : "Closed"}</span>;
}
`,
};

/** No fixture here may produce a finding. */
const NEGATIVE: Record<string, string> = {
	"keyboard.ts": `export function isEnter(event: KeyboardEvent): boolean {
	return event.type === "keydown";
}
`,
	"solid.ts": `import type { SolidEvent } from "solid-js";

export function label(event: SolidEvent): number {
	switch (event.type) {
		case "a":
			return 1;
		default:
			return 0;
	}
}
`,
	"not-event.ts": `import type { DemoInput } from "./events.ts";

export function isOpen(input: DemoInput): boolean {
	return input.type === "open";
}
`,
	"passed-on.ts": `import type { DemoEvent } from "./events.ts";

export function show(event: DemoEvent): string {
	return describe(event.type);
}

function describe(kind: string): string {
	return kind;
}
`,
	"callback-shadow.ts": `import type { DemoEvent } from "./events.ts";

export function count(event: DemoEvent, rows: { type: string }[]): number {
	return rows.filter((event) => event.type === "x").length + (event ? 1 : 0);
}
`,
	"block-shadow.ts": `import type { DemoEvent } from "./events.ts";

export function run(event: DemoEvent): boolean {
	{
		const event = other();
		return event.type === "x";
	}
}

function other(): { type: string } {
	return { type: "x" };
}
`,
	"renamed-import.ts": `import type { DemoEvent as Renamed } from "./events.ts";

export function isOpen(event: Renamed): boolean {
	return event.type === "open";
}
`,
	"includes.ts": `import type { DemoEvent } from "./events.ts";

export function isOpen(event: DemoEvent, open: string[]): boolean {
	return open.includes(event.type);
}
`,
	"bracket-type.ts": `import type { DemoEvent } from "./events.ts";

export function isOpen(event: DemoEvent): boolean {
	return event["type"] === "open";
}
`,
};

let folder = "";

/** Lints `files` (names in the folder) with one rule and returns oxlint's
 *  JSON findings. */
async function lint(
	files: string[],
	rule = "no-hand-rolled-machine"
): Promise<Finding[]> {
	const command = oxlintCommand();
	if (command.isErr()) throw command.error;
	const configPath = join(folder, ".oxlintrc.json");
	writeFileSync(
		configPath,
		JSON.stringify({
			categories: { correctness: "off" },
			jsPlugins: [PLUGIN_PATH],
			rules: { [`jos/${rule}`]: "error" },
		})
	);
	const proc = Bun.spawn({
		cmd: [...command.value, "-c", configPath, "-f", "json", ...files],
		cwd: folder,
		stdout: "pipe",
		stderr: "pipe",
	});
	const stdout = await new Response(proc.stdout).text();
	const stderr = await new Response(proc.stderr).text();
	await proc.exited;
	let report: { diagnostics: Finding[] };
	try {
		report = JSON.parse(stdout) as { diagnostics: Finding[] };
	} catch {
		throw new Error(
			`oxlint output is not JSON.\nstdout:\n${stdout}\nstderr:\n${stderr}`
		);
	}
	return report.diagnostics;
}

beforeAll(() => {
	folder = mkdtempSync(join(tmpdir(), "jos-plugin-"));
	writeFileSync(join(folder, "events.ts"), EVENTS);
	const fixtures = { ...POSITIVE, ...NEGATIVE };
	for (const [name, source] of Object.entries(fixtures)) {
		writeFileSync(join(folder, name), source);
	}
});

afterAll(() => {
	if (folder !== "") rmSync(folder, { recursive: true, force: true });
});

describe("no-hand-rolled-machine reports", () => {
	for (const name of Object.keys(POSITIVE)) {
		test(`${name} is reported once, naming its event type`, async () => {
			const findings = await lint([name]);
			expect(findings.map((finding) => finding.code)).toEqual([
				RULE_CODE,
			]);
			expect(findings[0]?.message).toContain("DemoEvent");
		});
	}

	test("a namespace-qualified event is named with its namespace", async () => {
		const findings = await lint(["namespace.ts"]);
		expect(findings[0]?.message).toContain("door.DemoEvent");
	});
});

describe("no-hand-rolled-machine ignores", () => {
	for (const name of Object.keys(NEGATIVE)) {
		test(`${name} is not reported`, async () => {
			expect(await lint([name])).toEqual([]);
		});
	}
});

const OUR_CODE_RULE = "test-names-our-code";

/** Test files by what they bring in, and whether that is our code. */
const TEST_IMPORTS: [name: string, source: string, isOurCode: boolean][] = [
	["a-module", 'import { add } from "../lib/add.ts";', true],
	["a-package", 'import { ok } from "@j-os/result";', true],
	["a-lazy-module", 'const page = () => import("./page.tsx");', true],
	["a-glob", 'const files = import.meta.glob("./*.ts");', true],
	["files", 'import { readFileSync } from "node:fs";', true],
	["a-command", 'import { spawnSync } from "node:child_process";', true],
	["a-library", 'import { Dialog } from "@ark-ui/solid";', false],
	["a-helper", 'import { seed } from "../test-stubs/seed.ts";', false],
	["nothing", "const three = 1 + 2;", false],
];

describe("test-names-our-code", () => {
	test.each(TEST_IMPORTS)(
		"a test file with %s",
		async (name, source, isOurCode) => {
			const file = `${name}.test.ts`;
			writeFileSync(join(folder, file), `${source}\n`);
			const findings = await lint([file], OUR_CODE_RULE);
			expect(findings.map((finding) => finding.code)).toEqual(
				isOurCode ? [] : [`jos(${OUR_CODE_RULE})`]
			);
		}
	);
});

const IMG_RULE = "responsive-img";

/** One image by how it is written, and the word its finding carries, if any. */
const IMAGES: [name: string, source: string, finding: string | undefined][] = [
	["bare", '<img src="/a.webp" alt="" loading="lazy" />', "srcset"],
	["dynamic", '<img src={photo} alt="" loading="lazy" />', "srcset"],
	["unloaded", '<picture><img src="/a.webp" alt="" /></picture>', "loading="],
	[
		"complete",
		'<picture><img src="/a.webp" alt="" loading="lazy" /></picture>',
		undefined,
	],
	["vector", '<img src="/logo.svg" alt="" />', undefined],
];

describe("responsive-img", () => {
	test.each(IMAGES)("an image that is %s", async (name, source, finding) => {
		const file = `${name}-img.tsx`;
		writeFileSync(join(folder, file), `export const image = ${source};\n`);
		const findings = await lint([file], IMG_RULE);
		const messages = findings.map(({ message }) => message);
		expect(messages).toHaveLength(finding === undefined ? 0 : 1);
		expect(messages[0] ?? "").toContain(finding ?? "");
	});
});
