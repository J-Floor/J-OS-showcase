import {
	Button,
	EmptyState,
	Query,
	Timeline,
	type TimelineEntry,
} from "@j-os/design-system";
import {
	createComputed,
	createMemo,
	createSignal,
	on,
	Show,
	type Accessor,
	type JSX,
} from "solid-js";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { LogEntry, LogFilter } from "../../../convex/lib/activity/read.ts";
import { LOG_HEAD_MAX, LOG_PAGE_SIZE } from "../../../convex/lib/constants.ts";
import { useFlooredLog } from "../data/useFlooredLog.ts";
import { useQuery } from "../data/useQuery.ts";
import { useOpenLink, useWarmLinks } from "../entity/openLink.tsx";

import { type EntryView, entryBody } from "./entryBody.ts";
import styles from "./LogView.module.scss";
import { useLogSearch, type LogSearchArgs } from "./useLogSearch.ts";

/** Whose or what's history: a person as subject, as actor, or both, or one
 *  entity key. */
type LogSubject =
	| { person: Id<"people">; side: "about" | "by" | "both" }
	| { entity: string };

/** What the view shows. `subject` is one bounded history. `filter` is the
 *  whole log, paged; `q` set turns it into a search, which uses the filter's
 *  `page`, `module`, `actor` and `person` only. Search ignores `entity`, `from` and
 *  `to`: the server's search index has no fields for them. */
export type LogSource =
	| { subject: LogSubject }
	| { filter: LogFilter; q?: string };

type LogViewProps = {
	source: LogSource;
	emptyTitle?: string;
	selectedId?: string;
};

const DEFAULT_EMPTY = "No activity yet";

function subjectOfSource(source: LogSource): LogSubject | undefined {
	return "subject" in source ? source.subject : undefined;
}

function filterOf(source: LogSource): LogFilter {
	return "filter" in source ? source.filter : {};
}

function queryOf(source: LogSource): string {
	return "filter" in source ? (source.q ?? "") : "";
}

/** Whether a row's link leads to the subject on screen: the person whose
 *  card it is, or the record whose sheet it is. Such a link goes nowhere. */
function linksHere(row: LogEntry, subject: LogSubject | undefined): boolean {
	if (subject === undefined) return false;
	if ("entity" in subject)
		return (
			row.subject !== undefined &&
			`${row.subject.table}:${row.subject.id}` === subject.entity
		);
	return row.subject === undefined && row.personId === subject.person;
}

function toEntries(
	rows: LogEntry[],
	selectedId: string | undefined,
	viewOf: (row: LogEntry) => EntryView,
	subject?: LogSubject
): TimelineEntry[] {
	return rows.map((row) => {
		const entry = entryBody(row, viewOf(row));
		return {
			...entry,
			href: linksHere(row, subject) ? undefined : entry.href,
			selected: row._id === selectedId,
		};
	});
}

/** The view one row of a subject is drawn in. On a person's "About" side the
 *  title stands alone. On "both", a row about this person stands alone, and so
 *  does a row with no person and no email. Any other row leads with its other
 *  person's name, or, for a migrated row with an email but no person, with the
 *  address it was written under. Any other subject leads with the name. */
function viewOfRow(subject: LogSubject, row: LogEntry): EntryView {
	if (!("person" in subject)) return "other";
	if (subject.side === "both")
		// The backend marks each row's sides. A row with no person and no
		// address names no one, so it is read as about them too.
		return row.sides?.includes("about") === true ||
			(row.personId === undefined && row.email === undefined)
			? "about"
			: "other";
	return subject.side === "about" ? "about" : "other";
}

/** The log as one view. A `subject` is a bounded history with client-side
 *  filters; a `filter` pages the whole log; a filter with `q` searches it.
 *  Every branch follows the source reactively: switching between them, or
 *  between subjects, mounts the branch afresh, so no rows carry over. Loading
 *  and empty states come from Query.Root. */
export function LogView(props: LogViewProps): JSX.Element {
	// Structurally equal subjects keep one identity, so the keyed Show below
	// remounts only when the subject really changes.
	const subject = createMemo(() => subjectOfSource(props.source), undefined, {
		equals: sameSubject,
	});
	return (
		<Show
			when={subject()}
			keyed
			fallback={
				<Show
					when={queryOf(props.source) !== ""}
					fallback={<FloorLog view={props} />}
				>
					<SearchLog view={props} />
				</Show>
			}
		>
			{(current) => (
				<SubjectLog
					subject={current}
					emptyTitle={props.emptyTitle}
					selectedId={props.selectedId}
				/>
			)}
		</Show>
	);
}

