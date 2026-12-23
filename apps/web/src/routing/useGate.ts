import { createMemo } from "solid-js";

import { api } from "../../convex/_generated/api";
import { authClient } from "../lib/auth.ts";
import { ottPending } from "../shared/data/convex.ts";
import { useQuery } from "../shared/data/useQuery.ts";
import { useSessionAnswer } from "../shared/data/useSessionAnswer.ts";

import { gateOf } from "./bootMachine.ts";
import { useRole } from "./useRole.ts";

/** Who is at the gate, from the session, role and onboarding queries. */
export function useGate() {
	const session = authClient.useSession();
	const role = useRole();
	const onboarding = useQuery(api.onboarding.getState, {});
	const answer = useSessionAnswer(session);
	const isSessionPending = createMemo(
		() => answer.isPending() || ottPending()
	);
	function signedIn() {
		return Boolean(session().data);
	}
	const gate = createMemo(() =>
		gateOf({
			isSessionPending: isSessionPending(),
			isSignedIn: signedIn(),
			role: role.data(),
			needsOnboarding: onboarding.data()?.needsOnboarding,
		})
	);
	return { gate, signedIn, isSessionPending };
}
