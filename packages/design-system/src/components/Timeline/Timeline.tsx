/* oxlint-disable max-lines -- the rail is one cohesive module: its day headers, rows, kind filters and end-of-list loader share one windowing and motion wiring, and splitting the file would scatter it */
import { Key } from "@solid-primitives/keyed";
import {
	type Accessor,
	createMemo,
	For,
	Show,
	untrack,
	type JSX,
} from "solid-js";

import { ICONS } from "../../icons.ts";
import {
	GROUP_KEY_ATTR,
	nameByAttributes,
	toggleListWithMotion,
} from "../../utils/listMotion.ts";
import { createListWindow, type ListWindow } from "../../utils/listWindow.ts";
import { createSlotPart } from "../../utils/presence.tsx";
import { Accordion } from "../Accordion/Accordion.tsx";
import { Button } from "../Button/Button.tsx";
import { EmptyState } from "../EmptyState/EmptyState.tsx";
import { Skeleton } from "../Skeleton/Skeleton.tsx";
import { ToggleChip } from "../ToggleChip/ToggleChip.tsx";

import styles from "./Timeline.module.scss";
import { createCollapsedDays } from "./timelineCollapsed.ts";
import { dayLabel, todayClock } from "./timelineDay.ts";
import { createEndOfList } from "./timelineEnd.ts";
import {
	lineOfKind,
	buildTimelineItems,
	firstOfEachId,
	lineKey,
	type TimelineItem,
} from "./timelineItems.ts";
import { createKindFilter, type KindFilter } from "./timelineKinds.ts";
import {
	ENTRY_ID_ATTR,
	EntryRow,
	endsRun,
	type TimelineEntry,
} from "./TimelineRow.tsx";

export type { TimelineEntry } from "./TimelineRow.tsx";

const ESTIMATED_LINE_HEIGHT = 49;

/** A row's name for a list motion: its entry id. */
const timelineNameOf = nameByAttributes(ENTRY_ID_ATTR);

/** How the rows are ordered and whether day headers split them. The two do not
 *  mix: day headers under an order the reader did not get from `at` would
 *  group rows that are not in time order. */
type OrderProps =
	| {
			/** "newest" (default) sorts by `at`, newest first. Day headers
			 *  between rows when `groupByDay`. Reactive. */
			order?: "newest" | undefined;
			groupByDay?: boolean | undefined;
	  }
	| {
			/** "given" keeps the order of `entries`, for a list the server
			 *  already ranked (search matches). Reactive. */
			order: "given";
			groupByDay?: false | undefined;
	  };

type TimelineBaseProps = {
	entries: TimelineEntry[];
	/** Start with every `muted` kind filtered out. Default true. */
	collapseMuted?: boolean | undefined;
	/** Controlled: the parent filters (server-side). No kind toggles render.
	 *  Default "internal". */
	filters?: "internal" | "none" | undefined;
	/** Called when the last row nears the viewport. */
	onEndReached?: (() => void) | undefined;
	loadingMore?: boolean | undefined;
	/** Render only the rows in view (@tanstack/solid-virtual, as Table does).
	 *  Fixed at mount. */
	virtualize?: boolean | undefined;
	/** Each day header opens and closes its day's rows, as an Accordion header.
	 *  Needs `groupByDay`. Fixed at mount. */
	collapsibleDays?: boolean | undefined;
	/** The parent's hold on the closed days, for a list that remounts (a refloor
	 *  or a head error). Without it the Timeline keeps its own. */
	collapsedDays?: ReadonlySet<string> | undefined;
	/** Called with the new closed set when a day opens or closes. */
	onCollapsedDaysChange?: ((days: ReadonlySet<string>) => void) | undefined;
	/** More entries may load after these: the oldest day's count reads `(N+)`,
	 *  since its entries may continue on the next page. */
	hasMore?: boolean | undefined;
	/** Opens a linked row the app's way (a record's peek, which grows out of
	 *  the row's title link). Without it, or on a click with a modifier key or to
	 *  another origin, the link is the browser's. */
	onOpen?: ((href: string) => void) | undefined;
	/** The search text: its matches are marked in each row's title. Empty or
	 *  absent marks nothing. Reactive. */
	highlight?: string | undefined;
	/** Parts: a `Timeline.Empty` replaces the default empty state. */
	children?: JSX.Element;
};

