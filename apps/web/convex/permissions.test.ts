// @vitest-environment node
//
// Every public function keeps the tier set it had before the permission
// table existed (test-stubs/publicFunctionGates.json, recorded once). A new
// public function is listed in ADDED with the gate it must have.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { convexSources, scrub } from "../test-stubs/convexSources.ts";

import {
	CLI_STEP,
	CHAIN_METHODS,
	KIND_BUILDERS,
	PERMISSION_BUILDER,
} from "./lib/functionBuilders.ts";
import {
	isAllowed,
	PERMISSION_ENTRIES,
	PERMISSIONS,
} from "./lib/permissions.ts";

type Gate = string[] | "handler" | "public";

const RECORDED = JSON.parse(
	readFileSync(
		new URL("../test-stubs/publicFunctionGates.json", import.meta.url),
		"utf8"
	)
) as Partial<Record<string, Gate>>;

/** Recorded public functions deleted on purpose when legacy code retired. */
const RETIRED = new Set<string>([
	// legacy:start old-log-endpoints
	// legacy:replace "doorLog.ts:attempt",
	// legacy:replace "doorLog.ts:firstPageFloor",
	// legacy:replace "doorLog.ts:listBefore",
	// legacy:replace "doorLog.ts:listSince",
	// legacy:replace "perkRequests.ts:perkRequestHistory",
	// legacy:replace "personEvents.ts:listForPerson",
	// legacy:end old-log-endpoints
]);

/** Public functions added after the recording, with the gate each must have. */
const ADDED: Record<string, Gate> = {
	"chatSuggestions.ts:changeKind": ["admin", "board"],
	"chatSuggestions.ts:exportFeedback": ["admin", "board"],
	"chatSuggestions.ts:get": ["admin", "board"],
	"chatSuggestions.ts:pictureUrl": ["admin", "board"],
	"people.ts:listHosts": ["admin", "board"],
	"weather.ts:current": ["admin", "board", "core", "guest", "member"],
	"tasks.ts:updateMany": ["admin", "board", "core"],
	"tasks.ts:removeMany": ["admin", "board", "core"],
	"lifecycle.ts:transitionMany": ["admin", "board"],
	"applications.ts:decideMany": ["admin", "board"],
	"cli/login.ts:decide": ["admin", "board"],
	"cli/login.ts:forPage": ["admin", "board"],
	"cli/approvals.ts:decide": ["admin", "board"],
	"cli/approvals.ts:forPage": ["admin", "board"],
	"cli/approvals.ts:request": ["admin", "board"],
	"cli/approvals.ts:status": ["admin", "board"],
	"cli/manifest.ts:manifest": "public",
	"cli/resolve.ts:labels": "handler",
	"cli/resolve.ts:resolve": "handler",
	"cli/sessions.ts:mine": ["admin", "board"],
	"cli/sessions.ts:revoke": ["admin", "board"],
	"cli/sessions.ts:logout": ["admin", "board"],
	"door.ts:doorContacts": "handler",
	"door.ts:notRespondingDoors": "handler",
	"log.ts:attempt": "handler",
	"log.ts:entityLabel": ["admin", "board"],
	"log.ts:firstPageFloor": ["admin", "board"],
	"log.ts:forSubject": ["admin", "board"],
	"log.ts:listBefore": ["admin", "board"],
	"log.ts:listSince": ["admin", "board"],
	"log.ts:search": ["admin", "board"],
	"appViews.ts:activeBuilds": ["admin", "board"],
	"app.ts:minBuild": "public",
	// legacy:start old-log-endpoints
	// The old log reads, moved for builds from before the activity log; their
	// old paths re-export them with the same gates (`legacy/registry.ts`).
	"legacy/logCompat.ts:attempt": "handler",
	"legacy/logCompat.ts:firstPageFloor": ["admin", "board"],
	"legacy/logCompat.ts:listBefore": ["admin", "board"],
	"legacy/logCompat.ts:listForPerson": ["admin", "board"],
	"legacy/logCompat.ts:listSince": ["admin", "board"],
	"legacy/logCompat.ts:perkRequestHistory": ["admin", "board"],
	// legacy:end old-log-endpoints
};

/** The builder after `export const name =`: a permission chain (action,
 *  subject) or a publicEndpoint / gatedInHandler chain. */
const CHAIN = Object.values(CHAIN_METHODS).join("|");
const PERMISSION_CHAIN = String.raw`${PERMISSION_BUILDER}\(\s*"(\w+)"\s*\)\s*\.the\(\s*"(\w+)"\s*\)\s*${CLI_STEP}\.(?:${CHAIN})`;
const KIND_CHAIN = String.raw`(${KIND_BUILDERS.join("|")})\s*${CLI_STEP}\.(?:${CHAIN})`;

const EXPORT = new RegExp(
	String.raw`^export const (\w+)\s*(?::[^=\n]+)?=\s*(?:${PERMISSION_CHAIN}|${KIND_CHAIN})\(`,
	"gm"
);

const NOT_IN_TABLE = "<not in PERMISSIONS>";

