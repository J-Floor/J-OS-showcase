// Where the CLI keeps its files under the home folder. Every reader and writer takes its
// folder from here, so the layout is stated once.
import { join } from "node:path";

const CONFIG_DIR = [".config", "jfloor"];
const CACHE_DIR = [".cache", "jfloor"];
const APPROVALS_DIR = "approvals";

/** The folder for the login tokens, one file per deployment. */
export function configDirectory(home: string): string {
	return join(home, ...CONFIG_DIR);
}

/** The folder for cached files: the command list and the published endpoints. */
export function cacheDirectory(home: string): string {
	return join(home, ...CACHE_DIR);
}

/** The folder for stored approvals, one file per approval id. */
export function approvalsDirectory(home: string): string {
	return join(cacheDirectory(home), APPROVALS_DIR);
}
