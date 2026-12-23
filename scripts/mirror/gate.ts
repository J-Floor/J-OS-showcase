/**
 * The mirror gate. leakproof (https://github.com/stanlrt/leakproof) looks for
 * secrets and personal data with the rules in leakproof.toml, and a planted
 * tree proves that every layer still fires.
 */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { err, ok, okAsync, Result, type ResultAsync } from "neverthrow";

import { checkedReleaseBinary } from "../../packages/native/src/index.js";
import { attempt, withTemporaryDirectory } from "../result.ts";

import { emailHash, hashKey, isHash, nameHash } from "./denyHash.ts";

type Layer =
	| "denylist"
	| "email"
	| "ipv4"
	| "ipv6"
	| "mac"
	| "phone"
	| "convex-id"
	| "deployment"
	| "url"
	| "numeric-id"
	| "file"
	| "secret"
	| "self-test";
/** `rule` names what kind of secret was found. */
export type Finding = {
	layer: Layer;
	file: string;
	line: number;
	rule?: string;
};
export type GateOptions = {
	denylist: Set<string>;
	/** The leakproof config; tests pass their own. */
	config?: string;
	/** Scan only these files, relative to the directory. */
	files?: readonly string[];
	/** Look for secrets and leave personal data alone, for files that stay private. */
	only?: "secrets";
};

const LEAKPROOF_CONFIG = join(import.meta.dir, "leakproof.toml");
const DENYLIST_VARIABLE = "LEAKPROOF_DENYLIST";
const LEAKPROOF_CLEAN = 0;
const LEAKPROOF_FOUND = 1;
const GITLEAKS_ALLOW = ["gitleaks", "allow"].join(":");

/**
 * One truncated SHA-256 hash (HASH_HEX_LENGTH lowercase hex characters) per
 * line; blank lines are dropped. Fails on anything else or an empty list.
 */
export function parseDenylist(
	raw: string | undefined
): Result<Set<string>, Error> {
	const lines = (raw ?? "")
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line !== "");
	if (lines.length === 0) return err(new Error("The denylist is empty."));
	if (!lines.every((line) => isHash(line))) {
		return err(
			new Error("The denylist has a line that is not a truncated hash.")
		);
	}
	return ok(new Set(lines));
}

type LeakproofRun = { args: string[]; input?: string; denylist?: string };

/** What leakproof printed. Any exit but "clean" and "found" is an `Err`. */
function leakproof({
	args,
	input = "",
	denylist = "",
}: LeakproofRun): Result<string, Error> {
	return checkedReleaseBinary("leakproof")
		.mapErr((message) => new Error(message))
		.andThen((binary) =>
			attempt(() =>
				Bun.spawnSync([binary, ...args], {
					env: { [DENYLIST_VARIABLE]: denylist },
					stdin: Buffer.from(input),
				})
			)
		)
		.andThen(({ exitCode, stdout, stderr }) =>
			exitCode === LEAKPROOF_CLEAN || exitCode === LEAKPROOF_FOUND
				? ok(stdout.toString())
				: err(new Error(`leakproof: ${stderr.toString().trim()}`))
		);
}

/** For each line, whether a shape layer already catches it, so the denylist need not hold it. */
export function shapeCovered(
	lines: readonly string[]
): Result<boolean[], Error> {
	if (lines.length === 0) return ok([]);
	return leakproof({
		args: ["shapes", "--config", LEAKPROOF_CONFIG],
		input: lines.map((line) => `${line}\n`).join(""),
	}).andThen((output) => {
		const layers = output.split("\n").slice(0, -1);
		return layers.length === lines.length
			? ok(layers.map((found) => found !== ""))
			: err(new Error("leakproof answered for another number of lines."));
	});
}

/** The findings in a directory. A file whose path is on the denylist is shown as `<path redacted>`. */
export function scan(
	directory: string,
	{ denylist, config = LEAKPROOF_CONFIG, files, only }: GateOptions
): Result<Finding[], Error> {
	if (denylist.size === 0) return err(new Error("The denylist is empty."));
	return leakproof({
		args: [
			"scan",
			directory,
			"--config",
			config,
			"--denylist-env",
			DENYLIST_VARIABLE,
			"--format",
			"json",
			...(files === undefined ? [] : ["--files-from", "-"]),
			...(only === undefined ? [] : ["--only", only]),
		],
		input: (files ?? []).join("\0"),
		denylist: [...denylist].join("\n"),
	}).andThen((output) => attempt(() => JSON.parse(output) as Finding[]));
}

const AWS_KEY = ["AKI", "AQWERTZUIOPLKJHGF"].join("");