function sorted(tiers: readonly string[]): string[] {
	return [...tiers].sort((first, second) => first.localeCompare(second));
}

function tableTiers(action: string, subject: string): readonly string[] {
	const table = PERMISSIONS as Record<
		string,
		Record<string, readonly string[] | undefined> | undefined
	>;
	return table[action]?.[subject] ?? [NOT_IN_TABLE];
}

/** The gate a publicEndpoint / gatedInHandler chain names. */
function kindGate(kind: string | undefined): Gate {
	return kind === "publicEndpoint" ? "public" : "handler";
}

function gateOf(match: RegExpMatchArray): Gate {
	const groups: (string | undefined)[] = [...match];
	const [, , action, subject, kind] = groups;
	return action === undefined || subject === undefined
		? kindGate(kind)
		: sorted(tableTiers(action, subject));
}

/** `export { a, b } from "./other.ts";`: a function path kept by re-export. */
const RE_EXPORT = /^export \{([^}]+)\} from "\.\/([^"]+)";/gm;

/** The gates `file` re-exports from `target`, keyed by `file`'s own path. */
function reExportedGates(
	gates: Record<string, Gate>,
	file: string,
	target: string,
	names: string
): Record<string, Gate> {
	const kept: Record<string, Gate> = {};
	for (const name of names.split(",").map((part) => part.trim())) {
		const key = `${target}:${name}`;
		if (Object.hasOwn(gates, key)) kept[`${file}:${name}`] = gates[key];
	}
	return kept;
}

/** `file:export` → gate, for every public export in `sources`. A re-exported
 *  function keeps its old path, so it carries the gate of its definition. */
function gatesIn(sources: ReadonlyMap<string, string>): Record<string, Gate> {
	const out: Record<string, Gate> = {};
	for (const [file, source] of sources) {
		if (file === "lib/functions.ts") continue;
		for (const match of source.matchAll(EXPORT))
			out[`${file}:${match[1]}`] = gateOf(match);
	}
	for (const [file, source] of sources)
		for (const [, names = "", target = ""] of source.matchAll(RE_EXPORT))
			Object.assign(out, reExportedGates(out, file, target, names));
	return out;
}

describe("public function gates", () => {
	const current = gatesIn(convexSources());

	it("every recorded public function keeps its gate", () => {
		const changed = Object.entries(RECORDED)
			.filter(([key]) => !RETIRED.has(key))
			.filter(
				([key, gate]) =>
					JSON.stringify(current[key]) !== JSON.stringify(gate)
			)
			.map(
				([key, gate]) =>
					`${key}: recorded ${JSON.stringify(gate)}, now ${JSON.stringify(current[key])}`
			);
		expect(changed).toEqual([]);
	});

	it("lists as RETIRED only recorded functions that are gone", () => {
		expect(
			[...RETIRED].filter((key) => key in current || !(key in RECORDED))
		).toEqual([]);
	});

	it("every public function added since the recording is listed in ADDED with its gate", () => {
		const added = Object.keys(current).filter((key) => !(key in RECORDED));
		expect(
			Object.fromEntries(added.map((key) => [key, current[key]]))
		).toEqual(ADDED);
	});

	it("every permission table entry gates at least one function", () => {
		const used = new Set<string>();
		for (const source of convexSources().values())
			for (const match of scrub(source, true).matchAll(
				/\bcan\(\s*"(\w+)"\s*\)\s*\.the\(\s*"(\w+)"\s*\)/g
			))
				used.add(`${match[1]}/${match[2]}`);
		const unused = PERMISSION_ENTRIES.map(
			(entry) => `${entry.action}/${entry.subject}`
		).filter((key) => !used.has(key));
		expect(unused).toEqual([]);
	});

	it("reads every kind of builder", () => {
		const sample = new Map([
			[
				"sample.ts",
				[
					`export const a = can("view").the("Tasks").asQuery({`,
					`export const b = publicEndpoint.asAction({`,
					`export const e = can("view").the("Nope").asQuery({`,
					`export const f = internalQuery({`,
					`export const g = gatedInHandler.asMutation({`,
					`export const h = can("manage")`,
					`	.the("Space")`,
					`	.asAction({`,
				].join("\n"),
			],
		]);
		expect(gatesIn(sample)).toEqual({
			"sample.ts:a": ["admin", "board", "core"],
			"sample.ts:b": "public",
			"sample.ts:e": [NOT_IN_TABLE],
			"sample.ts:g": "handler",
			"sample.ts:h": ["admin", "board"],
		});
	});
});

function askAboutAnUnknownSubject() {
	// @ts-expect-error -- "NotASubject" is not in SubjectOf<"manage">
	return isAllowed({ tier: "board" }).to("manage").the("NotASubject");
}

describe("isAllowed", () => {
	it("reads the permission table for a person's tier", () => {
		expect(isAllowed({ tier: "board" }).to("manage").the("Perks")).toBe(
			true
		);
		expect(isAllowed({ tier: "member" }).to("manage").the("Perks")).toBe(
			false
		);
	});

	it("rejects a subject outside the action at compile time", () => {
		expect(askAboutAnUnknownSubject).toBeTypeOf("function");
	});
});