export type TimelineProps = TimelineBaseProps & OrderProps;

/** `Timeline.Empty`: shown in place of the default empty state when there
 *  are no entries. */
const emptyPart = createSlotPart("Timeline", "Empty", "Timeline");

/** The day a group of rail lines belongs to. */
function DayHeader(props: {
	at: number;
	index: number;
	measure?: ((element: HTMLElement) => void) | undefined;
}): JSX.Element {
	return (
		<li
			ref={(element) => {
				props.measure?.(element);
			}}
			data-index={props.index}
			class={styles.day}
			role="presentation"
		>
			<h3 class={styles.dayLabel}>
				{dayLabel(props.at, todayClock()())}
			</h3>
		</li>
	);
}

/** A day header that opens and closes its day's rows: the design system's
 *  Accordion header, a heading of level 3, with the count in muted text after
 *  the label, as a table's group header shows it. Its toggle runs as a list
 *  motion of the rail's rows. */
function CollapsibleDayHeader(props: {
	at: number;
	index: number;
	dayKey: string;
	count: number;
	isOpenEnded: boolean;
	collapsed: boolean;
	onOpenChange: (dayKey: string, isOpen: boolean) => void;
	measure?: ((element: HTMLElement) => void) | undefined;
}): JSX.Element {
	let item: HTMLLIElement | undefined;
	return (
		<li
			ref={(element) => {
				item = element;
				props.measure?.(element);
			}}
			data-index={props.index}
			{...{ [GROUP_KEY_ATTR]: props.dayKey }}
			role="presentation"
		>
			<Accordion.Root
				value={props.collapsed ? [] : [props.dayKey]}
				onValueChange={(details) => {
					const isOpen = details.value.length > 0;
					toggleListWithMotion({
						list: item?.closest("ul") ?? null,
						rows: ":scope > li",
						nameOf: timelineNameOf,
						isCollapsing: !isOpen,
						toggle: () => {
							props.onOpenChange(props.dayKey, isOpen);
						},
					});
				}}
			>
				<Accordion.Item value={props.dayKey}>
					<Accordion.ItemTitle headerOnly heading={3}>
						{dayLabel(props.at, todayClock()())}{" "}
						<span class={styles.dayCount}>
							({props.count}
							{props.isOpenEnded ? "+" : ""})
						</span>
					</Accordion.ItemTitle>
				</Accordion.Item>
			</Accordion.Root>
		</li>
	);
}

/** One toggle per kind, each with its entry count. */
function KindFilters(props: {
	kinds: { kind: string; count: number }[];
	isOn: (kind: string) => boolean;
	onToggle: (kind: string) => void;
}): JSX.Element {
	return (
		<div class={styles.filters}>
			<For each={props.kinds}>
				{(group) => (
					<ToggleChip
						isPressed={props.isOn(group.kind)}
						onPressedChange={() => {
							props.onToggle(group.kind);
						}}
					>
						{group.kind} ({group.count})
					</ToggleChip>
				)}
			</For>
		</div>
	);
}

/** What the list shows in place of rows: the default empty state when there
 *  are no entries (or `Timeline.Empty`), and "No matches" when the filters hide
 *  every entry. */
function EmptyMessage(props: {
	hasEntries: boolean;
	hasVisible: boolean;
	onClear: () => void;
}): JSX.Element {
	return (
		<>
			<Show when={!props.hasEntries}>
				<emptyPart.Slot fallback={<EmptyState />} />
			</Show>
			<Show when={props.hasEntries && !props.hasVisible}>
				<EmptyState icon={ICONS.noMatches} title="No matches">
					<Button variant="secondary" onClick={props.onClear}>
						Clear filters
					</Button>
				</EmptyState>
			</Show>
		</>
	);
}

/** A day line of the rail: a plain day header, or the collapsible one when the
 *  days open and close. */
