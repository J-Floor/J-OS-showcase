import { Button, IconButton, TextArea } from "@j-os/design-system";
import { Index, Show, type Accessor } from "solid-js";

import {
	keptRanges,
	SLIDE_MESSAGE_CHARS,
} from "../../../convex/lib/chat/opinionDraft.ts";
import { chatMessages } from "../../../convex/lib/errors/chat.ts";

import { sentAtLabel, type Suggestion } from "./reviewParts.tsx";
import { Sender, senderLabel } from "./Sender.tsx";
import styles from "./SuggestionSheet.module.scss";

export type CitedMessage = Suggestion["citedMessages"][number];

/** A reply as the review shows it: its cut text (what the slide starts with), the text the
 *  board has now, whether the slide keeps it, and whether its text is open for editing. */
export type OpinionLine = {
	message: CitedMessage;
	cut: string;
	text: string;
	isKept: boolean;
	/** Whether the board changed it: kept, removed or edited against the draft. */
	isChanged: boolean;
	isEditing: boolean;
};

type Line = Accessor<OpinionLine>;
type Segment = { text: string; isLeft: boolean };

/** The reply's words in order, each marked as on the slide or left out. The whole reply when
 *  its text does not sit in the reply as whole words. */
function segmentsOf(source: string, text: string): Segment[] {
	const ranges = keptRanges(source, text);
	if (ranges === null) return [{ text: source, isLeft: false }];
	const segments: Segment[] = [];
	let at = 0;
	for (const [start, end] of ranges) {
		if (start > at)
			segments.push({ text: source.slice(at, start), isLeft: true });
		segments.push({ text: source.slice(start, end), isLeft: false });
		at = end;
	}
	if (at < source.length)
		segments.push({ text: source.slice(at), isLeft: true });
	return segments;
}

/** The cross or Restore, and Edit or Done for a long kept reply. */
function MessageActions(props: {
	line: Line;
	onToggle: (messageId: string) => void;
	onEditToggle: (messageId: string) => void;
}) {
	function canEdit(): boolean {
		return (
			props.line().isKept &&
			props.line().message.text.length > SLIDE_MESSAGE_CHARS
		);
	}
	return (
		<div class={styles.messageActions}>
			<Show when={canEdit()}>
				<Button
					variant="tertiary"
					onClick={() => {
						props.onEditToggle(props.line().message.messageId);
					}}
				>
					{props.line().isEditing ? "Done" : "Edit"}
				</Button>
			</Show>
			<Show
				when={props.line().isKept}
				fallback={
					<Button
						variant="tertiary"
						onClick={() => {
							props.onToggle(props.line().message.messageId);
						}}
					>
						Restore
					</Button>
				}
			>
				<IconButton
					tooltipLabel={`Remove the message from ${senderLabel(props.line().message.senderName)}`}
					onClick={() => {
						props.onToggle(props.line().message.messageId);
					}}
				>
					close
				</IconButton>
			</Show>
		</div>
	);
}

/** A reply's text: the words on the slide in ink and the part left out in grey, the text area
 *  while a kept reply is edited, or a removed reply's text on one line. */
function MessageText(props: {
	line: Line;
	onText: (messageId: string, text: string) => void;
}) {
	function isExact(): boolean {
		return (
			keptRanges(props.line().message.text, props.line().text) !== null
		);
	}
	function segments(): Segment[] {
		return segmentsOf(props.line().message.text, props.line().text);
	}
	return (
		<Show
			when={props.line().isEditing && props.line().isKept}
			fallback={
				<p
					class={
						props.line().isKept
							? styles.messageText
							: `${styles.messageText} ${styles.clamp}`
					}
				>
					{props.line().isKept
						? segments().map((segment) =>
								segment.isLeft ? (
									<i class={styles.left}>{segment.text}</i>
								) : (
									segment.text
								)
							)
						: props.line().message.text}
				</p>
			}
		>
			<TextArea
				label="Part shown on the slide"
				rows={5}
				value={props.line().text}
				invalid={!isExact()}
				errorText={chatMessages.SuggestionTextChanged}
				onInput={(text) => {
					props.onText(props.line().message.messageId, text);
				}}
			/>
		</Show>
	);
}

/** One reply: its sender and time, its actions, and its text. */
function OpinionMessage(props: {
	line: Line;
	onToggle: (messageId: string) => void;
	onEditToggle: (messageId: string) => void;
	onText: (messageId: string, text: string) => void;
}) {
	return (
		<li
			class={
				props.line().isKept
					? styles.message
					: `${styles.message} ${styles.removed}`
			}
		>
			<div class={`${styles.messageMeta} ${styles.lineMeta}`}>
				<span class={styles.sender}>
					<Sender
						name={props.line().message.senderName}
						id={props.line().message.senderId}
					/>
				</span>
				<time>{sentAtLabel(props.line().message.sentAt)}</time>
				<MessageActions
					line={props.line}
					onToggle={props.onToggle}
					onEditToggle={props.onEditToggle}
				/>
			</div>
			<MessageText line={props.line} onText={props.onText} />
		</li>
	);
}

/** The cited replies of a pending opinion, in chat order. `Index` keeps each row (and its open
 *  text area) mounted while the lines under it are replaced on every change. */
export function OpinionMessages(props: {
	lines: Accessor<OpinionLine[]>;
	onToggle: (messageId: string) => void;
	onEditToggle: (messageId: string) => void;
	onText: (messageId: string, text: string) => void;
}) {
	return (
		<ol class={styles.messages}>
			<Index each={props.lines()}>
				{(line) => (
					<OpinionMessage
						line={line}
						onToggle={props.onToggle}
						onEditToggle={props.onEditToggle}
						onText={props.onText}
					/>
				)}
			</Index>
		</ol>
	);
}
