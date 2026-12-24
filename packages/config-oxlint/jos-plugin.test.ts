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
	rule = "no-hand-rolled-machine",
	options?: unknown
): Promise<Finding[]> {
	const command = oxlintCommand();
	if (command.isErr()) throw command.error;
	const configPath = join(folder, ".oxlintrc.json");
	writeFileSync(
		configPath,
		JSON.stringify({
			categories: { correctness: "off" },
			jsPlugins: [PLUGIN_PATH],
			rules: {
				[`jos/${rule}`]:
					options === undefined ? "error" : ["error", options],
			},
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

const MEDIA_RULE = "responsive-media";

/** One image or video by how it is written, and whether the rule reports it. */
const MEDIA: [name: string, source: string, isReported: boolean][] = [
	["bare", '<img src="/a.webp" alt="" />', true],
	["dynamic", '<img src={photo} alt="" />', true],
	["pictured", '<picture><img src="/a.webp" alt="" /></picture>', true],
	["vector", '<img src="/logo.svg" alt="" />', false],
	["filmed", "<video src={clip} muted />", true],
	["looping", '<LoopingVideo files={clip} poster="/p.webp" />', false],
	["component", '<Photo photo={photo} sizes="100vw" alt="" />', false],
];

describe("responsive-media", () => {
	test.each(MEDIA)("one that is %s", async (name, source, isReported) => {
		const file = `${name}-media.tsx`;
		writeFileSync(join(folder, file), `export const media = ${source};\n`);
		const findings = await lint([file], MEDIA_RULE);
		expect(findings.map((finding) => finding.code)).toEqual(
			isReported ? [`jos(${MEDIA_RULE})`] : []
		);
	});
});

const HIDDEN_ROLE_RULE = "no-hidden-role";
const HIDDEN_ROLE_ID = `jos(${HIDDEN_ROLE_RULE})`;
const ROLE_GROUPS = {
	roles: [
		{ values: ["dialog", "alertdialog"], message: "LISTED: use Dialog." },
	],
};
const SPREAD_TEXT = "Write the props out";
const NOT_FIXED_TEXT = "Give `role` fixed text";

/** Each refused form, with the text its message must hold. */
const HIDDEN_ROLE_REFUSED: [name: string, source: string, text: string][] = [
	["variable role", "<div role={kind} />", NOT_FIXED_TEXT],
	["template with a value", "<div role={`a${kind}`} />", NOT_FIXED_TEXT],
	["call result", "<div role={pick()} />", NOT_FIXED_TEXT],
	[
		"condition with a variable",
		'<div role={failed ? "alert" : kind} />',
		NOT_FIXED_TEXT,
	],
	[
		"and with a variable on the right",
		"<div role={ok && kind} />",
		NOT_FIXED_TEXT,
	],
	[
		"nullish with a variable",
		'<div role={kind ?? "status"} />',
		NOT_FIXED_TEXT,
	],
	["listed string", '<div role="dialog" />', "LISTED"],
	[
		"listed inside a condition",
		'<div role={a ? "status" : "dialog"} />',
		"LISTED",
	],
	["object role key", "<div {...{ role: kind }} />", NOT_FIXED_TEXT],
	["spread of a parameter", "<div {...props} />", SPREAD_TEXT],
	["spread of a member", "<div {...a.b} />", SPREAD_TEXT],
	["listed text with a type", '<div role={"dialog" as const} />', "LISTED"],
	["listed attr:role", '<div attr:role="dialog" />', "LISTED"],
	["attr:title", '<div attr:title="x" />', "Tooltip.Anchor"],
	[
		"title in a spread object",
		'<div {...{ title: "x" }} />',
		"Tooltip.Anchor",
	],
	["variable behind a check", "<div {...(isOpen && rest)} />", SPREAD_TEXT],
	[
		"spread condition with a parameter",
		"<div {...(ok ? { id: 1 } : props)} />",
		SPREAD_TEXT,
	],
	[
		"component role from the design system",
		'import { Card } from "@j-os/design-system";\nexport const x = <Card role={kind} />;',
		NOT_FIXED_TEXT,
	],
	[
		"listed role on a design-system component",
		'import { Card } from "@j-os/design-system";\nexport const x = <Card role="dialog" />;',
		"LISTED",
	],
	[
		"member of a design-system component",
		'import { Card } from "@j-os/design-system";\nexport const x = <Card.Root role="dialog" />;',
		"LISTED",
	],
	[
		"aliased design-system import",
		'import { Card as Panel } from "@j-os/design-system";\nexport const x = <Panel role="dialog" />;',
		"LISTED",
	],
	[
		"Ark subpath import",
		'import { Dialog } from "@ark-ui/solid/dialog";\nexport const x = <Dialog role={kind} />;',
		NOT_FIXED_TEXT,
	],
];

/** Each allowed form: the rule says nothing about it. */
const HIDDEN_ROLE_ALLOWED: [name: string, source: string][] = [
	["fixed attribute", '<div role="status" />'],
	["fixed expression", '<div role={"status"} />'],
	["fixed template", "<div role={`status`} />"],
	["undefined", "<div role={undefined} />"],
	["condition of fixed texts", '<div role={failed ? "alert" : "status"} />'],
	[
		"nested condition of fixed texts",
		'<div role={a ? (b ? "status" : "alert") : "status"} />',
	],
	["and with fixed right side", '<div role={ok && "status"} />'],
	[
		"fixed role on a design-system component",
		'import { Card } from "@j-os/design-system";\nexport const x = <Card role="status" />;',
	],
	[
		"component outside the design system",
		'import { AbilityProvider } from "./ability.tsx";\nexport const x = <AbilityProvider role="board" />;',
	],
	["fixed text with a type", '<div role={"status" as const} />'],
	[
		"typed condition",
		'<div role={(ok ? "status" : "alert") satisfies string} />',
	],
	["spread behind a check", '<div {...(isOpen && { "data-x": "" })} />'],
	["written-out spread without role", '<div {...{ "data-x": "" }} />'],
	[
		"imported spread",
		'import { morphTitle } from "./morph.ts";\nexport const x = <div {...morphTitle} />;',
	],
	["call spread", "<div {...morphPart(field)} />"],
	["call spread of a member", "<div {...rootProps()} />"],
	[
		"condition of allowed spreads",
		'import { a } from "./a.ts";\nexport const x = <div {...(ok ? a : { id: 1 })} />;',
	],
	[
		"spread on a design-system component",
		'import { Card } from "@j-os/design-system";\nexport const x = <Card {...props} />;',
	],
];

describe("no-hidden-role refuses", () => {
	test.each(HIDDEN_ROLE_REFUSED)("%s", async (name, source, text) => {
		const file = `hidden-${name.replaceAll(/\W+/g, "-")}.tsx`;
		writeFileSync(join(folder, file), `${source}\n`);
		const findings = await lint([file], HIDDEN_ROLE_RULE, ROLE_GROUPS);
		expect(findings.map((finding) => finding.code)).toEqual([
			HIDDEN_ROLE_ID,
		]);
		expect(findings[0]?.message).toContain(text);
	});
});

describe("no-hidden-role allows", () => {
	test.each(HIDDEN_ROLE_ALLOWED)("%s", async (name, source) => {
		const file = `allowed-${name.replaceAll(/\W+/g, "-")}.tsx`;
		writeFileSync(join(folder, file), `${source}\n`);
		expect(await lint([file], HIDDEN_ROLE_RULE, ROLE_GROUPS)).toEqual([]);
	});
});
