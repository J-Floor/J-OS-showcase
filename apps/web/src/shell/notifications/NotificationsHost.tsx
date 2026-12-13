import { type JSX, onMount } from "solid-js";

import { resyncPush } from "../../shared/push.ts";
import { useOpenFromParameter } from "../../shared/routing/useOpenFromParameter.ts";

import { NotificationsSheet } from "./NotificationsSheet.tsx";
import {
	isNotificationsOpen,
	notificationsTab,
	openNotifications,
	setNotificationsOpen,
} from "./notificationsState.ts";

/** The query param every notification email's "Manage notifications" link
 *  carries (`convex/emails/urls.ts#manageNotificationsUrl`). */
const PARAM = "notifications";

/**
 * Mounted once in the shell. Opens the sheet from the deep link (then strips
 * the param, so a reload or a shared URL does not reopen it), and re-syncs
 * this device's push subscription on app start: push services rotate
 * endpoints, and this never prompts.
 */
export function NotificationsHost(): JSX.Element {
	useOpenFromParameter(PARAM, "open", () => {
		openNotifications({ tab: "categories" });
	});
	onMount(() => {
		void resyncPush().then((result) => {
			if (result.isErr())
				// oxlint-disable-next-line eslint/no-console -- a failed background re-sync must not break the shell; surface it for debugging
				console.error(
					"[push] could not re-sync this device",
					result.error
				);
		});
	});
	return (
		<NotificationsSheet
			open={isNotificationsOpen()}
			tab={notificationsTab()}
			onOpenChange={setNotificationsOpen}
		/>
	);
}
