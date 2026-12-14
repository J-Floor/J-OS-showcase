import { DatePicker, PropertyRow, Switch } from "@j-os/design-system";
import { Show, type Accessor, type JSX } from "solid-js";

import type { Doc, Id } from "../../../convex/_generated/dataModel";
import {
	SITE_TIMEZONE,
	composeZoned,
	formatZoned,
	zonedDate,
	zonedLocalFromEpoch,
} from "../../../convex/lib/time.ts";
import { tvCutoff } from "../../../convex/lib/tv/eventCutoff.ts";
import { NO_PICTURE_DETAIL } from "../../../convex/lib/tv/eventTvStatus.ts";
import {
	type CardMode,
	isShown,
	ModeValue,
	modeOf,
} from "../../shared/entity/cardMode.tsx";
import { SheetSection } from "../../shared/entity/SheetSection.tsx";
import { END_OF_DAY_TIME } from "../../shared/eventTimes.ts";
import type { SyncedField } from "../../shared/syncedField.ts";

import type { PatchEvent } from "./EventDetails.tsx";
import type { EventField, EventValues } from "./EventRows.tsx";
import { saveWith, yesOrNo } from "./EventRows.tsx";
import styles from "./EventSheet.module.scss";
import { eventFields } from "./fields.ts";

/** What the sync last did with the event's slide, in plain words; undefined when there is nothing to say (off the TV, or not synced yet). */
function tvStatusText(
	event: Pick<Doc<"events">, "showOnTv" | "tvStatus" | "tvStatusDetail">
): string | undefined {
	if (event.showOnTv !== true) return undefined;
	switch (event.tvStatus) {
		case "shown":
			return event.tvStatusDetail === NO_PICTURE_DETAIL
				? "On the TV without its picture (the pack is nearly full)"
				: "On the TV";
		case "full":
			return `Not on the TV: ${event.tvStatusDetail ?? "the pack is full"}. Remove a slide in Space > TV.`;
		case "waiting":
			return "Waiting for the TV list to be moved";
		case undefined:
			return undefined;
	}
}

/** The default cutoff of a saved event: a few days after it ends, or its chosen date. Undefined
 *  without the event's end (a held record). */
function cutoffLocal(event: EventValues): string | undefined {
	if (event.endsAt === undefined) return undefined;
	return zonedLocalFromEpoch(
		tvCutoff({ endsAt: event.endsAt, tvUntil: event.tvUntil }),
		SITE_TIMEZONE
	);
}

/** The date a TV picker shows: none when the row holds no date. */
function untilDate(local: string | null | undefined): string | null {
	return typeof local === "string" ? zonedDate(local) : null;
}

/** The "Shown on TV" row: a switch on the sheet while editing; Yes or No otherwise. */
function ShowOnTvRow(props: {
	event: Accessor<EventValues>;
	mode: CardMode<EventField>;
	isEditing: Accessor<boolean>;
	onPatch: PatchEvent | undefined;
}): JSX.Element {
	// Live: the switch reads the event as it is now. Its save goes through `saveWith` below, not here.
	const field: SyncedField<boolean> = {
		value: () => props.event().showOnTv ?? false,
		commit: () => {},
	};
	return (
		<Show when={isShown(props.mode, "showOnTv")}>
			<PropertyRow
				label={eventFields.showOnTv.label}
				icon={eventFields.showOnTv.icon}
			>
				<Show
					when={props.mode.kind !== "edit" || props.isEditing()}
					fallback={<span>{yesOrNo(field.value())}</span>}
				>
					<ModeValue mode={props.mode} name="showOnTv" field={field}>
						{(value, isLocked) => (
							<Show
								when={!isLocked}
								fallback={<span>{yesOrNo(value.value())}</span>}
							>
								<Switch
									label="Shown on TV"
									checked={value.value()}
									onCheckedChange={(details) => {
										saveWith(props.onPatch, {
											showOnTv: details.checked,
										});
									}}
								/>
							</Show>
						)}
					</ModeValue>
				</Show>
			</PropertyRow>
		</Show>
	);
}

