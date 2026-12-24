import {
	Icon,
	IconButton,
	Morph,
	OWN_GESTURES_ATTR,
	morphTitle,
} from "@j-os/design-system";
import { For, Show, type Accessor } from "solid-js";

import type { Id } from "../../../../convex/_generated/dataModel";
import { DAYS_PER_WEEK } from "../../../../convex/lib/constants.ts";
import { ICONS } from "../../../shared/icons.ts";
import { ProjectCard } from "../ProjectCard.tsx";

import styles from "./ProjectTimeline.module.scss";
import type { Timeline, TimelineBar, ViewMode } from "./timeline.ts";
import type {
	createBarDrag,
	createNewRangeDrag,
} from "./timelineInteraction.ts";

export function px(value: number): string {
	return `${String(value)}px`;
}

type TimelineProps = { timeline: Accessor<Timeline> };

/** The left column: a card per project (with a "jump to project" button), and
 *  the "New" row's label. */
export function TimelineLabels(
	props: TimelineProps & {
		taskCount: (bar: TimelineBar) => number | undefined;
		onSelect: (id: Id<"projects">) => void;
		onHoverIntent?: (() => void) | undefined;
		scrollToOffset: (offset: number, dayWidth: number) => void;
	}
) {
	return (
		<div class={styles.labels}>
			<div class={styles.labelHeader} />
			<For each={props.timeline().bars}>
				{(bar) => (
					<div class={styles.labelRow}>
						<ProjectCard
							id={bar.id}
							name={bar.name}
							leaderName={bar.leaderName}
							taskCount={props.taskCount(bar)}
							onClick={() => {
								props.onSelect(bar.id);
							}}
							onHoverIntent={props.onHoverIntent}
						/>
						<IconButton
							tooltipLabel="Jump to project"
							onClick={() => {
								props.scrollToOffset(
									bar.offset,
									props.timeline().dayWidth
								);
							}}
						>
							my_location
						</IconButton>
					</div>
				)}
			</For>
			<div class={styles.labelNew}>
				<Icon>{ICONS.add}</Icon> New
			</div>
		</div>
	);
}

function isCurrentTick(
	timeline: Timeline,
	offset: number,
	span: number
): boolean {
	return (
		timeline.todayOffset !== null &&
		timeline.todayOffset >= offset &&
		timeline.todayOffset < offset + span
	);
}

/** The month band and the day/week tick row above the bars. */
export function TimelineHeader(props: TimelineProps) {
	function timeline() {
		return props.timeline();
	}
	return (
		<div class={styles.header}>
			<div class={styles.band}>
				<For each={timeline().months}>
					{(month) => (
						<div
							class={styles.bandCell}
							style={{
								"--cell-start": px(
									month.offset * timeline().dayWidth
								),
								"--cell-size": px(
									month.span * timeline().dayWidth
								),
							}}
						>
							<span>{month.label}</span>
						</div>
					)}
				</For>
			</div>
			<div class={styles.tickRow}>
				<For each={timeline().ticks}>
					{(tk) => (
						<div
							classList={{
								[styles.tickCell]: true,
								[styles.weekendTick]: tk.weekend === true,
								[styles.currentTick]: isCurrentTick(
									timeline(),
									tk.offset,
									tk.span
								),
							}}
							style={{
								"--cell-start": px(
									tk.offset * timeline().dayWidth
								),
								"--cell-size": px(
									tk.span * timeline().dayWidth
								),
							}}
						>
							<span>{tk.label}</span>
						</div>
					)}
				</For>
			</div>
		</div>
	);
}

