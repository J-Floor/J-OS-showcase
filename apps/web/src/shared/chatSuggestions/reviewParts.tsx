import { Accordion, Button, Sheet } from "@j-os/design-system";
import { For, Show, createSignal, type Accessor, type JSX } from "solid-js";

import type { Doc } from "../../../convex/_generated/dataModel";
import {
	SITE_TIMEZONE,
	formatZoned,
	zonedLocalFromEpoch,
} from "../../../convex/lib/time.ts";
import { SheetFooter } from "../entity/SheetFooter.tsx";
import { SheetSection } from "../entity/SheetSection.tsx";

import { Sender } from "./Sender.tsx";
import { SuggestionKindBadge } from "./SuggestionKindBadge.tsx";
import {
	type SuggestionKind,
	SuggestionKindSelect,
} from "./SuggestionKindSelect.tsx";
import styles from "./SuggestionSheet.module.scss";
import { kindLabel } from "./summary.ts";
import type { SuggestionActions } from "./useSuggestionActions.ts";

export type Suggestion = Doc<"chatSuggestions">;

export type ReclassifiedState = {
	from: SuggestionKind;
	to: SuggestionKind;
};

export type KindControl = {
	onChange: (kind: SuggestionKind) => void;
	isSaving: Accessor<boolean>;
	reclassified: Accessor<ReclassifiedState | null>;
	onUndo: () => void;
};

/** What every panel gets. The row and its payload are live accessors: the bot
 *  patches pending rows, so read them where they are shown. Only the form
 *  signals are seeded once, because the sheet keys the panel on the id. */
export type PanelProps<Payload> = {
	row: Accessor<Suggestion>;
	payload: Accessor<Payload>;
	actions: SuggestionActions;
	kindControl?: KindControl | undefined;
	/** Called as a decision starts; what it returns runs when it has ended. */
	startDeciding: () => (isDone: boolean) => void;
	/** Tells the sheet what the board typed, so it asks before throwing it away. */
	guardDraft: (values: Accessor<Record<string, unknown>>) => void;
};

const SECTIONS = ["chat", "details"];

/** A message's time as the app writes event times: in the space's zone. */
export function sentAtLabel(sentAt: number): string {
	return formatZoned(zonedLocalFromEpoch(sentAt, SITE_TIMEZONE));
}

/** The cited messages, read-only. */
function CitedMessages(props: { messages: Suggestion["citedMessages"] }) {
	return (
		<ol class={styles.messages}>
			<For each={props.messages}>
				{(message) => (
					<li class={styles.message}>
						<div class={styles.messageMeta}>
							<span class={styles.sender}>
								<Sender
									name={message.senderName}
									id={message.senderId}
								/>
							</span>
							<time>{sentAtLabel(message.sentAt)}</time>
						</div>
						<p class={styles.messageText}>{message.text}</p>
					</li>
				)}
			</For>
		</ol>
	);
}

/** Inline confirmation banner shown after a pending suggestion's type is changed, with Undo. */
function ReclassifiedBanner(props: { kindControl?: KindControl | undefined }) {
	return (
		<Show when={props.kindControl?.reclassified()}>
			{(change) => (
				<div class={styles.reclassBanner} data-status="success">
					<span>
						{`Type changed from ${kindLabel(change().from)} to ${kindLabel(change().to)} — saved & recorded to improve extraction.`}
					</span>
					<Button
						variant="tertiary"
						disabled={props.kindControl?.isSaving() === true}
						disabledReason="Saving change"
						onClick={() => {
							props.kindControl?.onUndo();
						}}
					>
						Undo
					</Button>
				</div>
			)}
		</Show>
	);
}

/** The kind badge (decided rows) or live kind switcher (pending rows). */
export function KindHeader(props: {
	row: Suggestion;
	kindControl?: KindControl | undefined;
	badges?: JSX.Element;
}) {
	return (
		<>
			<div class={styles.badges}>
				<Show
					when={
						props.row.status === "pending" &&
						props.kindControl !== undefined
					}
					fallback={<SuggestionKindBadge kind={props.row.kind} />}
				>
					<SuggestionKindSelect
						kind={props.row.kind}
						disabled={props.kindControl?.isSaving() === true}
						onChange={(kind) => {
							props.kindControl?.onChange(kind);
						}}
					/>
				</Show>
				{props.badges}
			</div>
			<ReclassifiedBanner kindControl={props.kindControl} />
		</>
	);
}

/** The sheet's body: what the chat said, then the fields (`children`). */
export function ReviewBody(props: {
	row: Suggestion;
	kindControl?: KindControl | undefined;
	badges?: JSX.Element;
	children: JSX.Element;
	/** The slide section, last, for a kind that puts something on the TV. A
	 *  function: the section is an accordion item, made inside the accordion. */
	slide?: () => JSX.Element;
}) {
	return (
		<Sheet.Body>
			<KindHeader
				row={props.row}
				kindControl={props.kindControl}
				badges={props.badges}
			/>
			<Accordion.Root
				multiple
				defaultValue={
					props.slide === undefined
						? SECTIONS
						: [...SECTIONS, "slide"]
				}
			>
				<SheetSection value="chat" title="From the chat">
					<CitedMessages messages={props.row.citedMessages} />
				</SheetSection>
				<SheetSection value="details" title="Details">
					{props.children}
				</SheetSection>
				{props.slide?.()}
			</Accordion.Root>
		</Sheet.Body>
	);
}

/** Reject, and the one decision this suggestion allows (disabled, with the
 *  reason, while `primary.reason` is set). */
export function ReviewFooter(props: {
	row: Suggestion;
	actions: SuggestionActions;
	startDeciding: PanelProps<unknown>["startDeciding"];
	primary: {
		label: string;
		run: () => Promise<boolean>;
		reason?: string | undefined;
	};
}) {
	const [running, setRunning] = createSignal<"reject" | "primary">();
	function isOtherSaving(own: "reject" | "primary"): boolean {
		return props.actions.pending() && running() !== own;
	}
	/** Waits for a decision; `decided` then moves the sheet on. */
	function decide(
		which: "reject" | "primary",
		decided: (isDone: boolean) => void,
		outcome: Promise<boolean>
	): void {
		setRunning(which);
		void outcome.then((isDone) => {
			setRunning(undefined);
			decided(isDone);
		});
	}
	return (
		<SheetFooter error={props.actions.error()}>
			<Button
				variant="tertiary"
				isLoading={running() === "reject"}
				disabled={isOtherSaving("reject")}
				disabledReason="Another decision is saving"
				onClick={() => {
					// Before the call: the list may change as soon as it runs.
					const decided = props.startDeciding();
					decide(
						"reject",
						decided,
						props.actions.reject({ id: props.row._id })
					);
				}}
			>
				Reject
			</Button>
			<Button
				isLoading={running() === "primary"}
				disabled={
					props.primary.reason !== undefined ||
					isOtherSaving("primary")
				}
				disabledReason={
					props.primary.reason ?? "Another decision is saving"
				}
				onClick={() => {
					const decided = props.startDeciding();
					decide("primary", decided, props.primary.run());
				}}
			>
				{props.primary.label}
			</Button>
		</SheetFooter>
	);
}