function sameSubject(
	left: LogSubject | undefined,
	right: LogSubject | undefined
): boolean {
	if (left === right) return true;
	if (left === undefined || right === undefined) return false;
	return JSON.stringify(left) === JSON.stringify(right);
}

/** The hrefs of the linked rows, for `useWarmLinks`. */
function hrefsOf(entries: TimelineEntry[]): string[] {
	return entries.flatMap((entry) => (entry.href ? [entry.href] : []));
}

function SubjectLog(props: {
	subject: LogSubject;
	emptyTitle?: string | undefined;
	selectedId?: string | undefined;
}): JSX.Element {
	const links = useOpenLink();
	const rows = useQuery(
		api.log.forSubject,
		() => ({ subject: props.subject }),
		// A different subject must not show the previous one's rows while
		// its own arrive.
		{ keepPreviousData: false }
	);
	return (
		<Query.Root data={rows.data()}>
			<Query.Content of={rows.data()}>
				{(list) => {
					const entries = createMemo(() =>
						toEntries(
							list(),
							props.selectedId,
							(row) => viewOfRow(props.subject, row),
							props.subject
						)
					);
					useWarmLinks(() => hrefsOf(entries()));
					return (
						<Timeline
							onOpen={(href) => {
								links.open(href);
							}}
							entries={entries()}
							groupByDay
							collapsibleDays
						>
							<Timeline.Empty>
								<EmptyState
									title={props.emptyTitle ?? DEFAULT_EMPTY}
								/>
							</Timeline.Empty>
						</Timeline>
					);
				}}
			</Query.Content>
		</Query.Root>
	);
}

const NO_CLOSED_DAYS: ReadonlySet<string> = new Set();

/** The filter as a key that reads the same whatever order its fields came
 *  in, so an equal filter never looks like a new one. */
function filterKeyOf(filter: LogFilter): string {
	return JSON.stringify(
		Object.entries(filter).sort(([left], [right]) =>
			left.localeCompare(right)
		)
	);
}

/** The days the reader closed in the floor log, held above the reader and
 *  its query so a refloor, a head error or a retry keeps them. Every filter
 *  change starts with every day open, so A to B and back to A reads as new. */
function createClosedDays(filterKey: Accessor<string>): {
	closedDays: Accessor<ReadonlySet<string>>;
	hold: (days: ReadonlySet<string>) => void;
} {
	const [closed, setClosed] =
		createSignal<ReadonlySet<string>>(NO_CLOSED_DAYS);
	// A memo passes on only a key that changed, so equal filters do not reset.
	const key = createMemo(filterKey);
	createComputed(
		on(
			key,
			() => {
				setClosed(NO_CLOSED_DAYS);
			},
			{ defer: true }
		)
	);
	return {
		closedDays: closed,
		hold: (days) => {
			setClosed(days);
		},
	};
}

/** The whole log, paged. A failed first read is retried by mounting the
 *  reader afresh: the floor is read again only when the reader mounts. */
function FloorLog(props: { view: LogViewProps }): JSX.Element {
	const [attempt, setAttempt] = createSignal(1);
	const closed = createClosedDays(() =>
		filterKeyOf(filterOf(props.view.source))
	);
	return (
		<Show when={attempt()} keyed>
			{/* oxlint-disable-next-line eslint/no-unused-vars -- Show re-runs a keyed child only when it takes the key param */}
			{(_attempt) => (
				<FloorReader
					view={props.view}
					closedDays={closed.closedDays}
					onClosedDaysChange={closed.hold}
					onRetry={() => {
						setAttempt((count) => count + 1);
					}}
				/>
			)}
		</Show>
	);
}

/** The timeline of a paged list, with the end-of-list loader. A failed page
 *  waits for "Try again" (see RetryNote): the end stays in view, so asking
 *  again here would loop while offline. */
