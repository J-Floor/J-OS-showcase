import { useMutation } from "convex-solidjs";
import type { FunctionArgs } from "convex/server";
import { createSignal } from "solid-js";

import { api } from "../../../convex/_generated/api";
import { call } from "../../lib/call.ts";
import { createActionError } from "../createActionError.ts";

/**
 * The board's decisions on a chat suggestion. Each one resolves to whether it
 * went through; a refusal shows in `error` (cleared when `key`, the suggestion
 * shown, changes) and `pending` is true while any decision runs.
 */
export function useSuggestionActions(key?: () => string | undefined) {
	const approveEventMutation = useMutation(api.chatSuggestions.approveEvent);
	const approveMutation = useMutation(api.chatSuggestions.approve);
	const changeKindMutation = useMutation(api.chatSuggestions.changeKind);
	const rejectMutation = useMutation(api.chatSuggestions.reject);
	const markDoneMutation = useMutation(api.chatSuggestions.markDone);
	const removeMutation = useMutation(api.chatSuggestions.remove);
	const { error, trackResult } = createActionError(key);
	const [running, setRunning] = createSignal(0);

	async function run(
		promise: Promise<unknown>,
		fallback: string
	): Promise<boolean> {
		setRunning((count) => count + 1);
		const result = await trackResult(call(promise, fallback));
		setRunning((count) => count - 1);
		return result.isOk();
	}

	return {
		approveEvent: (
			args: FunctionArgs<typeof api.chatSuggestions.approveEvent>
		) =>
			run(
				approveEventMutation.mutateAsync(args),
				"Could not create the event."
			),
		approve: (args: FunctionArgs<typeof api.chatSuggestions.approve>) =>
			run(approveMutation.mutateAsync(args), "Could not approve it."),
		changeKind: (
			args: FunctionArgs<typeof api.chatSuggestions.changeKind>
		) =>
			run(
				changeKindMutation.mutateAsync(args),
				"Could not change the suggestion type."
			),
		reject: (args: FunctionArgs<typeof api.chatSuggestions.reject>) =>
			run(rejectMutation.mutateAsync(args), "Could not reject it."),
		markDone: (args: FunctionArgs<typeof api.chatSuggestions.markDone>) =>
			run(markDoneMutation.mutateAsync(args), "Could not mark it done."),
		remove: (args: FunctionArgs<typeof api.chatSuggestions.remove>) =>
			run(removeMutation.mutateAsync(args), "Could not remove it."),
		error,
		pending: () => running() > 0,
	};
}

export type SuggestionActions = ReturnType<typeof useSuggestionActions>;