/** The gridlines: month boundaries and the today marker. */
function TimelineGridLines(props: TimelineProps) {
	function timeline() {
		return props.timeline();
	}
	return (
		<>
			<div class={styles.lines} />
			<For each={timeline().months}>
				{(month) => (
					<Show when={month.offset > 0}>
						<div
							class={styles.monthLine}
							style={{
								"--line-start": px(
									month.offset * timeline().dayWidth
								),
							}}
						/>
					</Show>
				)}
			</For>
			<Show when={timeline().todayOffset !== null}>
				<div
					class={styles.today}
					data-part="timeline-today"
					style={{
						"--line-start": px(
							(timeline().todayOffset ?? 0) * timeline().dayWidth
						),
					}}
				/>
			</Show>
		</>
	);
}

/** One project's bar. It shows the project: a click opens its sheet out of
 *  the bar, and the sheet closes back into it. */
function TimelineBarView(
	props: TimelineProps & {
		bar: TimelineBar;
		barDrag: ReturnType<typeof createBarDrag>;
	}
) {
	return (
		<Morph
			morphId={props.bar.id}
			asChild={(morph) => (
				<div
					{...morph()}
					class={styles.bar}
					// Dragged to move or resize: never a tab swipe.
					{...{ [OWN_GESTURES_ATTR]: "" }}
					style={{
						"--bar-start": px(
							props.barDrag.barLeft(props.bar, props.timeline())
						),
						"--bar-size": px(
							props.barDrag.barWidth(props.bar, props.timeline())
						),
					}}
					// oxlint-disable-next-line react/forbid-dom-props -- the bar is placed absolutely and dragged: a tooltip would need a wrapper around it, or its own pointer handlers and styles on it
					title={props.bar.name}
					onPointerDown={(event) => {
						props.barDrag.barPointerDown(event, props.bar);
					}}
					onPointerMove={props.barDrag.barPointerMove}
					onPointerUp={props.barDrag.barPointerUp}
				>
					<span class={styles.handle} data-handle="start" />
					<span class={styles.barLabel} {...morphTitle}>
						{props.bar.name}
					</span>
					<span class={styles.handle} data-handle="end" />
				</div>
			)}
		/>
	);
}

/** The bars area: gridlines, a draggable bar per project, and the "New"
 *  row you drag across to create a project. */
export function TimelineBody(
	props: TimelineProps & {
		barDrag: ReturnType<typeof createBarDrag>;
		newDrag: ReturnType<typeof createNewRangeDrag>;
	}
) {
	function timeline() {
		return props.timeline();
	}
	return (
		<div class={styles.body}>
			<TimelineGridLines timeline={props.timeline} />
			<For each={timeline().bars}>
				{(bar) => (
					<div class={styles.row}>
						<TimelineBarView
							bar={bar}
							timeline={props.timeline}
							barDrag={props.barDrag}
						/>
					</div>
				)}
			</For>
			<div
				class={styles.newRow}
				data-part="timeline-new-row"
				// Dragged across to create a project: never a tab swipe.
				{...{ [OWN_GESTURES_ATTR]: "" }}
				onPointerDown={(event) => {
					props.newDrag.newPointerDown(event);
				}}
				onPointerMove={(event) => {
					props.newDrag.newPointerMove(event);
				}}
				onPointerUp={(event) => {
					props.newDrag.newPointerUp(event);
				}}
			>
				<Show when={props.newDrag.newRange()}>
					{(range) => (
						<div
							ref={props.newDrag.setPreview}
							class={styles.newPreview}
							style={{
								"--preview-start": px(
									Math.min(range().a, range().b) *
										timeline().dayWidth
								),
								"--preview-size": px(
									(Math.abs(range().a - range().b) + 1) *
										timeline().dayWidth
								),
							}}
						/>
					)}
				</Show>
			</div>
		</div>
	);
}

/** Width of a minor gridline column: a day, a week, or (month mode, which
 *  has none) the whole canvas. */
export function columnWidth(timeline: Timeline, mode: ViewMode): number {
	if (mode === "month") return timeline.totalDays * timeline.dayWidth;
	return mode === "day"
		? timeline.dayWidth
		: timeline.dayWidth * DAYS_PER_WEEK;
}
