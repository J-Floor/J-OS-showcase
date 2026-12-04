import { Input, TextArea } from "@j-os/design-system";
import { createSignal, untrack } from "solid-js";

import { DESCRIPTION_MAX, NAME_MAX } from "../../../convex/lib/validate.ts";

import {
	ReviewBody,
	ReviewFooter,
	type PanelProps,
	type Suggestion,
} from "./reviewParts.tsx";
import { quoteIsVerbatim } from "./suggestionFields.ts";
import styles from "./SuggestionSheet.module.scss";

export type CongratsPayload = Extract<
	Suggestion["payload"],
	{ kind: "congrats" }
>["congrats"];

export type OpinionPayload = Extract<
	Suggestion["payload"],
	{ kind: "opinion" }
>["opinion"];

/** A founder milestone: the name, the quote (it must stay word for word from
 *  the chat) and what they asked for. */
export function CongratsPanel(props: PanelProps<CongratsPayload>) {
	const initial = untrack(() => props.payload());
	const [founderName, setFounderName] = createSignal(initial.founderName);
	const [quote, setQuote] = createSignal(initial.quote);
	const [ask, setAsk] = createSignal(initial.ask ?? "");
	function isVerbatim(): boolean {
		return quoteIsVerbatim(quote().trim(), props.row().citedMessages);
	}
	function isAskVerbatim(): boolean {
		return quoteIsVerbatim(ask().trim(), props.row().citedMessages);
	}
	function reason(): string | undefined {
		return founderName().trim() === "" || quote().trim() === ""
			? "Add the founder and the quote first"
			: undefined;
	}
	function approve(): Promise<boolean> {
		const askText = ask().trim();
		return props.actions.approve({
			id: props.row()._id,
			congrats: {
				founderName: founderName().trim(),
				quote: quote().trim(),
				...(askText === "" ? {} : { ask: askText }),
			},
		});
	}
	return (
		<>
			<ReviewBody row={props.row()}>
				<div class={styles.form}>
					<Input
						label="Founder"
						maxLength={NAME_MAX}
						required
						value={founderName()}
						onInput={(event) => {
							setFounderName(event.currentTarget.value);
						}}
					/>
					<TextArea
						label="Quote"
						maxLength={DESCRIPTION_MAX}
						invalid={!isVerbatim()}
						errorText="Not verbatim: this text is not in the message."
						value={quote()}
						onInput={setQuote}
					/>
					<TextArea
						label="Ask"
						maxLength={DESCRIPTION_MAX}
						invalid={!isAskVerbatim()}
						errorText="Not verbatim: this text is not in the message."
						value={ask()}
						onInput={setAsk}
					/>
				</div>
			</ReviewBody>
			<ReviewFooter
				row={props.row()}
				actions={props.actions}
				onDecided={props.onDecided}
				primary={{ label: "Approve", run: approve, reason: reason() }}
			/>
		</>
	);
}

/** An opinion thread: the whole thread, and the title it shows under. */
export function OpinionPanel(props: PanelProps<OpinionPayload>) {
	const [title, setTitle] = createSignal(
		untrack(() => props.payload()).title
	);
	return (
		<>
			<ReviewBody row={props.row()}>
				<Input
					label="Title"
					maxLength={NAME_MAX}
					required
					value={title()}
					onInput={(event) => {
						setTitle(event.currentTarget.value);
					}}
				/>
			</ReviewBody>
			<ReviewFooter
				row={props.row()}
				actions={props.actions}
				onDecided={props.onDecided}
				primary={{
					label: "Approve",
					run: () =>
						props.actions.approve({
							id: props.row()._id,
							opinion: { title: title().trim() },
						}),
					reason:
						title().trim() === "" ? "Add a title first" : undefined,
				}}
			/>
		</>
	);
}
