import { Accordion, PropertyRow, Sheet } from "@j-os/design-system";
import { Match, Show, Switch, createMemo, type Accessor } from "solid-js";

import { SheetSection } from "../entity/SheetSection.tsx";
import { ICONS } from "../icons.ts";
import type { OpenProps } from "../types.ts";

import { ChangeEventPanel, NewEventPanel } from "./eventPanels.tsx";
import { CongratsPanel } from "./notePanels.tsx";
import { OpinionPanel } from "./OpinionPanel.tsx";
import type { Suggestion } from "./reviewParts.tsx";
import { eventOf, titleOf } from "./summary.ts";
import {
	useSuggestionActions,
	type SuggestionActions,
} from "./useSuggestionActions.ts";

/** Placeholder rows shown while the suggestion loads. */
function SuggestionPlaceholder() {
	return (
		<Accordion.Root multiple defaultValue={["details"]}>
			<SheetSection value="details" title="Details">
				<PropertyRow icon={ICONS.name} label="Name">
					<span>placeholder</span>
				</PropertyRow>
			</SheetSection>
		</Accordion.Root>
	);
}

/** The panel for what the suggestion is. */
function SuggestionPanel(props: {
	row: Accessor<Suggestion>;
	actions: SuggestionActions;
	onDecided: () => void;
}) {
	function congrats() {
		const payload = props.row().payload;
		return payload.kind === "congrats" ? payload.congrats : undefined;
	}
	function opinion() {
		const payload = props.row().payload;
		return payload.kind === "opinion" ? payload.opinion : undefined;
	}
	function event() {
		return eventOf(props.row());
	}
	function newEvent() {
		return event()?.eventKind === "new" ? event() : undefined;
	}
	return (
		<Switch>
			<Match when={congrats()}>
				{(current) => <CongratsPanel {...props} payload={current} />}
			</Match>
			<Match when={opinion()}>
				{(current) => <OpinionPanel {...props} payload={current} />}
			</Match>
			<Match when={newEvent()}>
				{(current) => <NewEventPanel {...props} payload={current} />}
			</Match>
			<Match when={event()}>
				{(current) => <ChangeEventPanel {...props} payload={current} />}
			</Match>
		</Switch>
	);
}

/**
 * The board's review sheet for one chat suggestion: what the chat said, the
 * fields to fix, then Approve or Reject (Mark done for a change or a
 * cancellation). The caller passes the live row; the panel is keyed on its
 * id, so a refetch keeps what was typed and another suggestion starts fresh.
 * Everything else renders from the live row: the bot patches pending ones.
 */
export function SuggestionSheet(
	props: OpenProps & {
		suggestion: Suggestion | undefined;
		loading: boolean;
	}
) {
	const id = createMemo(() => props.suggestion?._id);
	const actions = useSuggestionActions(id);
	return (
		<Sheet.Root
			open={props.open}
			onOpenChange={props.onOpenChange}
			morphId={id()}
		>
			<Sheet.Header>
				<Sheet.Title loading={props.loading}>
					{props.suggestion
						? titleOf(props.suggestion)
						: "Suggestion"}
				</Sheet.Title>
				<Sheet.HeaderActions>
					<Sheet.Close />
				</Sheet.HeaderActions>
			</Sheet.Header>
			<Sheet.Skeleton>
				<SuggestionPlaceholder />
			</Sheet.Skeleton>
			<Show
				when={id()}
				keyed
				fallback={
					<Sheet.Body loading={props.loading}>{null}</Sheet.Body>
				}
			>
				{/* oxlint-disable-next-line eslint/no-unused-vars -- Show needs the key param to rebuild */}
				{(_key) => {
					// Live row for this id; the keyed Show is disposed when the
					// id goes away, so the row is always there while it runs.
					const row = createMemo<Suggestion>(() => props.suggestion!);
					return (
						<SuggestionPanel
							row={row}
							actions={actions}
							onDecided={() => {
								props.onOpenChange(false);
							}}
						/>
					);
				}}
			</Show>
		</Sheet.Root>
	);
}
