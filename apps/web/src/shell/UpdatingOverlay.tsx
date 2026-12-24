import { Logo } from "@j-os/design-system";
import { onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";

import { APP_ROOT_ID } from "../lib/constants.ts";
import {
	isUpdateLogoComplete,
	isUpdating,
	updateProgress,
} from "../lib/pwaUpdates.ts";

import { LogoCaption } from "./LogoCaption.tsx";
import styles from "./UpdatingOverlay.module.scss";

/** Makes the app root inert for as long as it is mounted, so Tab and screen
 * readers cannot reach the controls underneath the overlay. */
function InertRoot() {
	onMount(() => {
		const root = document.getElementById(APP_ROOT_ID);
		if (!root) return;
		root.setAttribute("inert", "");
		onCleanup(() => {
			root.removeAttribute("inert");
		});
	});
	return null;
}

function fraction() {
	const progress = updateProgress();
	if (!progress) return 0;
	return progress.total === 0 ? 1 : progress.done / progress.total;
}

const FULL_PERCENT = 100;

function caption() {
	const progress = updateProgress();
	if (!progress) return "Updating the app…";
	if (isUpdateLogoComplete()) return "Restarting…";
	if (progress.total === 0) return "Updating the app…";
	return `Updating · ${Math.floor((progress.done * FULL_PERCENT) / progress.total)}%`;
}

/**
 * Full-screen "Updating the app…" cover, shown while a new build installs
 * over the running one. The reload onto the new build removes it; without
 * it, the old UI followed by a sudden reload looks like a bug. It also blocks
 * pointer and keyboard input, so nothing is edited in the UI that is about to
 * be replaced. The logo itself shows the worker's download progress.
 */
export function UpdatingOverlay(props: { onLogoComplete: () => void }) {
	return (
		<Show when={isUpdating()}>
			<InertRoot />
			<Portal>
				<div
					class={styles.overlay}
					role="status"
					aria-label="Updating the app"
				>
					<div
						class={styles.progress}
						// oxlint-disable-next-line jos/no-hidden-role -- the logo itself is the bar; Ark's Progress puts the role on its track, not around the logo, and the test pins the logo as the bar
						role="progressbar"
						aria-label="Download progress"
						aria-valuenow={
							updateProgress()?.total === 0
								? 1
								: updateProgress()?.done
						}
						aria-valuemax={Math.max(
							1,
							updateProgress()?.total ?? 1
						)}
					>
						<Logo
							class={styles.logo}
							progress={fraction()}
							onComplete={props.onLogoComplete}
						/>
					</div>
					<LogoCaption text={caption()} />
				</div>
			</Portal>
		</Show>
	);
}
