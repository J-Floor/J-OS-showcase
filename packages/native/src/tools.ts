/**
 * The download-and-install steps for the released addons and the source
 * tools. `fetch.ts` (the manual `native:fetch` script) and
 * `scripts/install-tools.ts` (the `postinstall` hook) both run the steps from
 * `nativeToolFetches`, so each download lives once.
 *
 * Every step resolves to a Result and never rejects: a failure is an Err
 * that names the tool. A tool with no build for this platform is an Ok with
 * status "no build here", not a failure.
 */
import { err, ok, type Result, ResultAsync } from "neverthrow";

import { downloadAsset, type FetchFunction } from "./download.ts";
import { type Fetched, fetchSourceTool } from "./fetchSourceTool.ts";
import { installArchive } from "./install.ts";

import {
	checkedReleaseEntry,
	DEFAULT_CONTEXT,
	type NativeContext,
	releasePlatform,
} from "./index.js";

/**
 * `already there`: nothing downloaded. `installed`: downloaded now.
 * `skipped`: the pin does not match these sources, or no release is pinned
 * yet, so CI or a rebuild must fix it. `no build here`: this platform has
 * no build, and a retry cannot change that.
 */
export type ToolStatus =
	| "already there"
	| "installed"
	| "skipped"
	| "no build here";

/** What one tool did, with the one line that describes it. */
export type ToolOutcome = { status: ToolStatus; line: string };

/** The seams the tests replace: the pins, the network and local archives (`--archive`). */
type ToolDeps = {
	context: NativeContext;
	fetch: FetchFunction;
	archives: ReadonlyMap<string, string>;
};

/** One tool to fetch: its name, the command that fixes it by hand, and the step itself. */
export type ToolFetch = {
	name: string;
	command: string;
	fetch: () => Promise<Result<ToolOutcome, string>>;
};

const NATIVE_FETCH_COMMAND = "bun run native:fetch";

/** The steps for every released addon and every source tool pinned in pin.json, with the real pins and network. */
export function nativeToolFetches(
	archives: ReadonlyMap<string, string> = new Map()
): ToolFetch[] {
	const deps: ToolDeps = {
		context: DEFAULT_CONTEXT,
		fetch: (url, init) => fetch(url, init),
		archives,
	};
	return [...releasedAddonFetches(deps), ...sourceToolFetches(deps)];
}

/** One fetch step for each released addon pinned in pin.json. */
function releasedAddonFetches(deps: ToolDeps): ToolFetch[] {
	return Object.keys(deps.context.pins.released).map((name) => ({
		name,
		command: NATIVE_FETCH_COMMAND,
		fetch: () => fetchReleasedAddon(name, deps),
	}));
}

/** One fetch step for each source tool pinned in pin.json. */
function sourceToolFetches(deps: ToolDeps): ToolFetch[] {
	return Object.keys(deps.context.pins.source).map((name) => ({
		name,
		command: NATIVE_FETCH_COMMAND,
		fetch: () => fetchSourceToolOutcome(name, deps),
	}));
}

/** Downloads, checks and installs a released addon, unless it is already in place. */
async function fetchReleasedAddon(
	name: string,
	deps: ToolDeps
): Promise<Result<ToolOutcome, string>> {
	const pinned = releasePlatform(name, deps.context);
	if (pinned.isErr()) {
		return ok({ status: "no build here", line: pinned.error });
	}
	const { entry, platform } = pinned.value;
	const present = checkedReleaseEntry(name, deps.context);
	if (present.isOk()) {
		return ok({
			status: "already there",
			line: `${name}: already installed`,
		});
	}
	const bytes = await archiveBytes(name, entry, platform.asset, deps);
	if (bytes.isErr()) return err(`${name}: ${bytes.error}`);
	const installed = installArchive(name, bytes.value, deps.context);
	if (installed.isErr()) return err(installed.error);
	return ok({
		status: "installed",
		line: `${name}: ${installed.value} (${entry.repo}@${entry.tag}, ${platform.asset})`,
	});
}

/** Gets a source tool's pinned prebuilt build and says what happened. */
async function fetchSourceToolOutcome(
	name: string,
	deps: ToolDeps
): Promise<Result<ToolOutcome, string>> {
	const fetched = await fetchSourceTool(name, {
		context: deps.context,
		fetch: deps.fetch,
	});
	return fetched.map((value) => outcomeOf(name, value));
}

/** The released addon's archive: the `--archive` file when one was given, else its pinned download. */
function archiveBytes(
	name: string,
	entry: { repo: string; tag: string },
	asset: string,
	deps: ToolDeps
): ResultAsync<Uint8Array, string> {
	const local = deps.archives.get(name);
	if (local !== undefined) {
		return ResultAsync.fromPromise(Bun.file(local).bytes(), String);
	}
	return downloadAsset(
		{ repo: entry.repo, tag: entry.tag, asset },
		deps.fetch
	);
}

/** The outcome of a source tool, with the line to print for it. */
function outcomeOf(name: string, fetched: Fetched): ToolOutcome {
	if (fetched === "already installed") {
		return { status: "already there", line: `${name}: already installed` };
	}
	if (fetched === "installed") {
		return { status: "installed", line: `${name}: installed` };
	}
	const { kind, message } = fetched.skipped;
	return {
		status: kind === "platform" ? "no build here" : "skipped",
		line: message,
	};
}
