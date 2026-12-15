/**
 * The JSON payload `tsrs-lint headless` reads on stdin: which rules run on which
 * files, resolved from the rule groups the way ESLint resolves them.
 */
import { join } from "node:path";

import type { RuleGroup, RuleOptions, RuleValue } from "./types.ts";

const PAYLOAD_VERSION = 2;
const OFF = "off";

type RuleEntry = { name: string; options?: RuleOptions };
type ConfigEntry = { file_paths: string[]; rules: RuleEntry[] };
export type Payload = {
	version: typeof PAYLOAD_VERSION;
	configs: ConfigEntry[];
	source_overrides: null;
	report_syntactic: false;
	report_semantic: false;
};

function nameOrder(left: string, right: string): number {
	return left.localeCompare(right);
}

function matchesGroup(file: string, group: RuleGroup): boolean {
	const isIgnored = (group.ignores ?? []).some((glob) =>
		new Bun.Glob(glob).match(file)
	);
	return (
		!isIgnored && group.files.some((glob) => new Bun.Glob(glob).match(file))
	);
}

/**
 * Applies one group's rules over what earlier groups set: "off" drops a rule,
 * a bare level keeps the options an earlier group set, and a level with
 * options replaces them.
 */
function applyRules(
	enabled: Map<string, RuleOptions | undefined>,
	rules: Record<string, RuleValue>
): void {
	for (const [rule, value] of Object.entries(rules)) {
		if (value === OFF) enabled.delete(rule);
		else if (typeof value === "string") {
			if (!enabled.has(rule)) enabled.set(rule, undefined);
		} else enabled.set(rule, value[1]);
	}
}

/** The rules that apply to one file, with their options, after every group in order. */
function rulesForFile(file: string, groups: RuleGroup[]): RuleEntry[] {
	const enabled = new Map<string, RuleOptions | undefined>();
	for (const group of groups) {
		if (matchesGroup(file, group)) applyRules(enabled, group.rules);
	}
	return [...enabled].map(([name, options]) =>
		options === undefined ? { name } : { name, options }
	);
}

/**
 * The payload for `files` (repo-relative) under `groups`, with file paths made
 * absolute under `root`. The files are already selected: no ignore list is
 * consulted here. Files with the same rule list share a config entry, and a
 * file with no rules is left out.
 */
export function buildPayload(
	files: string[],
	groups: RuleGroup[],
	root: string
): Payload {
	const byRules = new Map<string, ConfigEntry>();
	for (const file of [...files].sort(nameOrder)) {
		const rules = rulesForFile(file, groups);
		if (rules.length > 0) {
			const key = JSON.stringify(
				[...rules].sort((left, right) =>
					nameOrder(left.name, right.name)
				)
			);
			const entry = byRules.get(key) ?? { file_paths: [], rules };
			entry.file_paths.push(join(root, file));
			byRules.set(key, entry);
		}
	}
	return {
		version: PAYLOAD_VERSION,
		configs: [...byRules.values()],
		source_overrides: null,
		report_syntactic: false,
		report_semantic: false,
	};
}
