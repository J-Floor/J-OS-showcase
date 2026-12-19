/**
 * Runs the pinned Gale binary with strict config enforcement and the pinned
 * Stylelint compatibility version, forwarding all caller arguments.
 */
import { spawnSync } from "node:child_process";

import {
	ensureGaleBinary,
	formatFetchError,
	ROOT,
	STYLELINT_VERSION,
} from "./fetch.ts";

const TOOL_ERROR_EXIT = 2;

const binaryResult = await ensureGaleBinary(ROOT, {
	report: (message) => {
		console.error(`gale: ${message}`);
	},
});

if (binaryResult.isErr()) {
	console.error(`gale: ${formatFetchError(binaryResult.error)}`);
	process.exit(TOOL_ERROR_EXIT);
}

const callerArguments = process.argv.slice(2);
const hasFormatter = callerArguments.some(
	(argument) =>
		argument === "-f" ||
		argument === "--formatter" ||
		argument.startsWith("--formatter=") ||
		argument.startsWith("-f=")
);

const args = [
	"--strict-config",
	"--stylelint-version",
	STYLELINT_VERSION,
	...(hasFormatter ? [] : ["--formatter", "agent"]),
	...callerArguments,
];

const outcome = spawnSync(binaryResult.value, args, { stdio: "inherit" });
if (outcome.error !== undefined) {
	console.error(
		`gale: failed to run ${binaryResult.value}: ${outcome.error.message}`
	);
	process.exit(TOOL_ERROR_EXIT);
}

process.exit(outcome.status ?? TOOL_ERROR_EXIT);
