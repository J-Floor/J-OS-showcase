import { Input, TextArea } from "@j-os/design-system";
import { createSignal, untrack } from "solid-js";

import type { Id } from "../../../convex/_generated/dataModel";
import { displayName } from "../../../convex/lib/names.ts";
import { DESCRIPTION_MAX, NAME_MAX } from "../../../convex/lib/validate.ts";
import { RosterPicker } from "../components/RosterPicker.tsx";
import { useLogPeople } from "../log/LogResults.tsx";

import {
	ReviewBody,
	ReviewFooter,
	type PanelProps,
	type Suggestion,
} from "./reviewParts.tsx";
import { quoteIsVerbatim } from "./suggestionFields.ts";
import styles from "./SuggestionSheet.module.scss";

type CongratsPayload = Extract<
	Suggestion["payload"],
	{ kind: "congrats" }
>["congrats"];

type OpinionPayload = Extract<
	Suggestion["payload"],
	{ kind: "opinion" }
>["opinion"];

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

/** A founder milestone: who it is (matched by phone number, or picked), the name, the quote (it must stay word for word from
 *  the chat) and what they asked for. */
export function CongratsPanel(props: PanelProps<CongratsPayload>) {
	const initial = untrack(() => props.payload());
	const [founder, setFounder] = createSignal<Founder>({
		id: initial.founderId,
		name: initial.founderName,
	});
	const [quote, setQuote] = createSignal(initial.quote);
	const [ask, setAsk] = createSignal(initial.ask ?? "");
	function isVerbatim(): boolean {
		return quoteIsVerbatim(quote().trim(), props.row().citedMessages);
	}
	function isAskVerbatim(): boolean {
		return quoteIsVerbatim(ask().trim(), props.row().citedMessages);
	}
	function reason(): string | undefined {
		return founder().name.trim() === "" || quote().trim() === ""
			? "Add the founder and the quote first"
			: undefined;
	}
	function approve(): Promise<boolean> {
		const askText = ask().trim();
		const { id: founderId } = founder();
		return props.actions.approve({
			id: props.row()._id,
			congrats: {
				founderName: founder().name.trim(),
				...(founderId ? { founderId } : {}),
				quote: quote().trim(),
				...(askText === "" ? {} : { ask: askText }),
			},
		});
	}
	return (
		<>
			<ReviewBody row={props.row()}>
				<div class={styles.form}>
					<FounderFields founder={founder()} onChange={setFounder} />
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