function PagedTimeline(props: {
	rows: Accessor<LogEntry[] | undefined>;
	loadingMore: Accessor<boolean>;
	loadMoreFailed: Accessor<boolean>;
	loadMore: () => void;
	selectedId: string | undefined;
	emptyTitle: string;
	/** Search keeps the server's relevance order; the floor log groups by day. */
	ranked?: boolean;
	/** The floor log's closed days, held above the query. */
	closedDays?: Accessor<ReadonlySet<string>>;
	onClosedDaysChange?: (days: ReadonlySet<string>) => void;
	/** Whether older entries can load: the oldest day's count reads "(N+)". */
	hasMore?: Accessor<boolean>;
	/** The search text, marked in each row's title. */
	highlight?: string | undefined;
}): JSX.Element {
	const links = useOpenLink();
	return (
		<Query.Root data={props.rows()}>
			<Query.Content of={props.rows()}>
				{(rows) => {
					const entries = createMemo(() =>
						toEntries(rows(), props.selectedId, () => "other")
					);
					useWarmLinks(() => hrefsOf(entries()));
					return (
						<Timeline
							onOpen={(href) => {
								links.open(href);
							}}
							entries={entries()}
							filters="none"
							virtualize
							{...(props.ranked
								? { order: "given" as const }
								: { groupByDay: true, collapsibleDays: true })}
							collapsedDays={props.closedDays?.()}
							onCollapsedDaysChange={props.onClosedDaysChange}
							hasMore={props.hasMore?.()}
							highlight={props.highlight}
							onEndReached={() => {
								if (!props.loadMoreFailed()) props.loadMore();
							}}
							loadingMore={props.loadingMore()}
						>
							<Timeline.Empty>
								<EmptyState title={props.emptyTitle} />
							</Timeline.Empty>
						</Timeline>
					);
				}}
			</Query.Content>
		</Query.Root>
	);
}

/** The note and "Try again" under a list whose later page failed. */
function RetryNote(props: {
	when: boolean;
	note: string;
	onRetry: () => void;
}): JSX.Element {
	return (
		<Show when={props.when}>
			<div class={styles.retry}>
				<p class={styles.note}>{props.note}</p>
				<Button variant="tertiary" onClick={props.onRetry}>
					Try again
				</Button>
			</div>
		</Show>
	);
}

function FloorReader(props: {
	view: LogViewProps;
	closedDays: Accessor<ReadonlySet<string>>;
	onClosedDaysChange: (days: ReadonlySet<string>) => void;
	onRetry: () => void;
}): JSX.Element {
	const log = useFlooredLog({
		queries: api.log,
		pageSize: LOG_PAGE_SIZE,
		headMax: LOG_HEAD_MAX,
		start: () => true,
		args: () => ({ filter: filterOf(props.view.source) }),
	});
	return (
		<Show
			when={!log.failed()}
			fallback={
				<EmptyState title="Couldn't load the log">
					<Button variant="tertiary" onClick={props.onRetry}>
						Try again
					</Button>
				</EmptyState>
			}
		>
			<PagedTimeline
				rows={log.rows}
				loadingMore={log.loadingMore}
				loadMoreFailed={log.loadMoreFailed}
				loadMore={() => {
					void log.loadMore();
				}}
				selectedId={props.view.selectedId}
				emptyTitle={props.view.emptyTitle ?? DEFAULT_EMPTY}
				closedDays={props.closedDays}
				onClosedDaysChange={props.onClosedDaysChange}
				hasMore={log.canLoadMore}
			/>
			<RetryNote
				when={log.loadMoreFailed()}
				note="Couldn't load older entries."
				onRetry={() => {
					void log.loadMore();
				}}
			/>
		</Show>
	);
}

function SearchLog(props: { view: LogViewProps }): JSX.Element {
	const search = useLogSearch((): LogSearchArgs => {
		const filter = filterOf(props.view.source);
		return {
			text: queryOf(props.view.source),
			...(filter.page !== undefined && { page: filter.page }),
			...(filter.module !== undefined && { module: filter.module }),
			...(filter.actor !== undefined && { actor: filter.actor }),
			...(filter.person !== undefined && { person: filter.person }),
		};
	});
	return (
		<Show
			when={!search.failed()}
			fallback={
				<EmptyState title="Couldn't search the log">
					<Button
						variant="tertiary"
						onClick={() => {
							search.retry();
						}}
					>
						Try again
					</Button>
				</EmptyState>
			}
		>
			<PagedTimeline
				rows={search.rows}
				loadingMore={search.loadingMore}
				loadMoreFailed={search.loadMoreFailed}
				loadMore={search.loadMore}
				selectedId={props.view.selectedId}
				emptyTitle="Nothing matches that search"
				ranked
				highlight={queryOf(props.view.source)}
			/>
			<RetryNote
				when={search.loadMoreFailed()}
				note="Couldn't load more matches."
				onRetry={() => {
					search.retry();
				}}
			/>
		</Show>
	);
}
