import { EmptyState, Timeline, type TimelineEntry } from "@j-os/design-system";
import { createSignal, onCleanup, Show, type JSX } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

import styles from "./Timeline.demo.module.scss";

const entries: TimelineEntry[] = [
	{
		id: "sentence",
		at: 1_800_100_000_000,
		kind: "People",
		title: "Ada Lovelace changed the bio of Tom Zephyrine",
		actor: "Ada Lovelace",
		verb: "changed the bio of",
		subject: "Tom Zephyrine",
		change: { before: "Empty", after: "Product designer" },
		feature: "Community",
		icon: "edit",
	},
	{
		id: "linked-sentence",
		at: 1_800_080_000_000,
		kind: "People",
		title: "Grace Hopper approved a perk for Lea Moser",
		actor: "Grace Hopper",
		verb: "approved a perk for",
		subject: "Lea Moser",
		detail: "Gym pass",
		href: "#linked-sentence",
		feature: "Perks",
		icon: "featured_seasonal_and_gifts",
	},
	{
		id: "warning-sentence",
		at: 1_800_050_000_000,
		kind: "Space",
		title: "System could not reach the Front door lock",
		actor: "System",
		verb: "could not reach the",
		subject: "Front door lock",
		detail: "Back online after 6 min",
		feature: "Space",
		icon: "warning",
		tone: "warning",
	},
	{
		id: "1",
		at: 1_800_000_000_000,
		kind: "Transitions",
		title: "Status changed to active",
		actor: "Sara",
		icon: "check_circle",
	},
	{
		id: "2",
		at: 1_799_000_000_000,
		kind: "Comments",
		title: "Comment added",
		actor: "Marc",
		icon: "chat",
	},
	{
		id: "3",
		at: 1_798_000_000_000,
		kind: "Transitions",
		title: "Agreement signed",
		icon: "draw",
	},
	{
		id: "4",
		at: 1_797_000_000_000,
		kind: "Field edits",
		title: "Notes changed",
		detail: '"" → "strong"',
		muted: true,
	},
	{
		id: "5",
		at: 1_796_000_000_000,
		kind: "Emails",
		title: "Link expired",
		detail: "Sent 14 days ago, never opened",
		icon: "warning",
		tone: "warning",
	},
];

export const timelineDemo = defineDemo({
	title: "Timeline",
	render: (props) => (
		<Timeline
			entries={props.empty ? [] : entries}
			collapseMuted={props.collapseMuted}
			highlight={props.highlight}
			{...(props.order === "given" ? { order: "given" as const } : {})}
		>
			<Show when={props.customEmpty}>
				<Timeline.Empty>
					<EmptyState icon="history" title="No events yet" />
				</Timeline.Empty>
			</Show>
		</Timeline>
	),
	controls: {
		order: {
			type: "select",
			options: ["newest", "given"],
			default: "newest",
		},
		collapseMuted: { type: "boolean", default: true },
		empty: { type: "boolean", default: false },
		customEmpty: { type: "boolean", default: false },
		highlight: { type: "text", default: "" },
	},
	presets: {
		Collapsed: { collapseMuted: true },
		Expanded: { collapseMuted: false },
		Empty: { empty: true },
		"Custom empty": { empty: true, customEmpty: true },
		"Search Ada": { highlight: "ada" },
	},
});

/** Three days, newest first, for the collapsible-days demo. */
const dayEntries: TimelineEntry[] = [
	{
		id: "d1",
		at: 1_800_100_000_000,
		kind: "Transitions",
		title: "Status changed to active",
		actor: "Sara",
		icon: "check_circle",
	},
	{
		id: "d2",
		at: 1_800_090_000_000,
		kind: "Comments",
		title: "Comment added",
		actor: "Marc",
		icon: "chat",
	},
	{
		id: "d3",
		at: 1_799_913_600_000,
		kind: "Transitions",
		title: "Agreement signed",
		icon: "draw",
	},
	{
		id: "d4",
		at: 1_799_827_200_000,
		kind: "Comments",
		title: "Comment added",
		actor: "Marc",
		icon: "chat",
	},
	{
		id: "d5",
		at: 1_799_823_600_000,
		kind: "Transitions",
		title: "Status changed to paused",
		actor: "Sara",
		icon: "schedule",
	},
];

export const timelineCollapsibleDemo = defineDemo({
	title: "Timeline (collapsible days)",
	render: (props) => (
		<Timeline
			entries={dayEntries}
			groupByDay
			collapsibleDays
			hasMore={props.hasMore}
		/>
	),
	controls: {
		hasMore: { type: "boolean", default: false },
	},
	presets: {
		"More to load": { hasMore: true },
	},
});

const POOL_SIZE = 200;
const PAGE_SIZE = 50;
const ENTRY_SPACING_MS = 10_800_000;
const NEWEST_MS = 1_800_000_000_000;
const SELECTED_INDEX = 3;
const LOAD_DELAY_MS = 600;
const KINDS = ["Transitions", "Comments", "Field edits"];

/** Generated history, newest first, three hours apart. */
const pool: TimelineEntry[] = Array.from({ length: POOL_SIZE }, (_, index) => {
	const kind = KINDS[index % KINDS.length] ?? "Transitions";
	return {
		id: `e${String(index)}`,
		at: NEWEST_MS - index * ENTRY_SPACING_MS,
		kind,
		title: `${kind} event ${String(index + 1)}`,
		actor: index % 2 === 0 ? "Sara" : undefined,
		muted: kind === "Field edits",
		href: `#e${String(index)}`,
		selected: index === SELECTED_INDEX,
	};
});

/** A controlled timeline: the "server" pages in 50 entries at a time. */
function ControlledTimeline(): JSX.Element {
	const [shown, setShown] = createSignal(PAGE_SIZE);
	const [loading, setLoading] = createSignal(false);
	let timer: ReturnType<typeof setTimeout> | undefined;
	onCleanup(() => {
		clearTimeout(timer);
	});

	function loadMore(): void {
		if (loading() || shown() >= POOL_SIZE) return;
		setLoading(true);
		timer = setTimeout(() => {
			setShown((count) => Math.min(POOL_SIZE, count + PAGE_SIZE));
			setLoading(false);
		}, LOAD_DELAY_MS);
	}

	return (
		<div class={styles.scroll}>
			<Timeline
				entries={pool.slice(0, shown())}
				filters="none"
				virtualize
				groupByDay
				loadingMore={loading()}
				onEndReached={loadMore}
			/>
		</div>
	);
}

export const timelineControlledDemo = defineDemo({
	title: "Timeline (controlled)",
	render: () => <ControlledTimeline />,
	controls: {},
});
