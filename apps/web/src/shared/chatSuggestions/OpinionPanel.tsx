import azeretMonoUrl from "@fontsource-variable/azeret-mono/files/azeret-mono-latin-wght-normal.woff2?url";
import manropeUrl from "@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2?url";
import { Accordion, Input, PropertyRow, Sheet } from "@j-os/design-system";
import type { Result } from "neverthrow";
import { Show, createMemo, createSignal, untrack } from "solid-js";

import { api } from "../../../convex/_generated/api";
import { OPINION_TV_MS } from "../../../convex/lib/chat/constants.ts";
import {
	keptMessages,
	keptRanges,
	opinionDraft,
	type DraftSource,
} from "../../../convex/lib/chat/opinionDraft.ts";
import {
	opinionSlideHtml,
	type OpinionSlideContent,
} from "../../../convex/lib/chat/opinionSlide.ts";
import {
	chatMessages,
	type ChatError,
} from "../../../convex/lib/errors/chat.ts";
import { NAME_MAX } from "../../../convex/lib/validate.ts";
import { useQuery } from "../data/useQuery.ts";
import { SheetSection } from "../entity/SheetSection.tsx";
import { ICONS } from "../icons.ts";
import { formatDate } from "../time.ts";

import {
	OpinionMessages,
	type CitedMessage,
	type OpinionLine,
} from "./OpinionMessages.tsx";
import {
	ReviewBody,
	ReviewFooter,
	type PanelProps,
	type Suggestion,
} from "./reviewParts.tsx";
import { SlidePreview } from "./SlidePreview.tsx";
import { SuggestionKindBadge } from "./SuggestionKindBadge.tsx";
import styles from "./SuggestionSheet.module.scss";

type OpinionPayload = Extract<
	Suggestion["payload"],
	{ kind: "opinion" }
>["opinion"];

/** What the board changed about one reply: whether the slide keeps it, and its text. */
type Change = { isKept?: boolean; text?: string };
type Changes = Readonly<Partial<Record<string, Change>>>;

/** The slide's fonts: the app's own latin files, the ones the design system loads. */
const SLIDE_FONTS: OpinionSlideContent["fonts"] = [
	{ family: "Manrope", weights: "200 800", url: manropeUrl },
	{ family: "Azeret Mono", weights: "100 900", url: azeretMonoUrl },
];

const SECTIONS = ["chat", "details", "slide"];

/** The replies as the board sees them: the draft under the board's changes. The draft reads
 *  the title the board started with, so typing a title never adds or drops a reply. */
function linesOf(
	cited: readonly CitedMessage[],
	initialTitle: string,
	changes: Changes,
	open: ReadonlySet<string>
): OpinionLine[] {
	const drafts = new Map(
		opinionDraft(cited, initialTitle).map((draft) => [
			draft.messageId,
			draft,
		])
	);
	return cited.map((message) => {
		const draft = drafts.get(message.messageId) ?? {
			messageId: message.messageId,
			text: message.text,
			isKept: false,
		};
		const change = changes[message.messageId];
		return {
			message,
			cut: draft.text,
			text: change?.text ?? draft.text,
			isKept: change?.isKept ?? draft.isKept,
			isEditing: open.has(message.messageId),
		};
	});
}

/** The slide's messages: what the chat's rules accept, else the kept replies as they stand. */
function slideMessagesOf(
	outcome: Result<CitedMessage[], ChatError>,
	kept: readonly OpinionLine[]
): DraftSource[] {
	if (outcome.isOk()) return outcome.value;
	return kept.map((line) => ({ ...line.message, text: line.text }));
}

/** Why approve is off: the chat's message for the refusal, if any. */
function reasonOf(
	outcome: Result<CitedMessage[], ChatError>
): string | undefined {
	return outcome.isErr() ? chatMessages[outcome.error.type] : undefined;
}

/** Whether the kept replies and title are too long for the slide. */
function isTooLongOf(outcome: Result<CitedMessage[], ChatError>): boolean {
	return outcome.isErr() && outcome.error.type === "SuggestionSlideTooLong";
}

/** Toggles a reply in or out of the set of replies open for editing. */
function toggled(open: ReadonlySet<string>, messageId: string) {
	const next = new Set(open);
	if (next.has(messageId)) next.delete(messageId);
	else next.add(messageId);
	return next;
}

/** The pending opinion's state and the decisions on it: the board's changes over the draft,
 *  the title, what approve sends, and the slide as it will show on the TV. */
