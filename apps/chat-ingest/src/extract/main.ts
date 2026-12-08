/* oxlint-disable eslint/no-console -- the extractor is a CLI job; it prints its summary or the failure message, never chat text */
import { extractJob } from "./job.ts";

const outcome = await extractJob(process.env);
if (outcome.isOk()) console.log(outcome.value);
else {
	console.error(`Extraction run failed: ${outcome.error}`);
	process.exitCode = 1;
}
