#!/usr/bin/env bun
import { hostname, homedir } from "node:os";
import { parseArgs } from "node:util";

import { Result } from "neverthrow";

import { CliError, describe } from "./cliError.ts";
import { runLogin } from "./commands/login.ts";
import { deployment, endpoints } from "./config.ts";
import { EXIT_FAILED, EXIT_OK } from "./exitCodes.ts";
import { failureNext } from "./failure.ts";
import { DEFAULT_LIMIT } from "./flags.ts";
import { nextLine } from "./help.ts";
import { renderFailure, type Outcome, type OutputMode } from "./output.ts";
import { runCli } from "./router.ts";
import { convexClient } from "./session.ts";
import { defaultTokenDeps } from "./tokenStore.ts";

const USAGE = "Usage: jfloor login [--deployment dev|prod]";
const LOGIN_COMMAND = "login";
const LOGIN_TARGET = { module: LOGIN_COMMAND };
const LOGIN_NEXT = nextLine(["jfloor login --help"]);
const LOGIN_HELP = [
	USAGE,
	"Sign this machine in to J-OS. Approve the link in your browser.",
	"",
	nextLine(["jfloor --help"]),
];
const NO_COLOR_ENV = "NO_COLOR";
const PLAIN_MODE: OutputMode = {
	json: false,
	tty: false,
	colour: false,
	full: false,
	limit: DEFAULT_LIMIT,
};

export async function loginMain(argv: string[]): Promise<number> {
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
	if (parsed.isErr()) {
		writeErr(describe(parsed.error));
		writeErr(USAGE);
		writeErr(LOGIN_NEXT);
		return EXIT_FAILED;
	}
	const args = parsed.value;
	if (args.values.help === true) {
		for (const line of LOGIN_HELP) writeOut(line);
		return EXIT_OK;
	}
	if (
		args.positionals.length !== 1 ||
		args.positionals[0] !== LOGIN_COMMAND
	) {
		writeErr("jfloor login takes no words after login.");
		writeErr(USAGE);
		writeErr(LOGIN_NEXT);
		return EXIT_FAILED;
	}
	const target = deployment(args.values.deployment);
	if (target.isErr()) return reportAndExit(target.error);
	const found = endpoints(target.value);
	if (found.isErr()) return reportAndExit(found.error);
	return runLogin({
		target: target.value,
		siteUrl: found.value.siteUrl,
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

function reportAndExit(error: CliError): number {
	writeErr(error.message);
	writeErr(nextLine(failureNext(error, LOGIN_TARGET)));
	return error.exitCode;
}

function emit(outcome: Outcome): number {
	for (const line of outcome.stdout) writeOut(line);
	for (const line of outcome.stderr) writeErr(line);
	return outcome.exitCode;
}

export async function main(argv: string[]): Promise<number> {
	if (argv[0] === LOGIN_COMMAND) return loginMain(argv);
	const outcome = await runCli(argv, {
		tty: process.stdout.isTTY,
		noColor: (process.env[NO_COLOR_ENV] ?? "") !== "",
		home: homedir(),
		environment: process.env,
		connect: (target) => convexClient(target),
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
