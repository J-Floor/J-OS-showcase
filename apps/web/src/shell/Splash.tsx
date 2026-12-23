import { Logo } from "@j-os/design-system";
import { Show } from "solid-js";

import { BootHint } from "./BootHint.tsx";
import styles from "./Splash.module.scss";

/**
 * The boot splash's logo: the J floor mark, shown (by the boot
 * gate's `BrandReveal`) while the session / role / onboarding queries
 * resolve. Covers the unavoidable auth-resolution delay with a single splash
 * so the app never flashes an intermediate (e.g. "no access") state on the
 * way in. While the gate is pending, a text under the logo explains a wait
 * without progress.
 */
export function Splash(props: {
	progress: number | undefined;
	isGatePending: boolean;
	onComplete: () => void;
}) {
	return (
		<>
			<Logo
				progress={props.progress}
				onComplete={props.onComplete}
				variant="logo"
				class={styles.logo}
			/>
			<div class={styles.hint} role="status">
				<Show when={props.isGatePending}>
					<BootHint progress={props.progress} />
				</Show>
			</div>
		</>
	);
}