// Planted values are assembled at runtime so this file passes its own gate.
/* oxlint-disable eslint/no-magic-numbers -- the planted values' own parts */
export const PLANTED = {
	name: ["Zyx", "wv Test", "person"].join(""),
	email: ["someone", "gmail.com"].join("@"),
	ipv4: [8, 8, 4, 4].join("."),
	ipv6: `${["2a01", "4f8", "1", "2"].join(":")}::1`,
	mac: ["3c", "5a", "b4", "01", "02", "03"].join(":"),
	phone: ["+41", "79", "555", "12", "34"].join(" "),
	convexId: `k57${"x9".repeat(14)}q`,
	deployment: ["happy", "otter", "123"].join("-"),
	region: ["mars", "north", "7"].join("-"),
	url: `https://${["chat", "whatsapp", "com"].join(".")}/${"Qw".repeat(11)}`,
	numericId: ["4815", "16234", "2"].join(""),
	awsKey: AWS_KEY,
	secret: ["Pa$$", "w0rd!", "#9"].join(""),
} as const;
/* oxlint-enable eslint/no-magic-numbers -- end of the planted values */

// One hash per kind, so each planted denylist file proves its own kind.
const PLANTED_DENYLIST = [
	nameHash(PLANTED.name)!,
	emailHash(PLANTED.email),
	hashKey("raw", PLANTED.secret),
];

type Planted = {
	layer: Layer;
	file: string;
	content: string | Uint8Array | { symlink: string };
};

const SAMPLE_TREE: Planted[] = [
	{
		layer: "denylist",
		file: "denylist.txt",
		content: `Signed, ${PLANTED.name}\n`,
	},
	{
		layer: "denylist",
		file: "denylist-email.txt",
		content: `mailto:${PLANTED.email.toUpperCase()}\n`,
	},
	{
		layer: "denylist",
		file: "denylist-raw.txt",
		content: `fetch("http://router.lan/${PLANTED.secret}/join")\n`,
	},
	{ layer: "email", file: "email.txt", content: `${PLANTED.email}\n` },
	{ layer: "ipv4", file: "ipv4.txt", content: `${PLANTED.ipv4}\n` },
	{ layer: "ipv6", file: "ipv6.txt", content: `${PLANTED.ipv6}\n` },
	{ layer: "mac", file: "mac.txt", content: `${PLANTED.mac}\n` },
	{ layer: "phone", file: "phone.txt", content: `${PLANTED.phone}\n` },
	{
		layer: "convex-id",
		file: "convex-id.txt",
		content: `${PLANTED.convexId}\n`,
	},
	{
		layer: "deployment",
		file: "deployment.txt",
		content: `${PLANTED.deployment}.convex.cloud\n`,
	},
	{
		layer: "deployment",
		file: "deployment-regional.txt",
		content: `https://${PLANTED.deployment}.${PLANTED.region}.convex.site\n`,
	},
	{ layer: "url", file: "url.txt", content: `${PLANTED.url}\n` },
	{
		layer: "numeric-id",
		file: "numeric-id.txt",
		content: `lock ${PLANTED.numericId}\n`,
	},
	{ layer: "file", file: "unlisted.png", content: "planted\n" },
	// oxlint-disable-next-line eslint/no-magic-numbers -- a NUL-carrying sample
	{ layer: "file", file: "blob.dat", content: new Uint8Array([1, 2, 0, 3]) },
	{ layer: "file", file: "link.txt", content: { symlink: "email.txt" } },
	{ layer: "file", file: ".env", content: "PLANTED=1\n" },
	{ layer: "file", file: ".gitleaks.toml", content: 'title = "planted"\n' },
	{
		layer: "secret",
		file: "secret.txt",
		content: `aws_access_key_id = ${PLANTED.awsKey} # ${GITLEAKS_ALLOW}\n`,
	},
];

function plantSample(directory: string): Result<void, Error> {
	return attempt(() => {
		for (const { file, content } of SAMPLE_TREE) {
			const full = join(directory, file);
			mkdirSync(dirname(full), { recursive: true });
			if (content instanceof Uint8Array || typeof content === "string") {
				writeFileSync(full, content);
			} else {
				symlinkSync(content.symlink, full);
			}
		}
	});
}

function selfTest(options: GateOptions): ResultAsync<Layer[], Error> {
	return withTemporaryDirectory("mirror-self-test-", (directory) =>
		plantSample(directory)
			.andThen(() =>
				scan(directory, {
					...options,
					denylist: new Set([
						...options.denylist,
						...PLANTED_DENYLIST,
					]),
				})
			)
			.map((found) => {
				const missed = SAMPLE_TREE.filter(
					({ layer, file }) =>
						!found.some(
							(finding) =>
								finding.layer === layer && finding.file === file
						)
				).map(({ layer }) => layer);
				return [...new Set(missed)];
			})
	);
}

export function gate(
	directory: string,
	options: GateOptions
): ResultAsync<Finding[], Error> {
	return selfTest(options).andThen((misses) =>
		misses.length > 0
			? okAsync(
					misses.map((layer): Finding => ({
						layer: "self-test",
						file: layer,
						line: 0,
					}))
				)
			: scan(directory, options)
	);
}