/** The "Show until" row: the default cutoff on the sheet, the held date on a card (as text). */
function ShowUntilRow(props: {
	event: Accessor<EventValues>;
	mode: CardMode<EventField>;
	isEditing: Accessor<boolean>;
	onPatch: PatchEvent | undefined;
}): JSX.Element {
	// The local day the sheet shows: the default cutoff while editing, else the held value.
	const field: SyncedField<string | null, Id<"events">> = {
		value: () =>
			(props.mode.kind === "edit"
				? cutoffLocal(props.event())
				: props.event().tvUntilLocal) ?? null,
		commit: (local, key) => props.onPatch?.({ tvUntilLocal: local }, key),
	};
	return (
		<Show when={isShown(props.mode, "tvUntilLocal")}>
			<PropertyRow
				label={eventFields.tvUntil.label}
				icon={eventFields.tvUntil.icon}
			>
				<Show
					when={props.mode.kind !== "edit" || props.isEditing()}
					fallback={
						<Show when={cutoffLocal(props.event())}>
							{(local) => <span>{formatZoned(local())}</span>}
						</Show>
					}
				>
					<ModeValue
						mode={props.mode}
						name="tvUntilLocal"
						field={field}
					>
						{(value, isLocked) => (
							<Show
								when={!isLocked}
								fallback={
									<Show when={value.value()}>
										{(local) => (
											<span>{formatZoned(local())}</span>
										)}
									</Show>
								}
							>
								<div class={styles.fieldRow}>
									<DatePicker
										label={eventFields.tvUntil.label}
										labelHidden
										resetKey={props.event()._id}
										value={untilDate(value.value())}
										allowClearing={
											props.event().tvUntil !== undefined
										}
										clearLabel="Use the default date"
										onCommit={(iso, key) =>
											value.commit(
												iso === null
													? null
													: composeZoned(
															iso,
															END_OF_DAY_TIME,
															SITE_TIMEZONE
														).local,
												key
											)
										}
									/>
								</div>
							</Show>
						)}
					</ModeValue>
				</Show>
			</PropertyRow>
		</Show>
	);
}

/** The TV rows: whether the event goes on the TV slideshow, and until when. On the sheet the
 *  default cutoff of a saved event is shown and moves with it; a card shows the held values. */
export function EventTvRows(props: {
	event: Accessor<EventValues>;
	mode?: CardMode<EventField> | undefined;
	isEditing?: Accessor<boolean> | undefined;
	onPatch?: PatchEvent | undefined;
}): JSX.Element {
	function isEditing(): boolean {
		return props.isEditing?.() ?? false;
	}
	return (
		<>
			<ShowOnTvRow
				event={props.event}
				mode={modeOf(props.mode)}
				isEditing={isEditing}
				onPatch={props.onPatch}
			/>
			<ShowUntilRow
				event={props.event}
				mode={modeOf(props.mode)}
				isEditing={isEditing}
				onPatch={props.onPatch}
			/>
			<Show when={modeOf(props.mode).kind === "edit"}>
				<Show when={tvStatusText(props.event())}>
					{(text) => (
						<PropertyRow
							label={eventFields.tvStatus.label}
							icon={eventFields.tvStatus.icon}
						>
							<span>{text()}</span>
						</PropertyRow>
					)}
				</Show>
			</Show>
		</>
	);
}

/** The "TV" section: the TV rows under the sheet's heading. */
export function EventTvSection(props: {
	event: Accessor<Doc<"events">>;
	isEditing: Accessor<boolean>;
	onPatch: PatchEvent;
}): JSX.Element {
	return (
		<SheetSection value="tv" title="TV">
			<EventTvRows
				event={props.event}
				isEditing={props.isEditing}
				onPatch={props.onPatch}
			/>
		</SheetSection>
	);
}
