import { useAction } from "convex-solidjs";
import { Show } from "solid-js";

import { api } from "../../../convex/_generated/api";
import { createLinkConfirmation } from "../../shared/publicForm/linkConfirmation.ts";
import type { SignUpPrefill } from "../../shared/publicForm/signUpPrefill.ts";

import { BadgePill } from "./badge/BadgeText.tsx";
import { WifiConfirmScreen } from "./ConfirmScreen.tsx";

/**
 * Public, unauthenticated `/visitor/confirm?token=<token>` page the confirm
 * link in the visitor email lands on: confirms the token via
 * `visitors.confirmVisitor` and, on success, shows the visitor's badge with
 * their name and the Wi-Fi. Dispatches no lifecycle event — see
 * `ConfirmApplication` for why that matters.
 */
export function VisitorConfirm() {
	const confirm = useAction(api.visitors.confirmVisitor);
	const { status, response } = createLinkConfirmation((args) =>
		confirm.mutateAsync(args)
	);
	function fullName(): string | undefined {
		const who = response()?.who;
		return who ? `${who.firstName} ${who.lastName}` : undefined;
	}

	return (
		<WifiConfirmScreen
			status={status()}
			isVerified={status() === "verified" || status() === "already"}
			wifi={response()?.wifi}
			name={fullName()}
			expiredDetail="Register again to get a fresh link."
			next={
				<Show when={response()?.who} keyed>
					{(who) => (
						<BadgePill
							href="/sign-up"
							state={
								{
									firstName: who.firstName,
									lastName: who.lastName,
									email: who.email,
								} satisfies SignUpPrefill
							}
						>
							Apply to J floor
						</BadgePill>
					)}
				</Show>
			}
		/>
	);
}
