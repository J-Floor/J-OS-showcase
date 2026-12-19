import { Button } from "@j-os/design-system";
import { createSignal, type JSX } from "solid-js";

import { LogFilters } from "../../shared/log/LogFilters.tsx";
import { logUrl, type LogUrlFilter } from "../../shared/log/logLinks.ts";
import { applyLogPatch, type LogPatch } from "../../shared/log/logModel.ts";
import { LogResults, useLogPeople } from "../../shared/log/LogResults.tsx";

import styles from "./DiagnosticsTab.module.scss";
import { LockHealthCard } from "./LockHealthCard.tsx";

/** The door log is the activity log pinned to the door module. */
const DOOR_LOG: LogUrlFilter = { module: "door" };

/**
 * Board-only door ops view: how each lock is doing, then the shared activity
 * log pinned to the door module (grants, revokes, app unlocks and locks, and
 * the door's reaction to each), behind the Log page's own filter bar without
 * its module chips. The filters live in this tab's state, not the URL; "Open
 * all logs" carries them to the Log page.
 */
export function DiagnosticsTab(): JSX.Element {
	const [filter, setFilter] = createSignal<LogUrlFilter>(DOOR_LOG);
	const people = useLogPeople();
	function change(patch: LogPatch): void {
		setFilter((current) => ({
			...applyLogPatch(current, patch),
			...DOOR_LOG,
		}));
	}
	return (
		<div class={styles.panel}>
			<LockHealthCard />
			<section class={styles.log}>
				<div class={styles.header}>
					<h2 class={styles.heading}>Door log</h2>
					<Button as="a" href={logUrl(filter())} variant="tertiary">
						Open all logs
					</Button>
				</div>
				<LogFilters
					url={filter}
					people={people}
					onChange={change}
					hideModules
				/>
				<LogResults
					url={filter}
					onClearSearch={() => {
						change({ q: undefined });
					}}
					emptyTitle="No door operations recorded yet"
				/>
			</section>
		</div>
	);
}
