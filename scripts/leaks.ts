import { checkLeaks } from "./mirror/leakCheck.ts";
import {
	detectUnregisteredAgentSession,
	notifySessionRestart,
} from "./spindle/sessionMarker.ts";

const LEAKS_TIMEOUT_MS = 600_000;
const LEAK_EXIT = 1;
const ERROR_EXIT = 2;
const INTERRUPTED_EXIT = 130;

if (import.meta.main) {
	process.on("SIGINT", () => process.exit(INTERRUPTED_EXIT));
	const unregisteredSession = detectUnregisteredAgentSession(
		process.cwd(),
		process.env
	);
	if (unregisteredSession !== undefined) {
		console.error(
			notifySessionRestart(process.cwd(), unregisteredSession.agent, {
				env: process.env,
			})
		);
		process.exit(LEAK_EXIT);
	}
	const result = checkLeaks(process.cwd(), LEAKS_TIMEOUT_MS);
	if (result.status === "missing") {
		console.error(
			"No leak gate in this checkout (scripts/mirror/realTree.gate.ts)."
		);
		process.exit(ERROR_EXIT);
	}
	process.stdout.write(result.output);
	if (result.status === "leak") process.exitCode = LEAK_EXIT;
	if (result.status === "error") {
		console.error(`The leak check could not run: ${result.cause}`);
		process.exitCode = ERROR_EXIT;
	}
}
