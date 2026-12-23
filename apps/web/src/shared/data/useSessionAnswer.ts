import { createEffect, createMemo, onCleanup } from "solid-js";

import type { authClient } from "../../lib/auth.ts";

type SessionAccessor = ReturnType<typeof authClient.useSession>;

export const SESSION_RETRY_MS = 3000;

/**
 * Whether the server still has to say who is signed in. A request that failed
 * on the network (no HTTP status) is no answer: the person may well be signed
 * in, so it is asked again instead of being read as signed out.
 */
export function useSessionAnswer(session: SessionAccessor) {
	const hasFailed = createMemo(() => {
		const { data, error } = session();
		return !data && Boolean(error) && !error?.status;
	});
	createEffect(() => {
		if (!hasFailed()) return;
		const timer = setTimeout(() => {
			void session().refetch();
		}, SESSION_RETRY_MS);
		onCleanup(() => {
			clearTimeout(timer);
		});
	});
	return { isPending: () => session().isPending || hasFailed() };
}
