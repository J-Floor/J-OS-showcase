// Routes a `jfloor` call: help screens, unknown words, and command calls.
import type { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { err, ok, Result } from "neverthrow";
import { setTimeout as sleep } from "node:timers/promises";

import { CliError, usageError } from "./cliError.ts";
import { DEFAULT_DEPLOYMENT, deployment, type Deployment } from "./config.ts";
import { EXIT_FAILED } from "./exitCodes.ts";
import { type FailureTarget } from "./failure.ts";
import {
	argumentSpecs,
	type ArgumentSpec,
	hasOwnLimit,
	limitOf,
	missingArgument,
	parseCall,
	parseGlobal,
	type ParsedCall,
	requiredIdArgumentOf,
	UNLIMITED,
	withPagination,
} from "./flags.ts";
import {
	type ApprovalDeps,
	approvalVerb,
	isHeld,
	missingIdOutcome,
	runHeld,
	runShow,
	runWait,
} from "./approval.ts";
import { buildItems, parseStdinLines, readStdinLines } from "./approvalItems.ts";
import type { HeldItem } from "./approvalMachine.ts";
import {
	allScreen,
	carriedFlagsOf,
	clientVerbOf,
	clientVerbScreen,
	commandScreen,
	moduleScreen,
	rootScreen,
} from "./help.ts";
import { cachePath, loadManifest, type CliCommand, type CliManifest, needsApproval, nextOf, presentationOf } from "./manifest.ts";
import { findCommand, suggestions, verbOf, cliCommand, WAIT_VERB } from "./names.ts";
import { PLAIN_MODE, renderFailure, renderResult, renderText, type Outcome, type OutputMode } from "./output.ts";
import { resolveItems } from "./resolveIds.ts";
import { touchingCall } from "./touched.ts";

const COMMAND_WORDS = 2;

export type RunEnvironment = {
	tty: boolean;
	noColor: boolean;
	home: string;
	environment: Record<string, string | undefined>;
	connect: (target: Deployment) => Promise<Result<ConvexHttpClient, CliError>>;
	/** A client with no session, for the command list: help works before sign-in. */
	connectPublic: (target: Deployment) => Result<ConvexHttpClient, CliError>;
	/** Writes one line straight to the terminal. Used by a TTY's live approval wait. */
	live?: (line: string) => void;
	/** Reads all of stdin, for `--stdin`. */
	readStdin?: () => Promise<string>;
};

const MIXED_BATCH = "Some of these calls need approval and some do not. Run them in separate requests.";
const SINGLE_BATCH_ONLY = "Only commands that need approval take several calls at once.";
const STDIN_NEEDS_APPROVAL = "--stdin needs a command that needs approval.";
const SINGLE_CALL = 1;
/** The words of `jfloor approval wait <id>`: the module, the verb and the id. */
const APPROVAL_WORDS = 3;
/** The most words a client verb has: `approval wait`. */
const CLIENT_VERB_WORDS = 2;

function closeMatchNote(input: string, candidates: readonly string[]): string {
	const close = suggestions(input, candidates);
	return close.length === 0 ? "" : ` Did you mean "${close.join('", "')}"?`;
}

function invoke(
	client: ConvexHttpClient,
	entry: CliCommand,
	args: Record<string, unknown>
): Promise<unknown> {
	switch (entry.kind) {
		case "query":
			return client.query(makeFunctionReference<"query">(entry.functionPath), args);
		case "mutation":
			return client.mutation(makeFunctionReference<"mutation">(entry.functionPath), args);
		case "action":
			return client.action(makeFunctionReference<"action">(entry.functionPath), args);
	}
}

function targetOf(entry: CliCommand, argv: readonly string[]): FailureTarget {
	return { module: entry.module, command: verbOf(entry.command), argv };
}

/** What a held call needs from the router, for every step after the words are read. */
type CallContext = {
	argv: readonly string[];
	entry: CliCommand;
	client: ConvexHttpClient;
	deployment: Deployment;
	mode: OutputMode;
	options: RunEnvironment;
	manifest: CliManifest;
};


/** Among the words and flags of a call, the one that makes it wrong before any call is made, or undefined. */
function shapeError(
	entry: CliCommand,
	parsed: ParsedCall,
	specs: readonly ArgumentSpec[],
	kind: { isHeldCapable: boolean; isReadingStdin: boolean }
): CliError | undefined {
	const { isHeldCapable, isReadingStdin } = kind;
	const targets = parsed.positionals.slice(COMMAND_WORDS);
	if (targets.length > 0 && !isHeldCapable)
		return usageError(`Too many arguments after "${cliCommand(entry.command)}".`);
	if (isReadingStdin && !isHeldCapable) return usageError(STDIN_NEEDS_APPROVAL);
	// Without batch targets or stdin, the call is the args as typed: each required one must be there.
	if (targets.length === 0 && !isReadingStdin) return missingArgument(specs, parsed.args);
	return undefined;
}

/** The calls a held command asks for: one call, batch targets, or the JSON lines on stdin. */
async function callsOf(
	context: CallContext,
	parsed: ParsedCall,
	specs: readonly ArgumentSpec[],
	isReadingStdin: boolean
): Promise<Result<HeldItem[], CliError>> {
	const batchArgument = needsApproval(context.entry) ? requiredIdArgumentOf(specs) : undefined;
	let lines: Record<string, unknown>[] | undefined;
	if (isReadingStdin) {
		if (context.options.readStdin === undefined) return err(usageError(STDIN_NEEDS_APPROVAL));
		const parsedLines = parseStdinLines(await context.options.readStdin());
		if (parsedLines.isErr()) return err(parsedLines.error);
		const readLines = readStdinLines(parsedLines.value, specs);
		if (readLines.isErr()) return err(readLines.error);
		lines = readLines.value;
	}
	const built = buildItems({
		command: context.entry.command,
		shared: parsed.args,
		batchArgument,
		targets: parsed.positionals.slice(COMMAND_WORDS),
		stdin: lines,
	});
	if (built.isErr()) return built;
	return checkRequired(built.value, specs);
}

/** The calls to request: built from the command line, with each name given for an id resolved to its id. */
async function callsFor(
	context: CallContext,
	parsed: ParsedCall,
	specs: readonly ArgumentSpec[],
	isReadingStdin: boolean
): Promise<Result<HeldItem[], CliError>> {
	const { entry, client, manifest } = context;
	const isHeldCapable = needsApproval(entry);
	const built = isHeldCapable
		? await callsOf(context, parsed, specs, isReadingStdin)
		: ok([{ command: entry.command, args: parsed.args }]);
	if (built.isErr()) return built;
	return resolveItems({ client, entry, manifest, specs }, built.value);
}

/** Each call the batch builds must carry every required argument, or nothing is requested. */
function checkRequired(items: HeldItem[], specs: readonly ArgumentSpec[]): Result<HeldItem[], CliError> {
	for (const item of items) {
		const missing = missingArgument(specs, item.args);
		if (missing !== undefined) return err(missing);
	}
	return ok(items);
}

function approvalDeps(context: Pick<CallContext, "client" | "deployment" | "manifest" | "options" | "mode">): ApprovalDeps {
	const { client, deployment: target, manifest, options, mode } = context;
	return {
		client,
		manifest,
		home: options.home,
		deployment: target,
		carried: { deployment: mode.deployment, bare: mode.bare },
		tty: mode.tty,
		json: mode.json,
		now: Date.now,
		sleep,
		live: options.live ?? ignoreLive,
		call: (entry, args) => invoke(client, entry, args),
	};
}

/** Without a terminal there is no live line; the outcome carries the output instead. */
function ignoreLive(): void {
	// Nothing to print to.
}

/** Calls the command once and renders what came back. A write says what it touched. */
async function callOnce(context: CallContext, args: Record<string, unknown>, hasLimitArgument: boolean): Promise<Outcome> {
	const { argv, entry, client, mode, manifest } = context;
	const { reply, touched } = await touchingCall({ client, manifest, entry, args, run: () => invoke(client, entry, args) });
	if (reply.isErr()) return renderFailure(reply.error, mode, targetOf(entry, argv));
	// A command with its own `limit` argument shows what the server sent: no display limit.
	const display = hasLimitArgument ? { ...mode, limit: UNLIMITED } : mode;
	return renderResult(reply.value, entry, display, {
		next: nextOf(entry, manifest.commands),
		presentation: presentationOf(manifest),
		...(touched === undefined ? {} : { touched }),
	});
}

/** Asks for approval of the held calls. In a TTY the wait and the run happen in place. */
function askForApproval(context: CallContext, items: HeldItem[]): Promise<Outcome> {
	return runHeld(approvalDeps(context), { items, describe: context.entry.describe, argv: context.argv });
}

/** Held calls ask for approval; a single call that is not held runs directly. Anything else is refused. */
function dispatch(context: CallContext, items: HeldItem[], hasLimitArgument: boolean): Promise<Outcome> | Outcome {
	if (items.every((item) => isHeld(context.entry, item.args))) return askForApproval(context, items);
	const [only] = items;
	if (items.length === SINGLE_CALL && only !== undefined) return callOnce(context, only.args, hasLimitArgument);
	const isAnyHeld = items.some((item) => isHeld(context.entry, item.args));
	return renderFailure(usageError(isAnyHeld ? MIXED_BATCH : SINGLE_BATCH_ONLY), context.mode, targetOf(context.entry, context.argv));
}

async function runCommand(entry: CliCommand, route: Route): Promise<Outcome> {
	const { argv, mode, options, manifest } = route;
	const isReadingStdin = route.call.global.stdin;
	const target = targetOf(entry, argv);
	const specs = argumentSpecs(entry.args, route.manifest);
	if (specs.isErr()) return renderFailure(specs.error, mode, target);
	const isHeldCapable = needsApproval(entry);
	const hasLimitArgument = hasOwnLimit(specs.value);
	// A held command takes its one id arg from batch targets or stdin, so the parse must not demand it.
	const parseSpecs = isHeldCapable ? specs.value.map((spec) => ({ ...spec, optional: true })) : specs.value;
	const parsed = parseCall(argv, parseSpecs);
	if (parsed.isErr()) return renderFailure(parsed.error, mode, target);
	const call = withPagination(parsed.value, entry.args);
	const shape = shapeError(entry, call, specs.value, { isHeldCapable, isReadingStdin });
	if (shape !== undefined) return renderFailure(shape, mode, target);
	// The session is opened only once the call is known to be well formed: a refused call never connects.
	const client = await route.connect();
	if (client.isErr()) return renderFailure(client.error, mode, target);
	const context: CallContext = { argv, entry, client: client.value, deployment: route.deployment, mode, options, manifest };
	const built = await callsFor(context, call, specs.value, isReadingStdin);
	if (built.isErr()) return renderFailure(built.error, mode, target);
	return dispatch(context, built.value, hasLimitArgument);
}

/** `jfloor approval wait <id>` and `jfloor approval show <id>`. */
async function runApprovalVerb(verb: string, route: Route): Promise<Outcome> {
	const { argv, mode } = route;
	// The first pass keeps only the module and command words; approval verbs
	// take no flags of their own, so a strict parse gives the id word too.
	const words = parseCall(argv, []);
	if (words.isErr()) return renderFailure(words.error, mode);
	const { positionals } = words.value;
	if (positionals.length > APPROVAL_WORDS)
		return renderFailure(usageError(`Too many arguments after "jfloor approval ${verb}".`), mode);
	const id = positionals[2];
	if (id === undefined) return missingIdOutcome(verb, mode);
	const client = await route.connect();
	if (client.isErr()) return renderFailure(client.error, mode);
	const deps = approvalDeps({ client: client.value, deployment: route.deployment, mode, options: route.options, manifest: route.manifest });
	return verb === WAIT_VERB ? runWait(deps, id) : runShow(deps, id);
}

function unknownCommand(
	manifest: CliManifest,
	moduleId: string,
	verb: string,
	mode: OutputMode
): Outcome {
	const verbs = manifest.commands
		.filter((item) => item.module === moduleId)
		.map((item) => verbOf(item.command));
	const message = `Unknown command "jfloor ${moduleId} ${verb}".${closeMatchNote(verb, verbs)}`;
	return renderFailure(new CliError(message, EXIT_FAILED, { code: "UnknownCommand" }), mode, {
		module: moduleId,
	});
}

type Route = {
	argv: readonly string[];
	call: ParsedCall;
	deployment: Deployment;
	manifest: CliManifest;
	/** Opens the session. Only a command or an approval verb calls it: help and refusals never connect. */
	connect: () => Promise<Result<ConvexHttpClient, CliError>>;
	mode: OutputMode;
	options: RunEnvironment;
};

/** Help and command calls share one lookup, so every unknown command gets the same answer. */
function routeWords(route: Route): Promise<Outcome> | Outcome {
	const { argv, call, manifest, mode } = route;
	const approval = approvalVerb(call.positionals);
	if (approval !== undefined)
		return runApprovalVerb(approval, route);
	const [moduleWord, verbWord] = call.positionals;
	if (moduleWord === undefined) return renderText(rootScreen(manifest, mode));
	const module = manifest.modules.find((item) => item.id === moduleWord);
	if (module === undefined)
		return renderFailure(
			new CliError(
				`Unknown module "${moduleWord}".${closeMatchNote(moduleWord, manifest.modules.map((item) => item.id))}`,
				EXIT_FAILED,
				{ code: "UnknownModule" }
			),
			mode
		);
	if (verbWord === undefined) return renderText(moduleScreen(manifest, module, mode));
	const entry = findCommand(manifest, module.id, verbWord);
	if (entry === undefined) return unknownCommand(manifest, module.id, verbWord, mode);
	if (call.global.help) {
		const screen = commandScreen(entry, mode, manifest);
		if (screen.isErr()) return renderFailure(screen.error, mode, targetOf(entry, argv));
		return renderText(screen.value);
	}
	return runCommand(entry, route);
}

/** The words a call named, and the call itself, for the `next:` of a failure. */
function targetOfCall(call: ParsedCall, argv: readonly string[]): FailureTarget {
	const [moduleWord, verbWord] = call.positionals;
	return { module: moduleWord, command: verbWord, argv };
}

/** A failure loading the command list: help cannot help, so `next:` names the fix or the retry. */
function manifestFailure(
	error: CliError,
	call: ParsedCall,
	mode: OutputMode,
	argv: readonly string[]
): Outcome {
	return renderFailure(error, mode, { ...targetOfCall(call, argv), manifest: true });
}

function modeFor(call: ParsedCall, environment: RunEnvironment, target: Deployment): OutputMode {
	return {
		json: call.global.json,
		tty: environment.tty,
		colour: environment.tty && !environment.noColor,
		full: call.global.full,
		limit: limitOf(call.global),
		...carriedFlagsOf(target, environment.environment),
	};
}

/** Runs one `jfloor` call and returns what to print and the exit code. */
export async function runCli(argv: readonly string[], options: RunEnvironment): Promise<Outcome> {
	const first = parseGlobal(argv);
	if (first.isErr()) return renderFailure(first.error, PLAIN_MODE, undefined);
	const call = first.value;
	const helpVerb = call.global.help ? clientVerbOf(call.positionals.slice(0, CLIENT_VERB_WORDS)) : undefined;
	const target = deployment(call.global.deployment, options.environment);
	const mode = modeFor(call, options, target.unwrapOr(DEFAULT_DEPLOYMENT));
	// A client verb's help needs no session: it answers before the server is asked.
	if (helpVerb !== undefined) return renderText(clientVerbScreen(helpVerb, mode));
	if (target.isErr()) return renderFailure(target.error, mode, targetOfCall(call, argv));
	// The command list is public, so help answers before sign-in; the session is needed only to run a command.
	const manifest = await loadManifest(options.connectPublic(target.value), cachePath(target.value, options.home), target.value);
	if (manifest.isErr()) return manifestFailure(manifest.error, call, mode, argv);
	if (call.global.all) return renderText(allScreen(manifest.value, mode));
	const chosen = target.value;
	function connect(): Promise<Result<ConvexHttpClient, CliError>> {
		return options.connect(chosen);
	}
	return routeWords({ argv, call, deployment: target.value, manifest: manifest.value, connect, mode, options });
}
