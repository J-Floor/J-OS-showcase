import { useLocation, useNavigate } from "@solidjs/router";
import { createMemo, type JSX } from "solid-js";

import {
	type LogChangeOptions,
	LogFilters,
} from "../../shared/log/LogFilters.tsx";
import {
	logUrl,
	parseLogUrl,
	type LogUrlFilter,
} from "../../shared/log/logLinks.ts";
import { applyLogPatch, type LogPatch } from "../../shared/log/logModel.ts";
import { LogResults, useLogPeople } from "../../shared/log/LogResults.tsx";

import { followEntry } from "./entryScroll.ts";
import styles from "./LogPage.module.scss";

/** Writes a filter change into the URL. Only the search replaces the
 *  history entry; every other control pushes one. */
function changeUrl(
	navigate: ReturnType<typeof useNavigate>,
	current: LogUrlFilter,
	patch: LogPatch,
	options?: LogChangeOptions
): void {
	navigate(logUrl(applyLogPatch(current, patch)), {
		replace: options?.replace === true,
	});
}

/**
 * The board's Log page: the whole activity log behind one filter bar. Every
 * control lives in the URL (`page`, `module`, `entity`, `person`, `actor`, `from`,
 * `to`, `q`), so a link to a filtered log opens it as it was left. Same shell as the
 * other modules; no title of its own, the sidebar names the page.
 */
export function LogPage(): JSX.Element {
	const location = useLocation();
	const navigate = useNavigate();
	const url = createMemo(() =>
		parseLogUrl(new URLSearchParams(location.search))
	);
	const people = useLogPeople();
	let panel: HTMLDivElement | undefined;

	followEntry(
		() => panel,
		// tsgolint-disable-next-line solid-reactivity -- followEntry reads the accessor inside its own createEffect, so it is tracked
		() => url().entry
	);

	return (
		<div class={styles.console}>
			<div class={styles.bar}>
				<LogFilters
					url={url}
					people={people}
					onChange={(patch, options) => {
						changeUrl(navigate, url(), patch, options);
					}}
				/>
			</div>
			<div class={styles.panel} ref={panel}>
				<LogResults
					url={url}
					onClearSearch={() => {
						changeUrl(
							navigate,
							url(),
							{ q: undefined },
							{ replace: true }
						);
					}}
				/>
			</div>
		</div>
	);
}
