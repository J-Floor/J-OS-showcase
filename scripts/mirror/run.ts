import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
	err,
	errAsync,
	ok,
	okAsync,
	Result,
	type ResultAsync,
} from "neverthrow";

import { attempt, withTemporaryDirectory } from "../result.ts";

import { readSkipList } from "./build-denylist.ts";
import { hashKey } from "./denyHash.ts";
import { type Finding, gate, parseDenylist } from "./gate.ts";
import { actionsDisabled, publish } from "./publish.ts";
import { snapshot } from "./snapshot.ts";

const DEFAULT_REF = "origin/main";
const SHOWCASE_REPOSITORY = "J-Floor/J-OS-showcase";

type RunDeps = {
	/** Another leak-lint config, for tests. */
	config?: string;
};

type Args = {
	dryRun: boolean;
	ref: string;
	denylistFile: string | undefined;
	peopleFile: string | undefined;
	repoDir: string;
};

function valueOf(
	argv: string[],
	index: number,
	flag: string
): Result<string, Error> {
	const value = argv[index] ?? "";
	return value === "" ? err(new Error(`${flag} needs a value`)) : ok(value);
}

const VALUE_FLAGS = new Map<string, Exclude<keyof Args, "dryRun">>([
	["--ref", "ref"],
	["--denylist-file", "denylistFile"],
	["--people-file", "peopleFile"],
	["--repo", "repoDir"],
]);

function parseArgs(argv: string[]): Result<Args, Error> {
	const args: Args = {
		dryRun: false,
		ref: DEFAULT_REF,
		denylistFile: undefined,
		peopleFile: undefined,
		repoDir: process.cwd(),
	};
	for (let index = 0; index < argv.length; index++) {
		const flag = argv[index];
		if (flag === "--dry-run") {
			args.dryRun = true;
			continue;
		}
		const field = VALUE_FLAGS.get(flag);
		if (field === undefined)
			return err(new Error(`Unknown argument: ${flag}`));
		index += 1;
		const value = valueOf(argv, index, flag);
		if (value.isErr()) return err(value.error);
		args[field] = value.value;
	}
	return ok(args);
}

function report(findings: Finding[]): void {
	for (const finding of findings) {
		if (finding.layer === "self-test") {
			console.log(`Self-test missed: ${finding.file}`);
			continue;
		}
		console.log(`${finding.layer} ${finding.file}:${finding.line}`);
	}
	console.log(`Gate failed with ${findings.length} finding(s).`);
}

function readHashes(file: string): Result<Set<string>, Error> {
	return attempt(() => readFileSync(file, "utf8")).andThen((text) =>
		parseDenylist(text)
	);
}

/** Everyone the server knows, as it hashed them, without the ordinary words and demo names of the skip list. */
function readPeople(file: string): Result<Set<string>, Error> {
	return Result.combine([readHashes(file), readSkipList()]).map(
		([people, skipped]) =>
			people.difference(
				new Set([...skipped].map((key) => hashKey("name", key)))
			)
	);
}

/** The hand-typed list, plus the people file when one is given. */
function readDenylist(
	{ denylistFile, peopleFile }: Args,
	environment: Record<string, string | undefined>
): Result<Set<string>, Error> {
	const typed =
		denylistFile === undefined
			? parseDenylist(environment.MIRROR_DENYLIST)
			: readHashes(denylistFile);
	if (peopleFile === undefined) return typed;
	return typed.andThen((list) =>
		readPeople(peopleFile).map((people) => list.union(people))
	);
}

function printPublished(result: {
	files: number;
	changed: boolean;
	diffStat: string;
	pushed: boolean;
}): number {
	console.log(`Files: ${result.files}`);
	console.log(`Changed: ${String(result.changed)}`);
	console.log(`Diff stat: ${result.diffStat || "none"}`);
	console.log(`Pushed: ${String(result.pushed)}`);
	return 0;
}

/** The whole run in `work`: the exit code, or the error that stopped it. */
function mirror(
	argv: string[],
	environment: Record<string, string | undefined>,
	dependencies: RunDeps,
	work: string
): ResultAsync<number, Error> {
	const token = environment.MIRROR_TOKEN ?? "";
	const tree = join(work, "tree");
	return parseArgs(argv)
		.andThen((args) =>
			readDenylist(args, environment).map((denylist) => ({
				args,
				denylist,
			}))
		)
		.asyncAndThen(({ args, denylist }) =>
			snapshot({ repoDir: args.repoDir, ref: args.ref, outDir: tree })
				.andThen(({ removed }) =>
					gate(tree, { ...dependencies, denylist }).map(
						(findings) => ({ findings, removed })
					)
				)
				.andThen(
					({ findings, removed }): ResultAsync<number, Error> => {
						if (findings.length > 0) {
							report(findings);
							return okAsync(1);
						}
						console.log(
							`Removed paths: ${removed.join(", ") || "none"}`
						);
						console.log("Gate: clean");
						if (token === "") {
							if (!args.dryRun)
								return errAsync(
									new Error("MIRROR_TOKEN is empty.")
								);
							console.log(
								"Dry run without MIRROR_TOKEN: publish skipped."
							);
							return okAsync(0);
						}
						return publish({
							tree,
							remote: `https://x-access-token:${token}@github.com/${SHOWCASE_REPOSITORY}.git`,
							workDir: join(work, "publish"),
							dryRun: args.dryRun,
							now: new Date(),
							actionsDisabled: actionsDisabled(
								SHOWCASE_REPOSITORY,
								token
							),
						}).map((result) => printPublished(result));
					}
				)
		);
}

export async function main(
	argv: string[],
	environment: Record<string, string | undefined>,
	dependencies: RunDeps = {}
): Promise<number> {
	const token = environment.MIRROR_TOKEN ?? "";
	const outcome = await withTemporaryDirectory("mirror-run-", (work) =>
		mirror(argv, environment, dependencies, work)
	);
	return outcome.match(
		(code) => code,
		(error) => {
			console.error(
				token === ""
					? error.message
					: error.message.split(token).join("<token>")
			);
			return 1;
		}
	);
}

if (import.meta.main) {
	process.exit(await main(process.argv.slice(2), process.env));
}
