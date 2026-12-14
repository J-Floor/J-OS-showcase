// Where the CLI keeps its files under the home folder. Every reader and writer takes its
// folder from here, so the layout is stated once.
import { join } from "node:path";

import type { Deployment } from "./config.ts";

const CONFIG_DIR = [".config", "jfloor"];
const CACHE_DIR = [".cache", "jfloor"];
const APPROVALS_DIR = "approvals";

/** The folder for the login tokens, one file per deployment. */
export function configDirectory(home: string): string {
	return join(home, ...CONFIG_DIR);
}

/** The folder for cached files: the command list and the stored approvals. */
export function cacheDirectory(home: string): string {
	return join(home, ...CACHE_DIR);
}

/** The folder that holds every deployment's approval folder. Records written before those folders sit here, flat. */
export function approvalsRootDirectory(home: string): string {
	return join(cacheDirectory(home), APPROVALS_DIR);
}

/** The folder for one deployment's stored approvals, one file per approval id. */
export function approvalsDirectory(home: string, target: Deployment): string {
	return join(approvalsRootDirectory(home), target);
}
