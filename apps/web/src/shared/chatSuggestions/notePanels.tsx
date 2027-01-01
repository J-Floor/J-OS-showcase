import { Input, TextArea } from "@j-os/design-system";
import type { Result } from "neverthrow";
import { type Accessor, createMemo, createSignal, untrack } from "solid-js";

import type { Id } from "../../../convex/_generated/dataModel";
import {
	checkCongrats,
	type CongratsText,
	congratsLink,
	congratsSlideHtml,
} from "../../../convex/lib/chat/congratsSlide.ts";
import { CONGRATS_TV_MS } from "../../../convex/lib/chat/constants.ts";
import {
	chatMessages,
	type ChatError,
} from "../../../convex/lib/errors/chat.ts";
import { displayName } from "../../../convex/lib/names.ts";
import { DESCRIPTION_MAX, NAME_MAX } from "../../../convex/lib/validate.ts";
import { RosterPicker } from "../components/RosterPicker.tsx";
import { useLogPeople } from "../log/LogResults.tsx";
import { formatDate } from "../time.ts";

import {
	PICTURE_UPLOADING_REASON,
	PictureField,
	type PictureChoice,
	createPictureField,
} from "./PictureField.tsx";
import {
	ReviewBody,
	ReviewFooter,
	type PanelProps,
	type Suggestion,
} from "./reviewParts.tsx";
import { SLIDE_FONTS } from "./slideFonts.ts";
import { SlideSection } from "./SlideSection.tsx";
import styles from "./SuggestionSheet.module.scss";
import type { SuggestionActions } from "./useSuggestionActions.ts";

type CongratsPayload = Extract<
	Suggestion["payload"],
	{ kind: "congrats" }
>["congrats"];

type Founder = { id: Id<"people"> | undefined; name: string };

/** Who the congrats is for: someone in the app, whose name fills in, or just a
 *  name. */
function FounderFields(props: {
	founder: Founder;
	onChange: (founder: Founder) => void;
}) {
	const people = useLogPeople();
	return (
		<>
			<RosterPicker
				label="Founder in the app"
				placeholder="Not in the app"
				people={people()}
				value={props.founder.id}
				onPick={(id) => {
					const picked = people()?.find(
						(person) => person._id === id
					);
					props.onChange({
						id,
						name: picked ? displayName(picked) : props.founder.name,
					});
				}}
			/>
			<Input
				label="Name on the slide"
				maxLength={NAME_MAX}
				required
				value={props.founder.name}
				onInput={(event) => {
					props.onChange({
						...props.founder,
						name: event.currentTarget.value,
					});
				}}
			/>
		</>
	);
}

/** Whether a check failed on the text itself: a quote or an ask the chat does not have word for word. */
function isTextChanged(outcome: Result<void, ChatError>): boolean {
	return outcome.isErr() && outcome.error.type === "SuggestionTextChanged";
}

/** The congrats' checks on the wording: the reason Approve is off, and which field has words the chat does not have. The backend's own check decides; this only asks it field by field. */
function createCongratsChecks(
	row: Accessor<Suggestion>,
	text: Accessor<CongratsText>,
	picture: { hasPicture: Accessor<boolean>; isUploading: Accessor<boolean> }
) {
	const hasPicture = picture.hasPicture;
	const check = createMemo(() =>
		checkCongrats(row().citedMessages, text(), hasPicture())
	);
	/** Why Approve is off: a picture still uploading, or the backend's reason. */
	function reason(): string | undefined {
		if (picture.isUploading()) return PICTURE_UPLOADING_REASON;
		const outcome = check();
		return outcome.isErr() ? chatMessages[outcome.error.type] : undefined;
	}
	const isQuoteChanged = createMemo(() =>
		isTextChanged(
			checkCongrats(
				row().citedMessages,
				{ ...text(), ask: undefined },
				hasPicture()
			)
		)
	);
	const isAskChanged = createMemo(
		() => !isQuoteChanged() && isTextChanged(check())
	);
	return { reason, isQuoteChanged, isAskChanged };
}

/** The slide as the approval would put it on the TV: the wording, the picture the board holds and the first link of the messages. */
function createCongratsSlide(
	row: Accessor<Suggestion>,
	text: Accessor<CongratsText>,
	picture: Accessor<string | undefined>
) {
	return createMemo(() =>
		congratsSlideHtml({
			...text(),
			link: congratsLink(row().citedMessages),
			picture: picture(),
			fonts: SLIDE_FONTS,
		})
	);
}