function DayLine(props: {
	day: Extract<TimelineItem<TimelineEntry>, { kind: "day" }>;
	collapsible: boolean;
	onOpenDay: (dayKey: string, isOpen: boolean) => void;
	measure: (element: HTMLElement) => void;
}): JSX.Element {
	return (
		<Show
			when={props.collapsible}
			fallback={
				<DayHeader
					at={props.day.at}
					index={props.day.index}
					measure={props.measure}
				/>
			}
		>
			<CollapsibleDayHeader
				at={props.day.at}
				index={props.day.index}
				dayKey={props.day.key}
				count={props.day.count}
				isOpenEnded={props.day.isOpenEnded}
				collapsed={props.day.collapsed}
				onOpenChange={props.onOpenDay}
				measure={props.measure}
			/>
		</Show>
	);
}

/** The rail's lines in one `<ul>`: windowed (spacers and a measured window)
 *  when `windowing` is set, else every line. */
function RailLines(props: {
	lines: Accessor<TimelineItem<TimelineEntry>[]>;
	windowing: ListWindow<TimelineItem<TimelineEntry>> | undefined;
	isUnderDay: Accessor<boolean>;
	onOpen: ((href: string) => void) | undefined;
	collapsible: boolean;
	onOpenDay: (dayKey: string, isOpen: boolean) => void;
	terms: string[];
}): JSX.Element {
	function measure(element: HTMLElement): void {
		props.windowing?.measure(element);
	}
	return (
		<ul
			ref={(element) => {
				props.windowing?.listRef(element);
			}}
			class={styles.list}
			classList={{ [styles.windowed]: props.windowing !== undefined }}
			style={
				props.windowing
					? {
							"--timeline-pad-top": `${String(props.windowing.padTop())}px`,
							"--timeline-pad-bottom": `${String(props.windowing.padBottom())}px`,
						}
					: undefined
			}
		>
			<Key
				each={props.windowing?.visible() ?? props.lines()}
				by={lineKey}
			>
				{(line) => (
					<>
						<Show when={lineOfKind(line(), "day")}>
							{(day) => (
								<DayLine
									day={day()}
									collapsible={props.collapsible}
									onOpenDay={props.onOpenDay}
									measure={measure}
								/>
							)}
						</Show>
						<Show when={lineOfKind(line(), "entry")}>
							{(row) => (
								<EntryRow
									entry={row().entry}
									index={row().index}
									measure={measure}
									isUnderDay={props.isUnderDay()}
									isLastInRun={endsRun(
										props.lines(),
										row().index
									)}
									onOpen={props.onOpen}
									terms={props.terms}
								/>
							)}
						</Show>
					</>
				)}
			</Key>
		</ul>
	);
}

/** The search words: the query split on spaces, so each word marks on its own,
 *  and a blank or trailing space marks nothing. */
function searchTerms(query: string | undefined): string[] {
	return query?.trim().split(/\s+/).filter(Boolean) ?? [];
}

/** Day headers only make sense in the time order "newest" gives: a "given"
 *  order (the server's ranking) can interleave days, so it never groups. */
function byDay(
	order: TimelineProps["order"],
	groupByDay: boolean | undefined
): boolean {
	return order !== "given" && groupByDay === true;
}

/** The entries in the requested order. "newest" sorts a copy, so the caller's
 *  array is never reordered. */
function ordered(
	entries: readonly TimelineEntry[],
	order: "newest" | "given"
): TimelineEntry[] {
	if (order === "given") return [...entries];
	// oxlint-disable-next-line eslint/id-length -- conventional comparator parameter names
	return [...entries].sort((a, b) => b.at - a.at);
}

const LOADING_ROW_COUNT = 3;

/** The list's end: the sentinel that asks for more as it scrolls into view,
 *  and the loader while more is on its way. */
