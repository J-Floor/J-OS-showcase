import { Button } from "@j-os/design-system";
import { type Accessor, createMemo, Show, type JSX } from "solid-js";

import { api } from "../../../convex/_generated/api";
import { useQuery } from "../data/useQuery.ts";

import type { LogPerson } from "./LogFilters.tsx";
import type { LogUrlFilter } from "./logLinks.ts";
import { isEmptyRange, logSourceOf } from "./logModel.ts";
import styles from "./LogResults.module.scss";
import { LogView } from "./LogView.tsx";

/** Everyone an actor can be, for the filter bar's person picker: the members
 *  roster (every tier above guest, and former people) and the guests roster. */
export function useLogPeople(): Accessor<LogPerson[] | undefined> {
	const members = useQuery(api.people.listMembers, {});
	const guests = useQuery(api.people.listGuests, {});
	return createMemo((): LogPerson[] | undefined => {
		const listed = members.data();
		const guestRows = guests.data();
		if (listed === undefined || guestRows === undefined) return undefined;
		return [...listed, ...guestRows];
	});
}

/** The log a filter bar drives: a notice while searching, an error for a To
 *  date before the From date, else the rows. */
export function LogResults(props: {
	url: Accessor<LogUrlFilter>;
	onClearSearch: () => void;
	emptyTitle?: string;
}): JSX.Element {
	// The entry key is passed only when there is one, so the view's props
	// never carry an undefined `selectedId`.
	const viewProps = createMemo(() => {
		const entry = props.url().entry;
		const source = logSourceOf(props.url());
		const base =
			props.emptyTitle === undefined
				? { source }
				: { source, emptyTitle: props.emptyTitle };
		return entry === undefined ? base : { ...base, selectedId: entry };
	});
	return (
		<>
			<Show when={props.url().q !== undefined}>
				<div class={styles.notice} role="status">
					<p class={styles.noticeText}>
						Entity and date filters are off while searching
					</p>
					<Button variant="tertiary" onClick={props.onClearSearch}>
						Clear search
					</Button>
				</div>
			</Show>
			<Show
				when={!isEmptyRange(props.url())}
				fallback={
					<p class={styles.rangeError} role="alert">
						The To date is before the From date. Pick a To date on
						or after the From date.
					</p>
				}
			>
				<LogView {...viewProps()} />
			</Show>
		</>
	);
}
