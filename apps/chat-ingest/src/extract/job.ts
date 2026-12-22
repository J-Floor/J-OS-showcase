import { guarded } from "@j-os/result";
import { err, Result } from "neverthrow";

import { describeConfigError, loadConfig } from "../config.ts";
import { unexpected } from "../errors.ts";
import { partsOf, type Parts } from "../parts.ts";

import { describeRunError, runNight } from "./night.ts";

/** The run's summary line, or the reason it failed. The chat is closed whatever happens. */
export async function extractJob(
	environment: Record<string, string | undefined>,
	night: typeof runNight = runNight
): Promise<Result<string, string>> {
	const loaded = loadConfig(environment);
	if (loaded.isErr()) return err(describeConfigError(loaded.error));
	const opened = Result.fromThrowable(
		(): Parts => partsOf(loaded.value),
		unexpected
	)();
	if (opened.isErr()) return err(describeRunError(opened.error));
	const parts = opened.value;
	const counts = await guarded(() => night(parts, Date.now()), unexpected);
	parts.chat.close();
	return counts
		.map(
			(done) =>
				`Posted ${done.event} events, ${done.congrats} congrats, ${done.opinion} opinions`
		)
		.mapErr(describeRunError);
}
