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
import { followLink } from "../../utils/morph.ts";
import { createSlotPart } from "../../utils/presence.tsx";
import { Button } from "../Button/Button.tsx";
import { EmptyState } from "../EmptyState/EmptyState.tsx";
import { Icon, type IconProps } from "../Icon/Icon.tsx";
import { Skeleton } from "../Skeleton/Skeleton.tsx";
import { ToggleChip } from "../ToggleChip/ToggleChip.tsx";

import styles from "./Timeline.module.scss";
import { createEndOfList } from "./timelineEnd.ts";
import {
	lineOfKind,
	buildTimelineItems,
	firstOfEachId,
	lineKey,
	type TimelineItem,
} from "./timelineItems.ts";
import { createKindFilter, type KindFilter } from "./timelineKinds.ts";
import { createTimelineWindow, type TimelineWindow } from "./timelineWindow.ts";

export type TimelineEntry = {
	/** Unique within the timeline: the rail keys its lines by id, and a second
	 *  entry with the same id is dropped (the first one wins). */
	id: string;
	/** Epoch ms. */
	at: number;
	/** Material Symbols ligature. Default `ICONS.event`. */
	icon?: IconProps["children"];
	title: string;
	detail?: string | undefined;
	actor?: string | undefined;
	/** Filter bucket. One toggle is rendered per distinct kind. */
	kind: string;
	/** Low-signal entries (e.g. field edits): their kind starts filtered out.
	 *  They are drawn like any other row: dimmed text reads as disabled. */
	muted?: boolean | undefined;
	/** Makes the whole row a link (the title's link box covers the row). */
	href?: string | undefined;
	/** Highlights the row (deep link). */
	selected?: boolean | undefined;
	/** Colours the title and detail as a warning, a linked title too. */
	tone?: "warning" | undefined;
};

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
	/** The app's router. A linked row then opens through it, and an overlay
	 *  the new page opens grows out of the row. Without it, or on a click
	 *  with a modifier key, the link is the browser's. */
	navigate?: ((href: string) => void) | undefined;
	/** Parts: a `Timeline.Empty` replaces the default empty state. */
	children?: JSX.Element;
};

export type TimelineProps = TimelineBaseProps & OrderProps;

/** `Timeline.Empty`: shown in place of the default empty state when there
 *  are no entries. */
const emptyPart = createSlotPart("Timeline", "Empty", "Timeline");

const DEFAULT_ICON = ICONS.event;

/** A link into this app: anything else stays the browser's. */
function isSameOrigin(href: string): boolean {
	return new URL(href, location.href).origin === location.origin;
}

/** A click the browser should keep: another button, or with a modifier key
 *  (a new tab or window). */
function isModifiedClick(event: MouseEvent): boolean {
	return (
		event.button !== 0 ||
		event.altKey ||
		event.ctrlKey ||
		event.metaKey ||
		event.shiftKey
	);
}

function formatDate(at: number): string {
	return new Date(at).toLocaleDateString(undefined, {
		year: "numeric",
		month: "short",
		day: "numeric",
	});
}

/** When a row happened: its time under a day header, which already names the
 *  day; else its date and time. */
function formatWhen(at: number, isUnderDay: boolean): string {
	const time = new Date(at).toLocaleTimeString(undefined, {
		hour: "2-digit",
		minute: "2-digit",
	});
	return isUnderDay ? time : `${formatDate(at)}, ${time}`;
}

/** One event on the rail. */
function EntryRow(props: {
	entry: TimelineEntry;
	index: number;
	measure: (element: HTMLElement) => void;
	isUnderDay: boolean;
	navigate: ((href: string) => void) | undefined;
}): JSX.Element {
	let row: HTMLLIElement | undefined;
	function follow(event: MouseEvent, href: string): void {
		const { navigate } = props;
		if (!navigate || !row || isModifiedClick(event) || !isSameOrigin(href))
			return;
		event.preventDefault();
		const isLeavingPage =
			new URL(href, location.href).pathname !== location.pathname;
		void followLink(
			row,
			() => {
				navigate(href);
			},
			{ isLeavingPage }
		);
	}
	return (
		<li
			ref={(element) => {
				row = element;
				props.measure(element);
			}}
			data-index={props.index}
			data-tone={props.entry.tone}
			class={styles.entry}
			classList={{
				[styles.selected]: props.entry.selected,
			}}
			aria-current={props.entry.selected ? "true" : undefined}
		>
			<span class={styles.rail}>
				<Icon>{props.entry.icon ?? DEFAULT_ICON}</Icon>
			</span>
			<span class={styles.body}>
				<Show
					when={props.entry.href}
					fallback={
						<span class={styles.title}>{props.entry.title}</span>
					}
				>
					{(href) => (
						<a
							class={styles.titleLink}
							href={href()}
							onClick={(event) => {
								follow(event, href());
							}}
						>
							{props.entry.title}
						</a>
					)}
				</Show>
				<Show when={props.entry.detail}>
					<span class={styles.detail}>{props.entry.detail}</span>
				</Show>
				<span class={styles.meta}>
					{formatWhen(props.entry.at, props.isUnderDay)}
					<Show when={props.entry.actor}>
						{(actor) => <> · {actor()}</>}
					</Show>
				</span>
			</span>
		</li>
	);
}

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
			<h3 class={styles.dayLabel}>{formatDate(props.at)}</h3>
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

/** The rail's lines in one `<ul>`: windowed (spacers and a measured window)
 *  when `windowing` is set, else every line. */
function RailLines(props: {
	lines: Accessor<TimelineItem<TimelineEntry>[]>;
	windowing: TimelineWindow<TimelineItem<TimelineEntry>> | undefined;
	isUnderDay: Accessor<boolean>;
	navigate: ((href: string) => void) | undefined;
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
								<DayHeader
									at={day().at}
									index={day().index}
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
									navigate={props.navigate}
								/>
							)}
						</Show>
					</>
				)}
			</Key>
		</ul>
	);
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
									<Skeleton class={styles.railShimmer} />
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

	const filter: KindFilter = createKindFilter({
		entries: unique,
		collapseMuted: () => props.collapseMuted ?? true,
		controlled: () => props.filters === "none",
	});

	const visible = createMemo(() =>
		unique().filter((entry) => filter.on(entry.kind))
	);

	function isUnderDay(): boolean {
		return byDay(props.order, props.groupByDay);
	}
	const lines = createMemo(() => buildTimelineItems(visible(), isUnderDay()));

	// Fixed at mount: a timeline either windows its lines or it does not.
	const windowing = untrack(() => props.virtualize)
		? createTimelineWindow(lines, lineKey)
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
				<Show when={props.entries.length === 0}>
					<emptyPart.Slot fallback={<EmptyState />} />
				</Show>
				<Show when={props.entries.length > 0 && visible().length === 0}>
					<EmptyState icon={ICONS.noMatches} title="No matches">
						<Button variant="secondary" onClick={filter.clear}>
							Clear filters
						</Button>
					</EmptyState>
				</Show>
				<Show when={visible().length > 0}>
					<RailLines
						lines={lines}
						windowing={windowing}
						isUnderDay={isUnderDay}
						navigate={props.navigate}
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
