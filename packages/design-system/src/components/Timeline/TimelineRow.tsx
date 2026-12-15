import { Show, type JSX } from "solid-js";

import { ICONS } from "../../icons.ts";
import { Highlight } from "../Highlight/Highlight.tsx";
import { Icon, type IconProps } from "../Icon/Icon.tsx";

import styles from "./Timeline.module.scss";
import type { TimelineItem } from "./timelineItems.ts";

export type TimelineEntry = {
	/** Unique within the timeline: the rail keys its lines by id, and a second
	 *  entry with the same id is dropped (the first one wins). */
	id: string;
	/** Epoch ms. */
	at: number;
	/** Material Symbols ligature. Default `ICONS.event`. */
	icon?: IconProps["children"];
	/** The row's plain title. It is the text of a row without a sentence, and
	 *  the fallback when `verb` or `actor` is missing. */
	title: string;
	detail?: string | undefined;
	/** The sentence's first bold part. The title reads as a sentence when
	 *  `actor` and `verb` are set; the meta line shows `actor` after the time
	 *  otherwise. */
	actor?: string | undefined;
	/** The words after the actor: the title reads as a sentence,
	 *  `<b>{actor}</b> {verb}`, then ` <b>{subject}</b>` when there is one. */
	verb?: string | undefined;
	/** The sentence's bold object, if the verb has one (e.g. "signed in a
	 *  CLI" has none). */
	subject?: string | undefined;
	/** The value before and after a change, as a strip under the title. */
	change?: { before: string; after: string } | undefined;
	/** The meta line's label, before the time: the module the row is from. */
	feature?: string | undefined;
	/** Filter bucket. One toggle is rendered per distinct kind. */
	kind: string;
	/** Low-signal entries (e.g. field edits): their kind starts filtered out.
	 *  They are drawn like any other row: dimmed text reads as disabled. */
	muted?: boolean | undefined;
	/** Makes the whole row a link (the title's link box covers the row). */
	href?: string | undefined;
	/** Highlights the row (deep link). */
	selected?: boolean | undefined;
	/** Colours the title and detail as a warning, a linked title too. */
	tone?: "warning" | undefined;
};

const DEFAULT_ICON = ICONS.event;

/** A link into this app: anything else stays the browser's. */
function isSameOrigin(href: string): boolean {
	return new URL(href, location.href).origin === location.origin;
}

/** A click the browser should keep: another button, or with a modifier key
 *  (a new tab or window). */
function isModifiedClick(event: MouseEvent): boolean {
	return (
		event.button !== 0 ||
		event.altKey ||
		event.ctrlKey ||
		event.metaKey ||
		event.shiftKey
	);
}

/** A row's id, which names it for a list motion (timelineNameOf). */
export const ENTRY_ID_ATTR = "data-entry-id";

export function formatDate(at: number): string {
	return new Date(at).toLocaleDateString(undefined, { dateStyle: "medium" });
}

/** When a row happened: its time under a day header, which already names the
 *  day; else its date and time. */
function formatWhen(at: number, isUnderDay: boolean): string {
	const time = new Date(at).toLocaleTimeString(undefined, {
		hour: "2-digit",
		minute: "2-digit",
	});
	return isUnderDay ? time : `${formatDate(at)}, ${time}`;
}

/** The title reads as a sentence when its actor and verb are set; a subject
 *  is optional. Otherwise the row shows `title`. */
function isSentence(entry: TimelineEntry): boolean {
	return Boolean(entry.actor && entry.verb);
}

/** A part of the title, with the search matches in it marked. Without terms it
 *  is the plain text. */
function MatchText(props: { text: string; terms: string[] }): JSX.Element {
	return (
		<Show when={props.terms.length > 0} fallback={props.text}>
			<Highlight text={props.text} query={props.terms} />
		</Show>
	);
}

/** The title as a sentence: the actor in bold, the verb, then the subject in
 *  bold when the row has one. */
function Sentence(props: {
	entry: TimelineEntry;
	terms: string[];
}): JSX.Element {
	return (
		<>
			<b>
				<MatchText text={props.entry.actor ?? ""} terms={props.terms} />
			</b>{" "}
			<MatchText text={props.entry.verb ?? ""} terms={props.terms} />
			<Show when={props.entry.subject}>
				{(subject) => (
					<>
						{" "}
						<b>
							<MatchText text={subject()} terms={props.terms} />
						</b>
					</>
				)}
			</Show>
		</>
	);
}