function useOpinionReview(props: PanelProps<OpinionPayload>) {
	const initialTitle = untrack(() => props.payload().title);
	const [title, setTitle] = createSignal(initialTitle);
	const [changes, setChanges] = createSignal<Changes>({});
	const [editing, setEditing] = createSignal<ReadonlySet<string>>(new Set());
	const lines = createMemo(() =>
		linesOf(props.row().citedMessages, initialTitle, changes(), editing())
	);
	function keptLines(): OpinionLine[] {
		return lines().filter((line) => line.isKept);
	}
	const choice = createMemo(() => ({
		title: title().trim(),
		messages: keptLines().map((line) => ({
			messageId: line.message.messageId,
			text: line.text,
		})),
	}));
	const result = createMemo(() =>
		keptMessages(props.row().citedMessages, choice())
	);
	const invite = useQuery(api.onboarding.whatsappInvite, {});
	const html = createMemo(() =>
		opinionSlideHtml({
			title: choice().title,
			messages: slideMessagesOf(result(), keptLines()),
			inviteUrl: invite.data() ?? undefined,
			fonts: SLIDE_FONTS,
		})
	);

	function findLine(messageId: string): OpinionLine | undefined {
		return lines().find((line) => line.message.messageId === messageId);
	}
	function setChange(messageId: string, change: Change) {
		setChanges((previous) => ({
			...previous,
			[messageId]: { ...previous[messageId], ...change },
		}));
	}
	function toggleKept(messageId: string) {
		const line = findLine(messageId);
		if (line !== undefined) setChange(messageId, { isKept: !line.isKept });
	}
	/** Done on a text the chat does not have goes back to the cut text. */
	function toggleEditing(messageId: string) {
		const line = findLine(messageId);
		if (line === undefined) return;
		if (line.isEditing && keptRanges(line.message.text, line.text) === null)
			setChange(messageId, { text: line.cut });
		setEditing((open) => toggled(open, messageId));
	}
	function approve(): Promise<boolean> {
		return props.actions.approve({
			id: props.row()._id,
			opinion: choice(),
		});
	}
	return {
		title,
		setTitle,
		lines,
		keptCount: () => keptLines().length,
		html,
		isTooLong: () => isTooLongOf(result()),
		reason: () => reasonOf(result()),
		approve,
		toggleKept,
		toggleEditing,
		setText: (messageId: string, text: string) => {
			setChange(messageId, { text });
		},
	};
}

/** The slide as the board will see it, with the warning when it does not fit. */
function SlideSection(props: {
	html: () => string;
	isTooLong: () => boolean;
	untilMs: number;
}) {
	return (
		<SheetSection value="slide" title="Slide">
			<SlidePreview srcdoc={props.html()} />
			<Show when={props.isTooLong()}>
				<p class={styles.warn}>{chatMessages.SuggestionSlideTooLong}</p>
			</Show>
			<p class={styles.until}>
				{`On the TV until ${formatDate(props.untilMs)}.`}
			</p>
		</SheetSection>
	);
}

/** A pending opinion: the replies the slide keeps, the title, and the slide. Approve sends
 *  what is kept, and is disabled with the reason the chat's rules give. */
function PendingOpinion(props: PanelProps<OpinionPayload>) {
	const untilMs = Date.now() + OPINION_TV_MS;
	const review = useOpinionReview(props);
	return (
		<>
			<Sheet.Body>
				<div class={styles.badges}>
					<SuggestionKindBadge kind={props.row().kind} />
				</div>
				<Accordion.Root multiple defaultValue={SECTIONS}>
					<SheetSection
						value="chat"
						title="From the chat"
						subtitle={`${review.keptCount()} of ${review.lines().length} kept`}
					>
						<OpinionMessages
							lines={review.lines}
							onToggle={review.toggleKept}
							onEditToggle={review.toggleEditing}
							onText={review.setText}
						/>
					</SheetSection>
					<SheetSection value="details" title="Details">
						<Input
							label="Title on the slide"
							maxLength={NAME_MAX}
							required
							value={review.title()}
							onInput={(event) => {
								review.setTitle(event.currentTarget.value);
							}}
						/>
					</SheetSection>
					<SlideSection
						html={review.html}
						isTooLong={review.isTooLong}
						untilMs={untilMs}
					/>
				</Accordion.Root>
			</Sheet.Body>
			<ReviewFooter
				row={props.row()}
				actions={props.actions}
				onDecided={props.onDecided}
				primary={{
					label: "Approve",
					run: review.approve,
					reason: review.reason(),
				}}
			/>
		</>
	);
}

/** An opinion that is no longer pending: its stored replies and title. Nothing is left to decide. */
function DecidedOpinion(props: PanelProps<OpinionPayload>) {
	return (
		<ReviewBody row={props.row()}>
			<PropertyRow icon={ICONS.description} label="Title on the slide">
				<span>{props.payload().title}</span>
			</PropertyRow>
		</ReviewBody>
	);
}

/** An opinion thread: the replies the slide keeps, the title, and the slide. A decided opinion
 *  shows its stored replies without edit controls. */
export function OpinionPanel(props: PanelProps<OpinionPayload>) {
	return (
		<Show
			when={props.row().status === "pending"}
			fallback={<DecidedOpinion {...props} />}
		>
			<PendingOpinion {...props} />
		</Show>
	);
}
