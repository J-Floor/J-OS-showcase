import type { CommitProblem } from "./commitDraft.ts";

/** The error text of a field whose draft has a commit problem: the message
 *  for a blank required draft or a draft that is not a value, else the
 *  field's own error. */
export function problemErrorText(
	problem: CommitProblem,
	messages: { required: string; invalid: string },
	fallback: string | undefined
): string | undefined {
	if (problem === "required") return messages.required;
	if (problem === "invalid") return messages.invalid;
	return fallback;
}