function ListEnd(props: {
	isWatched: boolean;
	watch: (element: HTMLDivElement) => void;
	loadingMore: boolean;
}): JSX.Element {
	return (
		<>
			<Show when={props.isWatched}>
				<div
					class={styles.sentinel}
					ref={(element) => {
						props.watch(element);
					}}
				/>
			</Show>
			<Show when={props.loadingMore}>
				<div role="status">
					<span class={styles.statusText}>Loading more</span>
				</div>
				<ul class={styles.loader} aria-hidden="true">
					<For each={Array.from({ length: LOADING_ROW_COUNT })}>
						{() => (
							<li class={styles.entry}>
								<span class={styles.rail}>
									<Skeleton class={styles.tileShimmer} />
								</span>
								<span class={styles.body}>
									<Skeleton width="medium" />
									<Skeleton width="short" />
								</span>
							</li>
						)}
					</For>
				</ul>
			</Show>
		</>
	);
}

/**
 * Vertical history rail: newest first by default, one row per event, filtered by kind.
 *
 * The filter is per KIND, not one "show muted entries" boolean, so a reader
 * can look at one kind of event alone as well as hide the noisy ones.
 * `collapseMuted` decides only the initial state.
 *
 * With no entries it shows an `EmptyState`, or a `Timeline.Empty` child
 * when there is one. With entries that the filters hide, it says so and
 * offers to clear the filters.
 *
 * Controlled use (`filters="none"`): the parent does the filtering, so no
 * kind toggles render and every entry shows. `onEndReached` fires once per
 * entry count when the end of the list scrolls into view; `loadingMore` shows
 * a loader there. `virtualize` is fixed at mount; `groupByDay` is reactive.
 */
export function Timeline(props: TimelineProps): JSX.Element {
	// The entries as the rail shows them: sorted, one per id. Kind counts and
	// toggles read this, so they count what renders.
	const unique = createMemo(() =>
		firstOfEachId(ordered(props.entries, props.order ?? "newest"))
	);

	const terms = createMemo(() => searchTerms(props.highlight));

	const filter: KindFilter = createKindFilter({
		entries: unique,
		collapseMuted: () => props.collapseMuted ?? true,
		controlled: () => props.filters === "none",
	});

	const visible = createMemo(() =>
		unique().filter((entry) => filter.on(entry.kind))
	);

	// Fixed at mount, like `virtualize`: a timeline either has collapsible days
	// or it does not.
	const isCollapsible = untrack(() => props.collapsibleDays === true);
	const collapsedDays = createCollapsedDays(() => props);
	const lines = createMemo(() =>
		buildTimelineItems(
			visible(),
			byDay(props.order, props.groupByDay),
			collapsedDays.collapsed(),
			props.hasMore === true
		)
	);

	const windowing = untrack(() => props.virtualize)
		? createListWindow(lines, lineKey, ESTIMATED_LINE_HEIGHT)
		: undefined;

	const end = createEndOfList({
		count: () => props.entries.length,
		loadingMore: () => props.loadingMore === true,
		onEndReached: () => {
			props.onEndReached?.();
		},
	});

	return (
		<emptyPart.Scope>
			{props.children}
			<div
				class={styles.timeline}
				ref={(element) => {
					windowing?.scrollRef(element);
				}}
			>
				{/* One kind is not a filter, it is a label. */}
				<Show
					when={props.filters !== "none" && filter.kinds().length > 1}
				>
					<KindFilters
						kinds={filter.kinds()}
						isOn={filter.on}
						onToggle={filter.toggle}
					/>
				</Show>
				<EmptyMessage
					hasEntries={props.entries.length > 0}
					hasVisible={visible().length > 0}
					onClear={filter.clear}
				/>
				<Show when={visible().length > 0}>
					<RailLines
						lines={lines}
						windowing={windowing}
						isUnderDay={() => byDay(props.order, props.groupByDay)}
						onOpen={props.onOpen}
						collapsible={isCollapsible}
						onOpenDay={collapsedDays.setOpen}
						terms={terms()}
					/>
				</Show>
				<ListEnd
					isWatched={
						props.onEndReached !== undefined &&
						props.entries.length > 0
					}
					watch={end.watch}
					loadingMore={props.loadingMore === true}
				/>
			</div>
		</emptyPart.Scope>
	);
}

Timeline.Empty = emptyPart.Part;