/** How long it shows, and where its code leads: nobody can read a QR code. */
function createSlideLine(row: Accessor<Suggestion>): Accessor<string> {
	const until = `On the TV until ${formatDate(Date.now() + CONGRATS_TV_MS)}.`;
	return () => {
		const link = congratsLink(row().citedMessages);
		return link === undefined ? until : `${until} The code opens ${link}`;
	};
}

/** Approve: the wording, the TV, and the picture the board holds. The picture is kept once the approval went through. */
function approveCongrats(request: {
	actions: SuggestionActions;
	row: Suggestion;
	founder: Founder;
	text: CongratsText;
	picture: PictureChoice;
}): Promise<boolean> {
	const { actions, row, founder, text, picture } = request;
	const pictureId = picture.pictureId();
	return actions
		.approve({
			id: row._id,
			congrats: {
				founderName: text.founderName,
				...(founder.id ? { founderId: founder.id } : {}),
				quote: text.quote,
				...(text.ask ? { ask: text.ask } : {}),
			},
			showOnTv: true,
			...(pictureId ? { pictureId } : {}),
		})
		.then((decided) => {
			if (decided) picture.approved();
			return decided;
		});
}

function CongratsFields(props: {
	founder: Founder;
	setFounder: (founder: Founder) => void;
	quote: () => string;
	setQuote: (value: string) => void;
	ask: () => string;
	setAsk: (value: string) => void;
	checks: ReturnType<typeof createCongratsChecks>;
	picture: PictureChoice;
}) {
	return (
		<div class={styles.form}>
			<FounderFields
				founder={props.founder}
				onChange={props.setFounder}
			/>
			<TextArea
				label="Quote"
				maxLength={DESCRIPTION_MAX}
				invalid={props.checks.isQuoteChanged()}
				errorText={chatMessages.SuggestionTextChanged}
				value={props.quote()}
				onInput={props.setQuote}
			/>
			<TextArea
				label="Ask"
				maxLength={DESCRIPTION_MAX}
				invalid={props.checks.isAskChanged()}
				errorText={chatMessages.SuggestionTextChanged}
				value={props.ask()}
				onInput={props.setAsk}
			/>
			<PictureField label="Photo" picture={props.picture} />
		</div>
	);
}

/** A founder milestone: who it is (matched by phone number, or picked), the name, the quote and the ask, which must stay word for word from the chat, a photo, and the slide as it will show on the TV. Approve sends the wording and shows the slide for two weeks; the reason it is off is the backend's own check. */
export function CongratsPanel(props: PanelProps<CongratsPayload>) {
	const initial = untrack(() => props.payload());
	const slideLine = createSlideLine(() => props.row());
	const [founder, setFounder] = createSignal<Founder>({
		id: initial.founderId,
		name: initial.founderName,
	});
	const [quote, setQuote] = createSignal(initial.quote);
	const [ask, setAsk] = createSignal(initial.ask ?? "");
	const picture = createPictureField(() => props.row());
	const text = createMemo(() => ({
		founderName: founder().name.trim(),
		quote: quote().trim(),
		ask: ask().trim() || undefined,
	}));
	// oxlint-disable-next-line solid-reactivity -- handed over once, at setup; the guard reads it live
	props.guardDraft(() => ({
		founderId: founder().id,
		name: founder().name,
		quote: quote(),
		ask: ask(),
		picture: picture.isChanged(),
	}));
	const checks = createCongratsChecks(() => props.row(), text, {
		hasPicture: () => picture.pictureId() !== undefined,
		isUploading: () => picture.isUploading(),
	});
	const slide = createCongratsSlide(
		() => props.row(),
		text,
		() => picture.shownUrl()
	);
	return (
		<>
			<ReviewBody
				row={props.row()}
				kindControl={props.kindControl}
				slide={() => (
					<SlideSection srcdoc={slide} untilLine={slideLine} />
				)}
			>
				<CongratsFields
					founder={founder()}
					setFounder={setFounder}
					quote={quote}
					setQuote={setQuote}
					ask={ask}
					setAsk={setAsk}
					checks={checks}
					picture={picture}
				/>
			</ReviewBody>
			<ReviewFooter
				row={props.row()}
				actions={props.actions}
				startDeciding={props.startDeciding}
				primary={{
					label: "Approve",
					run: () =>
						approveCongrats({
							actions: props.actions,
							row: props.row(),
							founder: founder(),
							text: text(),
							picture,
						}),
					reason: checks.reason(),
				}}
			/>
		</>
	);
}
