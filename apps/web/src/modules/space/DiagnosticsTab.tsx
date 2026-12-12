import { Button } from "@j-os/design-system";
import type { JSX } from "solid-js";

import { logUrl } from "../../shared/log/logLinks.ts";
import { LogView } from "../../shared/log/LogView.tsx";

import styles from "./DiagnosticsTab.module.scss";
import { LockHealthCard } from "./LockHealthCard.tsx";

/**
 * Board-only door ops view: per-lock reachability, then the shared activity
 * log filtered to the door module (grants, revokes, app unlocks and locks,
 * and the door's reaction to each). "Open in log" opens the same filter on
 * the full log page.
 */
export function DiagnosticsTab(): JSX.Element {
	return (
		<div class={styles.panel}>
			<LockHealthCard />
			<section class={styles.log}>
				<h2 class={styles.heading}>Door log</h2>
				<LogView
					source={{ filter: { module: "door" } }}
					emptyTitle="No door operations recorded yet"
				/>
				<div>
					<Button
						as="a"
						href={logUrl({ module: "door" })}
						variant="tertiary"
					>
						Open in log
					</Button>
				</div>
			</section>
		</div>
	);
}
