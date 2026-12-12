import { Button } from "@j-os/design-system";
import { useLocation, useNavigate } from "@solidjs/router";
import { createMemo, Show, type JSX } from "solid-js";

import { api } from "../../../convex/_generated/api";
import { useQuery } from "../../shared/data/useQuery.ts";
import {
	logUrl,
	parseLogUrl,
	type LogUrlFilter,
} from "../../shared/log/logLinks.ts";
import { LogView } from "../../shared/log/LogView.tsx";

import { followEntry } from "./entryScroll.ts";
import {
	type LogChangeOptions,
	LogFilters,
	type LogPatch,
	type LogPerson,
} from "./LogFilters.tsx";
import { isEmptyRange, logSourceOf } from "./logModel.ts";
import styles from "./LogPage.module.scss";

/** A change drops the open entry: it may be filtered out. Only the search
 *  replaces the history entry; every other control pushes one. */
function changeUrl(
	navigate: ReturnType<typeof useNavigate>,
	current: LogUrlFilter,
	patch: LogPatch,
	options?: LogChangeOptions
): void {
	const fields: LogPatch = { ...current, ...patch, entry: undefined };
	const next: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(fields)) {
		if (value !== undefined) next[key] = value;
	}
	navigate(logUrl(next), {
		replace: options?.replace === true,
	});
}

/**
 * The board's Log page: the whole activity log behind one filter bar. Every
 * control lives in the URL (`module`, `entity`, `person`, `actor`, `from`, `to`,
 * `q`), so a link to a filtered log opens it as it was left. Same shell as the
 * other modules; no title of its own, the sidebar names the page.
 */
export function LogPage(): JSX.Element {
	const location = useLocation();
	const navigate = useNavigate();
	const url = createMemo(() =>
		parseLogUrl(new URLSearchParams(location.search))
	);
	// Everyone an actor can be: the members roster (every tier above guest,
	// and former people) and the guests roster.
	const members = useQuery(api.people.listMembers, {});
	const guests = useQuery(api.people.listGuests, {});
	const people = createMemo((): LogPerson[] | undefined => {
		const listed = members.data();
		const guestRows = guests.data();
		if (listed === undefined || guestRows === undefined) return undefined;
		return [...listed, ...guestRows];
	});
	let panel: HTMLDivElement | undefined;

	// The entry key is passed only when there is one, so the view's props
	// never carry an undefined `selectedId`.
	const viewProps = createMemo(() => {
		const entry = url().entry;
		const source = logSourceOf(url());
		return entry === undefined ? { source } : { source, selectedId: entry };
	});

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
				<Show when={url().q !== undefined}>
					<div class={styles.notice} role="status">
						<p class={styles.noticeText}>
							Entity and date filters are off while searching
						</p>
						<Button
							variant="tertiary"
							onClick={() => {
								changeUrl(
									navigate,
									url(),
									{ q: undefined },
									{ replace: true }
								);
							}}
						>
							Clear search
						</Button>
					</div>
				</Show>
				<Show
					when={!isEmptyRange(url())}
					fallback={
						<p class={styles.rangeError} role="alert">
							The To date is before the From date. Pick a To date
							on or after the From date.
						</p>
					}
				>
					<LogView {...viewProps()} />
				</Show>
			</div>
		</div>
	);
}