/** The title's text: the sentence when the row reads as one, else `title`. */
function TitleText(props: {
	entry: TimelineEntry;
	terms: string[];
}): JSX.Element {
	return (
		<Show
			when={isSentence(props.entry)}
			fallback={
				<MatchText text={props.entry.title} terms={props.terms} />
			}
		>
			<Sentence entry={props.entry} terms={props.terms} />
		</Show>
	);
}

/** The dot between meta parts. Its " · " is visually hidden, so copied text
 *  and screen readers read the separator too. */
function Dot(): JSX.Element {
	return (
		<span class={styles.dot}>
			<span class={styles.separator}> · </span>
		</span>
	);
}

/** A row is the last of its run when no entry follows it before the list
 *  ends or a day header starts: its line then stops at its tile. */
export function endsRun(
	lines: readonly TimelineItem<TimelineEntry>[],
	index: number
): boolean {
	const next = lines.at(index + 1);
	return next === undefined || next.kind === "day";
}

/** The meta line: the feature, the time, and the actor when the sentence does
 *  not name one. */
function EntryMeta(props: {
	entry: TimelineEntry;
	isUnderDay: boolean;
}): JSX.Element {
	return (
		<span class={styles.meta}>
			<Show when={props.entry.feature}>
				{(feature) => (
					<>
						<span>{feature()}</span>
						<Dot />
					</>
				)}
			</Show>
			<span class={styles.time}>
				{formatWhen(props.entry.at, props.isUnderDay)}
			</span>
			<Show when={!isSentence(props.entry) && props.entry.actor}>
				{(actor) => (
					<>
						<Dot />
						<span>{actor()}</span>
					</>
				)}
			</Show>
		</span>
	);
}

/** One event on the rail. */
export function EntryRow(props: {
	entry: TimelineEntry;
	index: number;
	measure: (element: HTMLElement) => void;
	isUnderDay: boolean;
	isLastInRun: boolean;
	onOpen: ((href: string) => void) | undefined;
	/** The search terms to mark in the title. Empty marks nothing. */
	terms: string[];
}): JSX.Element {
	function follow(event: MouseEvent, href: string): void {
		const { onOpen } = props;
		if (!onOpen || isModifiedClick(event) || !isSameOrigin(href)) return;
		event.preventDefault();
		onOpen(href);
	}
	return (
		<li
			ref={(element) => {
				props.measure(element);
			}}
			data-index={props.index}
			{...{ [ENTRY_ID_ATTR]: props.entry.id }}
			data-tone={props.entry.tone}
			data-last={props.isLastInRun ? "" : undefined}
			class={styles.entry}
			classList={{
				[styles.selected]: props.entry.selected,
			}}
			aria-current={props.entry.selected ? "true" : undefined}
		>
			<span class={styles.rail}>
				<span class={styles.tile}>
					<Icon>{props.entry.icon ?? DEFAULT_ICON}</Icon>
				</span>
				<span class={styles.line} />
			</span>
			<span class={styles.body}>
				<Show
					when={props.entry.href}
					fallback={
						<span class={styles.title}>
							<TitleText
								entry={props.entry}
								terms={props.terms}
							/>
						</span>
					}
				>
					{(href) => (
						<a
							class={styles.titleLink}
							href={href()}
							onClick={(event) => {
								follow(event, href());
							}}
						>
							<TitleText
								entry={props.entry}
								terms={props.terms}
							/>
						</a>
					)}
				</Show>
				<Show when={props.entry.change}>
					{(change) => (
						<span class={styles.change}>
							<span class={styles.before}>{change().before}</span>
							<span class={styles.arrow}>→</span>
							<span class={styles.after}>{change().after}</span>
						</span>
					)}
				</Show>
				<Show when={props.entry.detail}>
					<span class={styles.detail}>{props.entry.detail}</span>
				</Show>
				<EntryMeta entry={props.entry} isUnderDay={props.isUnderDay} />
			</span>
		</li>
	);
}
