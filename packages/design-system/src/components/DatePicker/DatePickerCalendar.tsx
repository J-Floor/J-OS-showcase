import { DatePicker as ArkDatePicker } from "@ark-ui/solid/date-picker";
import { type ComponentProps, type JSX, Index } from "solid-js";
import { Portal } from "solid-js/web";

import {
	type WithPartClasses,
	getPartStyles,
} from "../../utils/partStyling.ts";
import { Icon } from "../Icon/Icon.tsx";

import styles from "./DatePicker.module.scss";

/** The calendar, portalled; it stays mounted once opened so it animates out. */
export function CalendarPopover(
	props: WithPartClasses<"content" | "positioner"> & {
		setContent: (element: HTMLElement) => void;
	}
): JSX.Element {
	return (
		<Portal>
			<ArkDatePicker.Positioner
				class={getPartStyles(styles, props, "positioner")}
			>
				<ArkDatePicker.Content
					class={getPartStyles(styles, props, "content")}
					ref={props.setContent}
				>
					<Calendar />
				</ArkDatePicker.Content>
			</ArkDatePicker.Positioner>
		</Portal>
	);
}

/** The day view of the calendar. */
function DayView(): JSX.Element {
	return (
		<ArkDatePicker.View view="day" class={styles.view}>
			<ArkDatePicker.Context>
				{(api) => (
					<>
						<ViewControl />
						<ArkDatePicker.Table class={styles.table}>
							<ArkDatePicker.TableHead>
								<ArkDatePicker.TableRow>
									<Index each={api().weekDays}>
										{(weekDay) => (
											<ArkDatePicker.TableHeader
												class={styles.weekday}
											>
												{weekDay().short}
											</ArkDatePicker.TableHeader>
										)}
									</Index>
								</ArkDatePicker.TableRow>
							</ArkDatePicker.TableHead>
							<ArkDatePicker.TableBody>
								<Index each={api().weeks}>
									{(week) => (
										<CellRow
											cells={week()}
											value={(day) => day}
											label={(day) => day.day}
										/>
									)}
								</Index>
							</ArkDatePicker.TableBody>
						</ArkDatePicker.Table>
					</>
				)}
			</ArkDatePicker.Context>
		</ArkDatePicker.View>
	);
}

/** One row of a calendar view's grid: a pickable cell per day, month or
 *  year, carrying its `value` and showing its `label`. */
function CellRow<Cell>(props: {
	cells: Cell[];
	value: (
		cell: Cell
	) => ComponentProps<typeof ArkDatePicker.TableCell>["value"];
	label: (cell: Cell) => JSX.Element;
}): JSX.Element {
	return (
		<ArkDatePicker.TableRow>
			<Index each={props.cells}>
				{(cell) => (
					<ArkDatePicker.TableCell value={props.value(cell())}>
						<ArkDatePicker.TableCellTrigger class={styles.cell}>
							{props.label(cell())}
						</ArkDatePicker.TableCellTrigger>
					</ArkDatePicker.TableCell>
				)}
			</Index>
		</ArkDatePicker.TableRow>
	);
}

/** The month view of the calendar. */
function MonthView(): JSX.Element {
	return (
		<ArkDatePicker.View view="month" class={styles.view}>
			<ArkDatePicker.Context>
				{(api) => (
					<>
						<ViewControl />
						<ArkDatePicker.Table class={styles.table}>
							<ArkDatePicker.TableBody>
								<Index
									each={api().getMonthsGrid({
										columns: 4,
										format: "short",
									})}
								>
									{(months) => (
										<CellRow
											cells={months()}
											value={(month) => month.value}
											label={(month) => month.label}
										/>
									)}
								</Index>
							</ArkDatePicker.TableBody>
						</ArkDatePicker.Table>
					</>
				)}
			</ArkDatePicker.Context>
		</ArkDatePicker.View>
	);
}

/** The year view of the calendar. */
function YearView(): JSX.Element {
	return (
		<ArkDatePicker.View view="year" class={styles.view}>
			<ArkDatePicker.Context>
				{(api) => (
					<>
						<ViewControl />
						<ArkDatePicker.Table class={styles.table}>
							<ArkDatePicker.TableBody>
								<Index
									each={api().getYearsGrid({
										columns: 4,
									})}
								>
									{(years) => (
										<CellRow
											cells={years()}
											value={(year) => year.value}
											label={(year) => year.label}
										/>
									)}
								</Index>
							</ArkDatePicker.TableBody>
						</ArkDatePicker.Table>
					</>
				)}
			</ArkDatePicker.Context>
		</ArkDatePicker.View>
	);
}

/** Day / month / year calendar views. */
function Calendar(): JSX.Element {
	return (
		<>
			<DayView />
			<MonthView />
			<YearView />
		</>
	);
}

/** Prev / view-switch / next header, shared across the three views. */
function ViewControl(): JSX.Element {
	return (
		<div class={styles.viewControl}>
			<ArkDatePicker.PrevTrigger class={styles.navTrigger}>
				<Icon>chevron_left</Icon>
			</ArkDatePicker.PrevTrigger>
			<ArkDatePicker.ViewTrigger class={styles.viewTrigger}>
				<ArkDatePicker.RangeText />
			</ArkDatePicker.ViewTrigger>
			<ArkDatePicker.NextTrigger class={styles.navTrigger}>
				<Icon>chevron_right</Icon>
			</ArkDatePicker.NextTrigger>
		</div>
	);
}
