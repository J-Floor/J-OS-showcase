// Every command the web manifest publishes must parse: its flags are read from the args validator, and
// each member of every union it takes must be typeable. The manifest is read from the web's generated file.
import { describe, expect, it } from "vitest";

import { manifest } from "../../web/convex/cli/manifest.generated.ts";
import { type ArgumentSpec, argumentSpecs, parseCall } from "./flags.ts";

const ID_SAMPLE = "k57example000000000000000000000";
/** An instant for `--until`: the flag takes an ISO date-time with its offset. */
const UNTIL_TEXT = "2027-01-15T10:00:00+01:00";
const UNTIL_MS = Date.parse(UNTIL_TEXT);
const SAMPLES: Partial<Record<ArgumentSpec["kind"], string>> = {
	string: "some text",
	id: ID_SAMPLE,
	number: "3",
	date: "2026-12-31",
	time: "2026-12-17T18:00:00+01:00",
	zoned: "2026-12-17 18:00",
	json: "{}",
};

/** A sample text the flag takes. A list repeats its element's sample. */
function sampleOf(spec: ArgumentSpec): string {
	if (spec.kind === "choice") return spec.choices?.[0] ?? "";
	if (spec.kind === "list") return sampleOf({ ...spec, kind: spec.item ?? "string" });
	if (spec.kind === "json" && spec.array === true) return "[{}]";
	return SAMPLES[spec.kind] ?? "";
}

/** The argv that gives one member of a union (its tag, its fields), and every required arg of the command. */
function argvFor(specs: readonly ArgumentSpec[], chosen: { group: string; member: number }): string[] {
	const argv: string[] = [];
	for (const spec of specs) {
		if (spec.kind === "group") {
			if (spec.optional && spec.name !== chosen.group) continue;
			const member = spec.members?.[spec.name === chosen.group ? chosen.member : 0];
			if (member === undefined) continue;
			if (spec.tagKey !== undefined && member.tag !== undefined) argv.push(`--${spec.flag}`, member.tag);
			for (const field of member.fields) argv.push(...tokensOf(field));
			continue;
		}
		if (spec.optional) continue;
		argv.push(...tokensOf(spec));
	}
	return argv;
}

function tokensOf(spec: ArgumentSpec): string[] {
	return spec.kind === "boolean" ? [`--${spec.flag}`] : [`--${spec.flag}`, sampleOf(spec)];
}

/** Every union (group) of a command's specs, with the member index it is tested with. */
function unionsOf(specs: readonly ArgumentSpec[]): { group: ArgumentSpec; member: number }[] {
	return specs.flatMap((spec) => (spec.kind === "group" ? (spec.members ?? []).map((_, member) => ({ group: spec, member })) : []));
}

describe("every command of the web manifest", () => {
	for (const entry of manifest.commands) {
		it(`${entry.command} reads its flags without a manifest error`, () => {
			expect(argumentSpecs(entry.args, manifest).isOk()).toBe(true);
		});
	}

	for (const entry of manifest.commands) {
		const specs = argumentSpecs(entry.args, manifest).unwrapOr([]);
		const unions = unionsOf(specs);
		for (const { group, member } of unions) {
			const chosen = group.members?.[member];
			it(`${entry.command}: --${group.flag} member ${chosen?.tag ?? member} parses its flags`, () => {
				const argv = argvFor(specs, { group: group.name, member });
				const parsed = parseCall(argv, specs);
				expect(parsed.isOk(), parsed.isErr() ? parsed.error.message : "").toBe(true);
				const value = parsed.isOk() ? parsed.value.args[group.name] : undefined;
				const fields = (chosen?.fields ?? []).filter((field) => !field.optional);
				for (const field of fields) {
					expect(value).toHaveProperty(field.name);
				}
			});
		}
	}
});

describe("people transition, whose members share --until", () => {
	const transition = manifest.commands.find((entry) => entry.command === "people.transition");
	const specs = argumentSpecs(transition?.args, manifest)._unsafeUnwrap();

	it("approves a guest with a shared field and a host", () => {
		const parsed = parseCall(["--person", ID_SAMPLE, "--event", "APPROVE_GUEST", "--until", UNTIL_TEXT, "--hosted-by", ID_SAMPLE], specs);
		expect(parsed._unsafeUnwrap().args).toEqual({
			personId: ID_SAMPLE,
			event: { type: "APPROVE_GUEST", until: UNTIL_MS, hostedById: ID_SAMPLE },
		});
	});

	it("extends a window with the same --until", () => {
		const parsed = parseCall(["--person", ID_SAMPLE, "--event", "EXTEND_WINDOW", "--until", UNTIL_TEXT], specs);
		expect(parsed._unsafeUnwrap().args).toEqual({ personId: ID_SAMPLE, event: { type: "EXTEND_WINDOW", until: UNTIL_MS } });
	});

	it("refuses a flag of the other tag", () => {
		const parsed = parseCall(["--person", ID_SAMPLE, "--event", "EXTEND_WINDOW", "--hosted-by", ID_SAMPLE], specs);
		expect(parsed._unsafeUnwrapErr().message).toContain("--hosted-by belongs to --event APPROVE_GUEST");
	});
});
