import { guarded } from "@j-os/result";
import { ok } from "neverthrow";

function keepCause(cause: unknown) {
	return cause;
}

/** Runs a step; a throw or rejection (a bug, a throwing callback) gives `fallback`, so one failing step ends only its own poll. */
export async function orFallback<T>(
	run: () => Promise<T>,
	fallback: T
): Promise<T> {
	const settled = await guarded(async () => ok(await run()), keepCause);
	return settled.unwrapOr(fallback);
}
