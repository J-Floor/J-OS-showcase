import { Button, ExceptionDisplay, ICONS } from "@j-os/design-system";
import { Show, type ParentProps } from "solid-js";

import { api } from "../../convex/_generated/api";
import { isOlder } from "../../convex/lib/builds.ts";
import { BUILD_ID } from "../lib/buildId.ts";
import { APP_NAME } from "../lib/constants.ts";
import { checkForUpdateNow, isUpdating } from "../lib/pwaUpdates.ts";
import { useQuery } from "../shared/data/useQuery.ts";

import styles from "./UpdateGate.module.scss";

const UPDATE_TITLE = `Update ${APP_NAME}`;

/** Checks for the new build first, so the reload loads it rather than the
 *  same bundle again. */
async function checkThenReload(): Promise<void> {
	const isInstalling = await checkForUpdateNow();
	if (!isInstalling && !isUpdating()) window.location.reload();
}

function UpdateNotice() {
	return (
		<div class={styles.fill}>
			<ExceptionDisplay
				status="warning"
				icon={ICONS.refresh}
				title={UPDATE_TITLE}
				description="This version of the app is too old to keep working."
			>
				<Button
					onClick={() => {
						void checkThenReload();
					}}
				>
					Reload
				</Button>
			</ExceptionDisplay>
		</div>
	);
}

/**
 * Replaces the app with an update notice when this bundle is older than the
 * backend's minimum build. Sits above the auth gate, so signed-out visitors
 * see it too. While the minimum is loading, the app renders as usual.
 */
export function UpdateGate(props: ParentProps) {
	const minBuild = useQuery(api.app.minBuild, {});
	function tooOld(): boolean {
		const min = minBuild.data();
		return min !== undefined && isOlder(BUILD_ID, min);
	}
	return (
		<Show when={!tooOld()} fallback={<UpdateNotice />}>
			{props.children}
		</Show>
	);
}
