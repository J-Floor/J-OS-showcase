#!/usr/bin/env bun
import { hostname, homedir } from "node:os";
import { parseArgs } from "node:util";

import { Result } from "neverthrow";

import { CliError, describe } from "./cliError.ts";
import { runLogin } from "./commands/login.ts";
import { runLogout } from "./commands/logout.ts";
import {
	DEFAULT_DEPLOYMENT,
	DEPLOYMENT_FLAG,
	DEPLOYMENT_FLAG_PREFIX,
	type Deployment,
	deployment,
	endpoints,
} from "./config.ts";
import { EXIT_FAILED, EXIT_OK } from "./exitCodes.ts";
import { failureNext } from "./failure.ts";
import { type CarriedFlags, type ClientVerb, carriedFlagsOf, clientVerbOf, clientVerbScreen, nextLine } from "./help.ts";
import { LOGIN_VERB, LOGOUT_VERB } from "./names.ts";
import { PLAIN_MODE, renderFailure, type Outcome } from "./output.ts";
import { cachePath, loadManifest } from "./manifest.ts";
import { runCli } from "./router.ts";
import { anonymousClient, convexClient } from "./session.ts";
import { defaultTokenDeps } from "./tokenStore.ts";

/** The flag and its value. */
const DEPLOYMENT_FLAG_WORDS = 2;
const NO_COLOR_ENV = "NO_COLOR";

/** The verb's own help, or the usage and `next:` lines of its parse error. */
function verbFailureLines(verb: ClientVerb, carried: CarriedFlags): string[] {
	return [verb.usage, nextLine([`jfloor ${verb.words} --help`], carried)];
}

/**
 * Runs a sign-in verb (`login`, `logout`): its flags, its help, then `run` with the deployment.
 * Both verbs work signed out: the command list is public, and login reads the site's zone from it.
 */
async function signInMain(
	verb: ClientVerb,
	argv: string[],
	run: (target: Deployment, carried: CarriedFlags) => Promise<number>
): Promise<number> {
	const parsed = Result.fromThrowable(() =>
		parseArgs({
			args: argv,
			options: {
				deployment: { type: "string" },
				help: { type: "boolean", short: "h" },
			},
			allowPositionals: true,
			strict: true,
		})
	)();
	// A flag the parse could not read leaves the default deployment in the hints.
	if (parsed.isErr()) {
		writeErr(describe(parsed.error));
		const defaultCarried = carriedFlagsOf(DEFAULT_DEPLOYMENT, process.env);
		for (const line of verbFailureLines(verb, defaultCarried)) writeErr(line);
		return EXIT_FAILED;
	}
	const args = parsed.value;
	const target = deployment(args.values.deployment);
	const carried = carriedFlagsOf(target.unwrapOr(DEFAULT_DEPLOYMENT), process.env);
	if (args.values.help === true) {
		for (const line of clientVerbScreen(verb, carried)) writeOut(line);
		return EXIT_OK;
	}
	if (args.positionals.length !== 1) {
		writeErr(`jfloor ${verb.words} takes no words after ${verb.words}.`);
		for (const line of verbFailureLines(verb, carried)) writeErr(line);
		return EXIT_FAILED;
	}
	if (target.isErr()) return reportAndExit(target.error, verb, carried);
	return run(target.value, carried);
}

function loginRun(verb: ClientVerb): (target: Deployment, carried: CarriedFlags) => Promise<number> {
	return async (target, carried) => {
		const found = endpoints(target);
		if (found.isErr()) return reportAndExit(found.error, verb, carried);
		const manifest = await loadManifest(anonymousClient(target), cachePath(target, homedir()), target);
		if (manifest.isErr()) return reportAndExit(manifest.error, verb, carried);
		return runLogin({
			target,
			carried,
			siteUrl: found.value.siteUrl,
			siteTimeZone: manifest.value.siteTimeZone,
			hostname: hostname(),
			fetch: globalThis.fetch,
			store: defaultTokenDeps(),
			sleep: (ms) =>
				new Promise((resolve) => {
					setTimeout(resolve, ms);
				}),
			now: Date.now,
			print: (line) => {
				writeOut(line);
			},
			printError: (line) => {
				writeErr(line);
			},
		});
	};
}

function logoutRun(): (target: Deployment, carried: CarriedFlags) => Promise<number> {
	return (target, carried) =>
		runLogout({
			target,
			carried,
			home: homedir(),
			hostname: hostname(),
			store: defaultTokenDeps(),
			connect: (chosen) => convexClient(chosen),
			print: writeOut,
			printError: writeErr,
		});
}

function loginMain(argv: string[]): Promise<number> {
	const verb = clientVerbOf([LOGIN_VERB]);
	if (verb === undefined) return Promise.resolve(EXIT_FAILED);
	return signInMain(verb, argv, loginRun(verb));
}

function logoutMain(argv: string[]): Promise<number> {
	const verb = clientVerbOf([LOGOUT_VERB]);
	if (verb === undefined) return Promise.resolve(EXIT_FAILED);
	return signInMain(verb, argv, logoutRun());
}

function writeOut(line: string): void {
	process.stdout.write(`${line}\n`);
}

function writeErr(line: string): void {
	process.stderr.write(`${line}\n`);
}

async function readAllStdin(): Promise<string> {
	const chunks: string[] = [];
	process.stdin.setEncoding("utf8");
	for await (const chunk of process.stdin) chunks.push(String(chunk));
	return chunks.join("");
}

function reportAndExit(error: CliError, verb: ClientVerb, carried: CarriedFlags): number {
	writeErr(error.message);
	writeErr(nextLine(failureNext(error, { module: verb.words }), carried));
	return error.exitCode;
}

function emit(outcome: Outcome): number {
	for (const line of outcome.stdout) writeOut(line);
	for (const line of outcome.stderr) writeErr(line);
	return outcome.exitCode;
}

/** The first word after a leading `--deployment` flag, which the sign-in verbs also accept before their word. */
export function signInWordOf(argv: string[]): string | undefined {
	let index = 0;
	if (argv[index] === DEPLOYMENT_FLAG) index += DEPLOYMENT_FLAG_WORDS;
	else if (argv[index]?.startsWith(DEPLOYMENT_FLAG_PREFIX)) index += 1;
	return argv[index];
}

export async function main(argv: string[]): Promise<number> {
	const word = signInWordOf(argv);
	if (word === LOGIN_VERB) return loginMain(argv);
	if (word === LOGOUT_VERB) return logoutMain(argv);
	const outcome = await runCli(argv, {
		tty: process.stdout.isTTY,
		noColor: (process.env[NO_COLOR_ENV] ?? "") !== "",
		home: homedir(),
		environment: process.env,
		connect: (target) => convexClient(target),
		connectPublic: (target) => anonymousClient(target),
		live: writeOut,
		readStdin: readAllStdin,
	}).catch((cause: unknown): Outcome =>
		renderFailure(
			cause instanceof CliError
				? cause
				: new CliError(
						`Unexpected failure: ${describe(cause)}`,
						EXIT_FAILED,
						{
							code: "UnexpectedFailure",
						}
					),
			PLAIN_MODE
		)
	);
	return emit(outcome);
}

if (import.meta.main) {
	process.exitCode = await main(process.argv.slice(2));
}
